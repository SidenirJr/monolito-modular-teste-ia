export const DOMAIN_MODULE_NAMES = ['inventory', 'finance', 'orders'] as const;

export type DomainModuleName = (typeof DOMAIN_MODULE_NAMES)[number];

export type DeployableProfile = DomainModuleName | 'gateway' | 'all';

export interface DomainEvent<TPayload = Record<string, unknown>> {
  readonly eventId: string;
  readonly eventType: string;
  readonly sourceModule: DomainModuleName;
  readonly occurredAt: string;
  readonly correlationId: string;
  readonly payload: TPayload;
}

export interface ExecutionContext {
  readonly correlationId: string;
}
