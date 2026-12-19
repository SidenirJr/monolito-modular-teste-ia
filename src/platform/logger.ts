export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
  child(defaultMeta: Record<string, unknown>): Logger;
}

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export function createLogger(
  defaultMeta: Record<string, unknown> = {},
  options?: { level?: LogLevel; silent?: boolean },
): Logger {
  const minLevel = options?.level ?? (process.env.LOG_LEVEL as LogLevel | undefined) ?? 'info';
  const silent = options?.silent ?? process.env.LOG_SILENT === 'true';

  function write(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
    if (silent || LEVEL_PRIORITY[level] < LEVEL_PRIORITY[minLevel]) {
      return;
    }

    const entry = {
      timestamp: new Date().toISOString(),
      level,
      message,
      ...defaultMeta,
      ...(meta ?? {}),
    };

    const serialized = JSON.stringify(entry);
    if (level === 'error') {
      process.stderr.write(`${serialized}\n`);
    } else {
      process.stdout.write(`${serialized}\n`);
    }
  }

  return {
    debug: (message, meta) => write('debug', message, meta),
    info: (message, meta) => write('info', message, meta),
    warn: (message, meta) => write('warn', message, meta),
    error: (message, meta) => write('error', message, meta),
    child: (extraMeta) =>
      createLogger({ ...defaultMeta, ...extraMeta }, { level: minLevel, silent }),
  };
}
