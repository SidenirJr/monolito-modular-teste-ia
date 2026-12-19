import { createModuleDatabase } from '../../platform/database.ts';
import type { EventBus } from '../../platform/events/event-bus.ts';
import type { HttpRouter } from '../../platform/http/router.ts';
import type { Logger } from '../../platform/logger.ts';
import type { DomainModule } from '../../platform/module.ts';
import type { FinanceContract } from '../finance/public/contract.ts';
import {
  INVENTORY_EVENTS,
  type InventoryContract,
  type LowStockAlertPayload,
} from '../inventory/public/contract.ts';
import { OrdersService } from './application/orders-service.ts';
import {
  registerOrdersHttpRoutes,
  registerOrdersInternalRoutes,
} from './infrastructure/http-controller.ts';
import { SqliteOrdersRepository } from './infrastructure/sqlite-orders-repository.ts';
import type { OrdersContract } from './public/contract.ts';

export interface OrdersModuleInstance extends DomainModule {
  readonly contract: OrdersContract;
  readonly receivedLowStockAlerts: LowStockAlertPayload[];
}

export function createOrdersModule(deps: {
  dataDir: string;
  eventBus: EventBus;
  logger: Logger;
  inventory: InventoryContract;
  finance: FinanceContract;
}): OrdersModuleInstance {
  const db = createModuleDatabase('orders', { dataDir: deps.dataDir });
  const repository = new SqliteOrdersRepository(db);
  const service = new OrdersService({
    repository,
    inventory: deps.inventory,
    finance: deps.finance,
    eventBus: deps.eventBus,
    logger: deps.logger,
  });
  const moduleLogger = deps.logger.child({ module: 'orders' });
  const receivedLowStockAlerts: LowStockAlertPayload[] = [];

  return {
    name: 'orders',
    contract: service,
    receivedLowStockAlerts,
    registerRoutes(router: HttpRouter) {
      registerOrdersHttpRoutes(router, service);
      router.get('/api/orders/alerts/low-stock', async () => ({
        status: 200,
        body: { data: receivedLowStockAlerts },
      }));
    },
    registerInternalRoutes(router: HttpRouter) {
      registerOrdersInternalRoutes(router, service);
    },
    registerEventHandlers(eventBus: EventBus) {
      eventBus.subscribe<LowStockAlertPayload>(INVENTORY_EVENTS.LOW_STOCK_ALERT, (event) => {
        receivedLowStockAlerts.push(event.payload);
        moduleLogger.warn('Alerta de estoque baixo recebido pelo módulo orders', {
          sku: event.payload.sku,
          availableQuantity: event.payload.availableQuantity,
          correlationId: event.correlationId,
        });
      });
    },
    healthCheck() {
      return {
        status: 'ok',
        module: 'orders',
        details: {
          ordersCount: repository.countOrders(),
          lowStockAlertsReceived: receivedLowStockAlerts.length,
        },
      };
    },
    close() {
      db.close();
    },
  };
}
