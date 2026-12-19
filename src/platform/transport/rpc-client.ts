import {
  ConflictError,
  DomainRuleError,
  ExternalModuleError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors.ts';
import type { DomainModuleName } from '../../shared/types.ts';

export interface RpcCallOptions {
  readonly targetModule: DomainModuleName;
  readonly baseUrl: string;
  readonly operation: string;
  readonly payload: unknown;
  readonly correlationId: string;
  readonly timeoutMs?: number;
}

/**
 * Cliente HTTP RPC interno utilizado exclusivamente pelos adaptadores remotos
 * quando um módulo é implantado em um processo/container separado.
 *
 * Mantém semântica transparente de erros de domínio entre chamadas In-Process e HTTP.
 */
export async function invokeRemoteModuleRpc<TResponse>(
  options: RpcCallOptions,
): Promise<TResponse> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const url = `${baseUrl}/_internal/${options.targetModule}/${options.operation}`;
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 5000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-correlation-id': options.correlationId,
      },
      body: JSON.stringify(options.payload ?? {}),
      signal: controller.signal,
    });

    const data = (await response.json()) as Record<string, unknown>;

    if (!response.ok) {
      const errorObj = (data.error ?? {}) as {
        code?: string;
        message?: string;
        details?: Record<string, unknown>;
      };
      const code = errorObj.code ?? 'REMOTE_ERROR';
      const message = errorObj.message ?? `HTTP ${response.status}`;

      if (response.status === 400) {
        throw new ValidationError(message, errorObj.details);
      }
      if (response.status === 404) {
        throw new NotFoundError(message, errorObj.details);
      }
      if (response.status === 409) {
        throw new ConflictError(message, errorObj.details);
      }
      if (response.status === 422) {
        throw new DomainRuleError(code, message, errorObj.details);
      }

      throw new ExternalModuleError(
        options.targetModule,
        message,
        response.status,
        errorObj.details,
      );
    }

    return data as TResponse;
  } catch (error) {
    if (
      error instanceof ValidationError ||
      error instanceof NotFoundError ||
      error instanceof ConflictError ||
      error instanceof DomainRuleError ||
      error instanceof ExternalModuleError
    ) {
      throw error;
    }

    const message = error instanceof Error ? error.message : String(error);
    throw new ExternalModuleError(options.targetModule, message);
  } finally {
    clearTimeout(timer);
  }
}
