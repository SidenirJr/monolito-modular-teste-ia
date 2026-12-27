import { createModuleDatabase } from '../../platform/database.ts';
import type { EventBus } from '../../platform/events/event-bus.ts';
import type { HttpRouter } from '../../platform/http/router.ts';
import type { Logger } from '../../platform/logger.ts';
import type { DomainModule } from '../../platform/module.ts';
import { FinanceService } from './application/finance-service.ts';
import {
  registerFinanceHttpRoutes,
  registerFinanceInternalRoutes,
} from './infrastructure/http-controller.ts';
import { PostgresFinanceRepository } from './infrastructure/postgres-finance-repository.ts';
import type { FinanceContract } from './public/contract.ts';

export interface FinanceModuleInstance extends DomainModule {
  readonly contract: FinanceContract;
}

export function createFinanceModule(deps: {
  databaseUrl: string;
  databaseSchema?: string;
  dropSchemaOnClose?: boolean;
  eventBus: EventBus;
  logger: Logger;
}): FinanceModuleInstance {
  const db = createModuleDatabase('finance', {
    connectionString: deps.databaseUrl,
    schema: deps.databaseSchema,
    dropSchemaOnClose: deps.dropSchemaOnClose,
  });
  const repository = new PostgresFinanceRepository(db);
  const service = new FinanceService(repository, deps.eventBus);
  const moduleLogger = deps.logger.child({ module: 'finance' });

  return {
    name: 'finance',
    contract: service,
    async initialize() {
      await db.initialize();
      await repository.migrate();
    },
    registerRoutes(router: HttpRouter) {
      registerFinanceHttpRoutes(router, service);
    },
    registerInternalRoutes(router: HttpRouter) {
      registerFinanceInternalRoutes(router, service);
    },
    registerEventHandlers(_eventBus: EventBus) {
      moduleLogger.debug('Módulo finance inicializado');
    },
    async healthCheck() {
      return {
        status: 'ok',
        module: 'finance',
        details: {
          accountsCount: await repository.countAccounts(),
        },
      };
    },
    async close() {
      await db.close();
    },
  };
}
