import { generateId } from '../shared/id.ts';
import { DOMAIN_MODULE_NAMES, type DomainModuleName } from '../shared/types.ts';

export type DeploymentMode = 'monolith' | 'scaled-domain' | 'hybrid' | 'gateway';

export const DEFAULT_DATABASE_URLS: Record<DomainModuleName, string> = {
  inventory: 'postgres://inventory_user:inventory_pass@127.0.0.1:5432/inventory_db',
  finance: 'postgres://finance_user:finance_pass@127.0.0.1:5432/finance_db',
  orders: 'postgres://orders_user:orders_pass@127.0.0.1:5432/orders_db',
};

export interface AppConfig {
  readonly host: string;
  readonly port: number;
  readonly databaseUrls: Record<DomainModuleName, string>;
  readonly databaseSchema: string;
  readonly dropSchemaOnClose: boolean;
  readonly instanceId: string;
  readonly isGateway: boolean;
  readonly enabledModules: ReadonlyArray<DomainModuleName>;
  readonly remoteUrls: Partial<Record<DomainModuleName, string>>;
  readonly eventPeerUrls: ReadonlyArray<string>;
  readonly logSilent?: boolean;
}

export interface PartialConfigInput {
  host?: string;
  port?: number;
  databaseUrls?: Partial<Record<DomainModuleName, string>>;
  databaseSchema?: string;
  dropSchemaOnClose?: boolean;
  instanceId?: string;
  enabledModules?: string | ReadonlyArray<DomainModuleName | 'all' | 'gateway'>;
  remoteUrls?: Partial<Record<DomainModuleName, string>>;
  eventPeerUrls?: ReadonlyArray<string>;
  logSilent?: boolean;
}

export function loadConfigFromEnv(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const remoteUrls: Partial<Record<DomainModuleName, string>> = {};
  if (env.INVENTORY_SERVICE_URL) {
    remoteUrls.inventory = env.INVENTORY_SERVICE_URL.trim();
  }
  if (env.FINANCE_SERVICE_URL) {
    remoteUrls.finance = env.FINANCE_SERVICE_URL.trim();
  }
  if (env.ORDERS_SERVICE_URL) {
    remoteUrls.orders = env.ORDERS_SERVICE_URL.trim();
  }

  const explicitPeers = (env.EVENT_PEER_URLS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return buildAppConfig({
    host: env.HOST ?? '127.0.0.1',
    port: env.PORT !== undefined ? Number(env.PORT) : 3000,
    databaseUrls: {
      inventory: env.INVENTORY_DATABASE_URL?.trim() || DEFAULT_DATABASE_URLS.inventory,
      finance: env.FINANCE_DATABASE_URL?.trim() || DEFAULT_DATABASE_URLS.finance,
      orders: env.ORDERS_DATABASE_URL?.trim() || DEFAULT_DATABASE_URLS.orders,
    },
    databaseSchema: env.DATABASE_SCHEMA?.trim() || 'public',
    dropSchemaOnClose: env.DROP_SCHEMA_ON_CLOSE === 'true',
    instanceId: env.INSTANCE_ID?.trim() || env.HOSTNAME?.trim() || generateId('inst'),
    enabledModules: env.ENABLED_MODULES ?? 'all',
    remoteUrls,
    eventPeerUrls: explicitPeers,
    logSilent: env.LOG_SILENT === 'true',
  });
}

export function buildAppConfig(input: PartialConfigInput = {}): AppConfig {
  const rawModules = input.enabledModules ?? 'all';
  const tokens = Array.isArray(rawModules)
    ? rawModules.map((m) => String(m).trim().toLowerCase()).filter(Boolean)
    : String(rawModules)
        .split(',')
        .map((m) => m.trim().toLowerCase())
        .filter(Boolean);

  let isGateway = false;
  let enabledModules: DomainModuleName[] = [];

  if (tokens.length === 0 || tokens.includes('all')) {
    enabledModules = [...DOMAIN_MODULE_NAMES];
  } else if (tokens.includes('gateway')) {
    isGateway = true;
    enabledModules = [];
  } else {
    for (const token of tokens) {
      if (!isDomainModuleName(token)) {
        throw new Error(
          `Módulo inválido em ENABLED_MODULES: '${token}'. Valores aceitos: all, gateway, ${DOMAIN_MODULE_NAMES.join(', ')}.`,
        );
      }
      if (!enabledModules.includes(token)) {
        enabledModules.push(token);
      }
    }
  }

  const remoteUrls = { ...(input.remoteUrls ?? {}) };
  const autoPeerUrls = Object.entries(remoteUrls)
    .filter(
      ([moduleName, url]) =>
        !enabledModules.includes(moduleName as DomainModuleName) && Boolean(url),
    )
    .map(([, url]) => url as string);

  const eventPeerUrls = Array.from(new Set([...(input.eventPeerUrls ?? []), ...autoPeerUrls]));

  const databaseUrls: Record<DomainModuleName, string> = {
    inventory:
      input.databaseUrls?.inventory ??
      process.env.INVENTORY_DATABASE_URL?.trim() ??
      DEFAULT_DATABASE_URLS.inventory,
    finance:
      input.databaseUrls?.finance ??
      process.env.FINANCE_DATABASE_URL?.trim() ??
      DEFAULT_DATABASE_URLS.finance,
    orders:
      input.databaseUrls?.orders ??
      process.env.ORDERS_DATABASE_URL?.trim() ??
      DEFAULT_DATABASE_URLS.orders,
  };

  return {
    host: input.host ?? '127.0.0.1',
    port: input.port ?? 3000,
    databaseUrls,
    databaseSchema: input.databaseSchema?.trim() || 'public',
    dropSchemaOnClose: input.dropSchemaOnClose ?? false,
    instanceId: input.instanceId ?? generateId('inst'),
    isGateway,
    enabledModules,
    remoteUrls,
    eventPeerUrls,
    logSilent: input.logSilent ?? false,
  };
}

export function detectDeploymentMode(config: AppConfig): DeploymentMode {
  if (config.isGateway) {
    return 'gateway';
  }
  if (config.enabledModules.length === DOMAIN_MODULE_NAMES.length) {
    return 'monolith';
  }
  if (config.enabledModules.length === 1) {
    return 'scaled-domain';
  }
  return 'hybrid';
}

function isDomainModuleName(value: string): value is DomainModuleName {
  return (DOMAIN_MODULE_NAMES as readonly string[]).includes(value);
}
