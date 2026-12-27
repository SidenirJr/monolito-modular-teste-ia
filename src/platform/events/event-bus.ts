import type { DomainEvent } from '../../shared/types.ts';
import type { Logger } from '../logger.ts';

export type EventHandler<TPayload = Record<string, unknown>> = (
  event: DomainEvent<TPayload>,
) => Promise<void> | void;

export interface EventBus {
  subscribe<TPayload = Record<string, unknown>>(
    eventType: string,
    handler: EventHandler<TPayload>,
  ): void;
  publish<TPayload = Record<string, unknown>>(event: DomainEvent<TPayload>): Promise<void>;
  dispatchLocal<TPayload = Record<string, unknown>>(event: DomainEvent<TPayload>): Promise<void>;
  getPublishedEvents(): ReadonlyArray<DomainEvent>;
}

export interface HybridEventBusOptions {
  /**
   * URLs base de outros processos/instâncias de módulos que devem receber
   * eventos publicados quando rodando em modo distribuído/escalado.
   */
  remotePeerUrls?: string[];
  logger: Logger;
  onPublish?: (eventType: string) => void;
}

/**
 * EventBus híbrido:
 * - No modo Monólito Unificado: entrega eventos em memória (latência ~0ms).
 * - No modo Escalado por Domínio: entrega localmente E propaga para peers remotos
 *   via endpoint interno POST /_internal/events.
 */
export class HybridEventBus implements EventBus {
  private readonly handlers = new Map<string, Array<EventHandler<unknown>>>();
  private readonly publishedEvents: DomainEvent[] = [];
  private readonly remotePeerUrls: string[];
  private readonly logger: Logger;

  private readonly onPublish?: HybridEventBusOptions['onPublish'];

  constructor(options: HybridEventBusOptions) {
    this.onPublish = options.onPublish;
    this.remotePeerUrls = Array.from(
      new Set((options.remotePeerUrls ?? []).map((url) => url.replace(/\/+$/, ''))),
    );
    this.logger = options.logger.child({ component: 'event-bus' });
  }

  subscribe<TPayload = Record<string, unknown>>(
    eventType: string,
    handler: EventHandler<TPayload>,
  ): void {
    const existing = this.handlers.get(eventType) ?? [];
    existing.push(handler as EventHandler<unknown>);
    this.handlers.set(eventType, existing);
  }

  async publish<TPayload = Record<string, unknown>>(event: DomainEvent<TPayload>): Promise<void> {
    this.onPublish?.(event.eventType);
    this.publishedEvents.push(event as DomainEvent);
    this.logger.info('Publicando evento de domínio', {
      eventId: event.eventId,
      eventType: event.eventType,
      sourceModule: event.sourceModule,
      correlationId: event.correlationId,
      remotePeers: this.remotePeerUrls.length,
    });

    await this.dispatchLocal(event);

    if (this.remotePeerUrls.length > 0) {
      await Promise.all(
        this.remotePeerUrls.map(async (peerUrl) => {
          try {
            const response = await fetch(`${peerUrl}/_internal/events`, {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                'x-correlation-id': event.correlationId,
              },
              body: JSON.stringify(event),
            });
            if (!response.ok) {
              this.logger.warn('Peer remoto retornou erro ao receber evento', {
                peerUrl,
                eventType: event.eventType,
                status: response.status,
              });
            }
          } catch (error) {
            this.logger.warn('Falha ao propagar evento para peer remoto', {
              peerUrl,
              eventType: event.eventType,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }),
      );
    }
  }

  async dispatchLocal<TPayload = Record<string, unknown>>(
    event: DomainEvent<TPayload>,
  ): Promise<void> {
    const exactHandlers = this.handlers.get(event.eventType) ?? [];
    const wildcardHandlers = this.handlers.get('*') ?? [];
    const allHandlers = [...exactHandlers, ...wildcardHandlers];

    for (const handler of allHandlers) {
      await handler(event);
    }
  }

  getPublishedEvents(): ReadonlyArray<DomainEvent> {
    return this.publishedEvents;
  }
}
