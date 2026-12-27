import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createFinanceModule, type FinanceModuleInstance } from '../modules/finance/index.ts';
import type { FinanceContract } from '../modules/finance/public/contract.ts';
import { FINANCE_EVENTS } from '../modules/finance/public/contract.ts';
import { HttpFinanceClient } from '../modules/finance/public/http-client.ts';
import { createInventoryModule, type InventoryModuleInstance } from '../modules/inventory/index.ts';
import type { InventoryContract } from '../modules/inventory/public/contract.ts';
import { INVENTORY_EVENTS } from '../modules/inventory/public/contract.ts';
import { HttpInventoryClient } from '../modules/inventory/public/http-client.ts';
import { createOrdersModule, type OrdersModuleInstance } from '../modules/orders/index.ts';
import { ORDERS_EVENTS } from '../modules/orders/public/contract.ts';
import { type EventBus, HybridEventBus } from '../platform/events/event-bus.ts';
import { HttpRouter } from '../platform/http/router.ts';
import { createLogger, type Logger } from '../platform/logger.ts';
import { Metrics } from '../platform/metrics.ts';
import type { DomainModule } from '../platform/module.ts';
import { invokeRemoteModuleRpc, type RpcCallOptions } from '../platform/transport/rpc-client.ts';
import { DOMAIN_MODULE_NAMES, type DomainEvent, type DomainModuleName } from '../shared/types.ts';
import { type AppConfig, type DeploymentMode, detectDeploymentMode } from './config.ts';
import { renderDashboardHtml } from './dashboard-ui.ts';

export interface TransportBindingInfo {
  readonly mode: 'in-process' | 'http-rpc' | 'unconfigured';
  readonly targetUrl?: string;
}

export interface RunningApplication {
  readonly config: AppConfig;
  readonly mode: DeploymentMode;
  readonly router: HttpRouter;
  readonly eventBus: EventBus;
  readonly logger: Logger;
  readonly modules: Partial<{
    inventory: InventoryModuleInstance;
    finance: FinanceModuleInstance;
    orders: OrdersModuleInstance;
  }>;
  readonly transportMap: Record<DomainModuleName, TransportBindingInfo>;
  start(): Promise<{ url: string; port: number }>;
  stop(): Promise<void>;
}

/**
 * Composition Root do Monólito Modular.
 *
 * É o ÚNICO local autorizado a conhecer todas as implementações concretas dos módulos
 * e decidir dinamicamente (via configuração) se um módulo conversa com outro:
 * - In-Process (chamada direta em memória, zero latência de rede), ou
 * - Remotamente via HTTP RPC (quando o módulo alvo está escalando em outro processo/container).
 */
export function createApplication(config: AppConfig): RunningApplication {
  const mode = detectDeploymentMode(config);
  const logger = createLogger(
    {
      instanceId: config.instanceId,
      deploymentMode: mode,
      enabledModules: config.enabledModules,
    },
    { silent: config.logSilent },
  );

  const events = {
    orders: [...Object.values(ORDERS_EVENTS), 'orders.created', 'orders.compensated'],
    inventory: Object.values(INVENTORY_EVENTS),
    finance: Object.values(FINANCE_EVENTS),
  };
  const metrics = new Metrics(config.enabledModules.flatMap((name): string[] => events[name]));
  const router = new HttpRouter(logger, metrics);
  const eventBus = new HybridEventBus({
    onPublish: (event) => metrics.recordEvent(event),
    remotePeerUrls: [...config.eventPeerUrls],
    logger,
  });

  const activeModules: DomainModule[] = [];
  let inventoryModule: InventoryModuleInstance | undefined;
  let financeModule: FinanceModuleInstance | undefined;
  let ordersModule: OrdersModuleInstance | undefined;

  const transportMap: Record<DomainModuleName, TransportBindingInfo> = {
    inventory: { mode: 'unconfigured' },
    finance: { mode: 'unconfigured' },
    orders: { mode: 'unconfigured' },
  };

  // 1. Inicializa módulos de domínio independentes (Inventory e Finance)
  if (config.enabledModules.includes('inventory')) {
    inventoryModule = createInventoryModule({
      databaseUrl: config.databaseUrls.inventory,
      databaseSchema: config.databaseSchema,
      dropSchemaOnClose: config.dropSchemaOnClose,
      eventBus,
      logger,
    });
    activeModules.push(inventoryModule);
    transportMap.inventory = { mode: 'in-process' };
  } else if (config.remoteUrls.inventory) {
    transportMap.inventory = { mode: 'http-rpc', targetUrl: config.remoteUrls.inventory };
  }

  if (config.enabledModules.includes('finance')) {
    financeModule = createFinanceModule({
      databaseUrl: config.databaseUrls.finance,
      databaseSchema: config.databaseSchema,
      dropSchemaOnClose: config.dropSchemaOnClose,
      eventBus,
      logger,
    });
    activeModules.push(financeModule);
    transportMap.finance = { mode: 'in-process' };
  } else if (config.remoteUrls.finance) {
    transportMap.finance = { mode: 'http-rpc', targetUrl: config.remoteUrls.finance };
  }

  // 2. Inicializa módulo Orquestrador (Orders), resolvendo dependências com Transparência de Localização
  if (config.enabledModules.includes('orders')) {
    const inventoryClient = resolveInventoryContract(inventoryModule, config, metrics);
    const financeClient = resolveFinanceContract(financeModule, config, metrics);

    ordersModule = createOrdersModule({
      databaseUrl: config.databaseUrls.orders,
      databaseSchema: config.databaseSchema,
      dropSchemaOnClose: config.dropSchemaOnClose,
      eventBus,
      logger,
      onOrderCreated: () => metrics.recordEvent('orders.created'),
      onCompensation: () => metrics.recordEvent('orders.compensated'),
      inventory: inventoryClient,
      finance: financeClient,
    });
    activeModules.push(ordersModule);
    transportMap.orders = { mode: 'in-process' };
  } else if (config.remoteUrls.orders) {
    transportMap.orders = { mode: 'http-rpc', targetUrl: config.remoteUrls.orders };
  }

  // 3. Registra rotas públicas, rotas RPC internas e assinaturas de eventos de cada módulo ativo
  for (const mod of activeModules) {
    mod.registerRoutes(router);
    mod.registerInternalRoutes(router);
    mod.registerEventHandlers(eventBus);
  }

  // 4. Endpoint interno para recepção de eventos de domínio de instâncias remotas
  router.post('/_internal/events', async (req) => {
    const event = req.body as DomainEvent;
    await eventBus.dispatchLocal(event);
    return { status: 202, body: { accepted: true, eventId: event.eventId } };
  });

  // 5. Proxy reverso automático para módulos remotos (modo Gateway ou Híbrido)
  for (const moduleName of DOMAIN_MODULE_NAMES) {
    const isLocal = config.enabledModules.includes(moduleName);
    const remoteUrl = config.remoteUrls[moduleName];
    if (!isLocal && remoteUrl) {
      router.proxyPrefix(`/api/${moduleName}`, remoteUrl);
    }
  }

  // 6. Painel Web operacional e endpoints de observabilidade / inspeção de topologia
  router.get('/', async () => ({
    status: 200,
    html: renderDashboardHtml(),
  }));

  router.get('/health', async () => ({
    status: 200,
    body: {
      status: 'ok',
      instanceId: config.instanceId,
      mode,
      enabledModules: config.enabledModules,
      modules: await Promise.all(activeModules.map((mod) => mod.healthCheck())),
    },
  }));

  router.get('/topology', async () => ({
    status: 200,
    body: {
      instanceId: config.instanceId,
      mode,
      enabledModules: config.enabledModules,
      transportMap,
      eventPeerUrls: config.eventPeerUrls,
      routes: router.listRoutes(),
    },
  }));

  let server: Server | null = null;

  return {
    config,
    mode,
    router,
    eventBus,
    logger,
    modules: {
      inventory: inventoryModule,
      finance: financeModule,
      orders: ordersModule,
    },
    transportMap,
    async start(): Promise<{ url: string; port: number }> {
      await Promise.all(activeModules.map((mod) => mod.initialize()));

      const httpServer = createServer((req, res) => {
        if (req.method === 'GET' && req.url === '/metrics' && !config.isGateway) {
          res.setHeader('content-type', 'text/plain; version=0.0.4; charset=utf-8');
          res.end(metrics.render());
          return;
        }
        res.setHeader('x-instance-id', config.instanceId);
        res.setHeader('x-deployment-mode', mode);
        void router.handle(req, res);
      });
      server = httpServer;

      await new Promise<void>((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(config.port, config.host, () => resolve());
      });

      const address = httpServer.address() as AddressInfo;
      const url = `http://${config.host}:${address.port}`;

      logger.info('Aplicação iniciada', {
        url,
        mode,
        enabledModules: config.enabledModules,
        transportMap,
      });

      return { url, port: address.port };
    },
    async stop(): Promise<void> {
      const activeServer = server;
      if (activeServer) {
        await new Promise<void>((resolve, reject) => {
          activeServer.close((err) => (err ? reject(err) : resolve()));
        });
        server = null;
      }
      for (const mod of activeModules) {
        await mod.close();
      }
      logger.info('Aplicação finalizada com segurança');
    },
  };
}

function ordersRpc(metrics: Metrics) {
  return async <T>(options: RpcCallOptions): Promise<T> => {
    const duration = metrics.duration(
      'rpc',
      `orders → ${options.targetModule} / ${options.operation}`,
    );
    const start = performance.now();
    let failed = true;
    try {
      const response = await invokeRemoteModuleRpc<T>(options);
      failed = false;
      return response;
    } finally {
      duration.observe((performance.now() - start) / 1000, failed);
    }
  };
}

function resolveInventoryContract(
  localModule: InventoryModuleInstance | undefined,
  config: AppConfig,
  metrics: Metrics,
): InventoryContract {
  if (localModule) {
    return localModule.contract;
  }
  if (config.remoteUrls.inventory) {
    return new HttpInventoryClient(config.remoteUrls.inventory, ordersRpc(metrics));
  }
  throw new Error(
    "O módulo 'orders' depende de 'inventory', mas 'inventory' não está em ENABLED_MODULES nem possui INVENTORY_SERVICE_URL configurada.",
  );
}

function resolveFinanceContract(
  localModule: FinanceModuleInstance | undefined,
  config: AppConfig,
  metrics: Metrics,
): FinanceContract {
  if (localModule) {
    return localModule.contract;
  }
  if (config.remoteUrls.finance) {
    return new HttpFinanceClient(config.remoteUrls.finance, ordersRpc(metrics));
  }
  throw new Error(
    "O módulo 'orders' depende de 'finance', mas 'finance' não está em ENABLED_MODULES nem possui FINANCE_SERVICE_URL configurada.",
  );
}
