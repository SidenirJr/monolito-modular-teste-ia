import type { IncomingMessage, ServerResponse } from 'node:http';
import { AppError, ValidationError } from '../../shared/errors.ts';
import { generateId } from '../../shared/id.ts';
import type { Logger } from '../logger.ts';

import type { Metrics } from '../metrics.ts';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface HttpRequestContext {
  readonly method: HttpMethod;
  readonly path: string;
  readonly params: Record<string, string>;
  readonly query: URLSearchParams;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: unknown;
  readonly correlationId: string;
}

export interface HttpResponsePayload {
  readonly status?: number;
  readonly body?: unknown;
  readonly html?: string;
  readonly headers?: Record<string, string>;
}

export type RouteHandler = (
  req: HttpRequestContext,
) => Promise<HttpResponsePayload> | HttpResponsePayload;

interface CompiledRoute {
  readonly method: HttpMethod;
  readonly pattern: string;
  readonly segments: string[];
  readonly handler: RouteHandler;
  readonly duration?: ReturnType<Metrics['duration']>;
}

interface ProxyRule {
  readonly prefix: string;
  readonly targetBaseUrl: string;
}

export class HttpRouter {
  private readonly routes: CompiledRoute[] = [];
  private readonly proxies: ProxyRule[] = [];
  private readonly logger: Logger;

  private readonly metrics?: Metrics;

  constructor(logger: Logger, metrics?: Metrics) {
    this.metrics = metrics;
    this.logger = logger.child({ component: 'http-router' });
  }

  register(method: HttpMethod, pattern: string, handler: RouteHandler): void {
    const normalized = normalizePath(pattern);
    this.routes.push({
      method,
      pattern: normalized,
      segments: splitSegments(normalized),
      handler,
      duration:
        normalized.startsWith('/api/') || normalized.startsWith('/_internal/')
          ? this.metrics?.duration(
              normalized.startsWith('/api/') ? 'http' : 'internal',
              `${method} ${normalized}`,
            )
          : undefined,
    });
  }

  get(pattern: string, handler: RouteHandler): void {
    this.register('GET', pattern, handler);
  }

  post(pattern: string, handler: RouteHandler): void {
    this.register('POST', pattern, handler);
  }

  put(pattern: string, handler: RouteHandler): void {
    this.register('PUT', pattern, handler);
  }

  patch(pattern: string, handler: RouteHandler): void {
    this.register('PATCH', pattern, handler);
  }

  delete(pattern: string, handler: RouteHandler): void {
    this.register('DELETE', pattern, handler);
  }

  proxyPrefix(prefix: string, targetBaseUrl: string): void {
    this.proxies.push({
      prefix: normalizePath(prefix),
      targetBaseUrl: targetBaseUrl.replace(/\/+$/, ''),
    });
  }

  listRoutes(): Array<{ method: HttpMethod; pattern: string }> {
    return this.routes.map((route) => ({ method: route.method, pattern: route.pattern }));
  }

  async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const rawUrl = req.url ?? '/';
    const url = new URL(rawUrl, 'http://localhost');
    const path = normalizePath(url.pathname);
    const method = (req.method ?? 'GET').toUpperCase() as HttpMethod;
    const incomingCorrelation = req.headers['x-correlation-id'];
    const correlationId =
      typeof incomingCorrelation === 'string' && incomingCorrelation.trim().length > 0
        ? incomingCorrelation.trim()
        : generateId('corr');

    res.setHeader('x-correlation-id', correlationId);

    try {
      const matched = this.matchRoute(method, path);
      if (matched) {
        const duration = matched.route.duration;
        if (duration) {
          const start = performance.now();
          res.once('finish', () =>
            duration.observe((performance.now() - start) / 1000, res.statusCode >= 400),
          );
        }
        const body = await readJsonBody(req);
        const result = await matched.route.handler({
          method,
          path,
          params: matched.params,
          query: url.searchParams,
          headers: req.headers,
          body,
          correlationId,
        });

        const status = result.status ?? 200;
        if (result.headers) {
          for (const [key, value] of Object.entries(result.headers)) {
            res.setHeader(key, value);
          }
        }
        if (typeof result.html === 'string') {
          res.statusCode = status;
          res.setHeader('content-type', 'text/html; charset=utf-8');
          res.end(result.html);
          return;
        }
        sendJson(res, status, result.body ?? null);
        return;
      }

      const proxy = this.matchProxy(path);
      if (proxy) {
        await this.forwardToProxy(req, res, proxy, rawUrl, correlationId);
        return;
      }

      sendJson(res, 404, {
        error: {
          code: 'ROUTE_NOT_FOUND',
          message: `Rota não encontrada: ${method} ${path}`,
        },
      });
    } catch (error) {
      if (error instanceof AppError) {
        this.logger.warn('Erro de aplicação na requisição HTTP', {
          method,
          path,
          correlationId,
          code: error.code,
          statusCode: error.statusCode,
          message: error.message,
        });
        sendJson(res, error.statusCode, error.toJSON());
        return;
      }

      const message = error instanceof Error ? error.message : 'Erro interno inesperado';
      this.logger.error('Erro não tratado na requisição HTTP', {
        method,
        path,
        correlationId,
        error: message,
      });
      sendJson(res, 500, {
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Erro interno inesperado no servidor.',
        },
      });
    }
  }

  private matchRoute(
    method: HttpMethod,
    path: string,
  ): { route: CompiledRoute; params: Record<string, string> } | null {
    const incomingSegments = splitSegments(path);

    for (const route of this.routes) {
      if (route.method !== method) {
        continue;
      }
      if (route.segments.length !== incomingSegments.length) {
        continue;
      }

      const params: Record<string, string> = {};
      let matched = true;

      for (let i = 0; i < route.segments.length; i += 1) {
        const expected = route.segments[i];
        const actual = incomingSegments[i];
        if (expected.startsWith(':')) {
          params[expected.slice(1)] = decodeURIComponent(actual);
        } else if (expected !== actual) {
          matched = false;
          break;
        }
      }

      if (matched) {
        return { route, params };
      }
    }

    return null;
  }

  private matchProxy(path: string): ProxyRule | null {
    for (const rule of this.proxies) {
      if (path === rule.prefix || path.startsWith(`${rule.prefix}/`)) {
        return rule;
      }
    }
    return null;
  }

  private async forwardToProxy(
    req: IncomingMessage,
    res: ServerResponse,
    proxy: ProxyRule,
    rawUrl: string,
    correlationId: string,
  ): Promise<void> {
    const targetUrl = `${proxy.targetBaseUrl}${rawUrl}`;
    const rawBody = await readRawBody(req);
    const method = (req.method ?? 'GET').toUpperCase();

    const upstream = await fetch(targetUrl, {
      method,
      headers: {
        'content-type': req.headers['content-type'] ?? 'application/json',
        'x-correlation-id': correlationId,
      },
      body: method === 'GET' || method === 'HEAD' || rawBody.length === 0 ? undefined : rawBody,
    });

    const text = await upstream.text();
    const contentType = upstream.headers.get('content-type') ?? 'application/json';
    const upstreamInstanceId = upstream.headers.get('x-instance-id');
    res.statusCode = upstream.status;
    res.setHeader('content-type', contentType);
    res.setHeader('x-proxied-by', 'modular-monolith-gateway');
    if (upstreamInstanceId) {
      res.setHeader('x-upstream-instance-id', upstreamInstanceId);
    }
    res.end(text);
  }
}

function normalizePath(path: string): string {
  if (!path || path === '/') {
    return '/';
  }
  const trimmed = path.replace(/\/+$/, '');
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

function splitSegments(path: string): string[] {
  if (path === '/') {
    return [];
  }
  return path.slice(1).split('/');
}

async function readRawBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  const maxBytes = 1024 * 1024; // 1 MB

  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.length;
    if (totalBytes > maxBytes) {
      throw new ValidationError('Payload excede o limite máximo de 1MB.');
    }
    chunks.push(buffer);
  }

  return Buffer.concat(chunks).toString('utf-8');
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const raw = await readRawBody(req);
  if (raw.trim().length === 0) {
    return {};
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw new ValidationError('Corpo da requisição não é um JSON válido.');
  }
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}
