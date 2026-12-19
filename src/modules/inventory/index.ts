import { createModuleDatabase } from '../../platform/database.ts';
import type { EventBus } from '../../platform/events/event-bus.ts';
import type { HttpRouter } from '../../platform/http/router.ts';
import type { Logger } from '../../platform/logger.ts';
import type { DomainModule } from '../../platform/module.ts';
import { InventoryService } from './application/inventory-service.ts';
import {
  registerInventoryHttpRoutes,
  registerInventoryInternalRoutes,
} from './infrastructure/http-controller.ts';
import { SqliteInventoryRepository } from './infrastructure/sqlite-inventory-repository.ts';
import type { InventoryContract } from './public/contract.ts';

export interface InventoryModuleInstance extends DomainModule {
  readonly contract: InventoryContract;
}

export function createInventoryModule(deps: {
  dataDir: string;
  eventBus: EventBus;
  logger: Logger;
}): InventoryModuleInstance {
  const db = createModuleDatabase('inventory', { dataDir: deps.dataDir });
  const repository = new SqliteInventoryRepository(db);
  const service = new InventoryService(repository, deps.eventBus);
  const moduleLogger = deps.logger.child({ module: 'inventory' });

  return {
    name: 'inventory',
    contract: service,
    registerRoutes(router: HttpRouter) {
      registerInventoryHttpRoutes(router, service);
    },
    registerInternalRoutes(router: HttpRouter) {
      registerInventoryInternalRoutes(router, service);
    },
    registerEventHandlers(_eventBus: EventBus) {
      moduleLogger.debug('Módulo inventory inicializado (sem assinaturas externas obrigatórias)');
    },
    healthCheck() {
      return {
        status: 'ok',
        module: 'inventory',
        details: {
          productsCount: repository.countProducts(),
        },
      };
    },
    close() {
      db.close();
    },
  };
}
