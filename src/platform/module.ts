import type { DomainModuleName } from '../shared/types.ts';
import type { EventBus } from './events/event-bus.ts';
import type { HttpRouter } from './http/router.ts';

/**
 * Interface padrão que todo módulo de domínio do Monólito Modular implementa.
 * Permite que o Composition Root inicialize módulos de forma seletiva (todos juntos
 * ou individualmente para escalonamento independente).
 */
export interface DomainModule {
  readonly name: DomainModuleName;
  initialize(): Promise<void>;
  registerRoutes(router: HttpRouter): void;
  registerInternalRoutes(router: HttpRouter): void;
  registerEventHandlers(eventBus: EventBus): void;
  healthCheck(): Promise<{
    status: 'ok';
    module: DomainModuleName;
    details?: Record<string, unknown>;
  }>;
  close(): Promise<void>;
}
