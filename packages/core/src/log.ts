/**
 * Structured logging: one JSON object per line (docs/plan/02-architecture.md §12).
 *
 * Fields are flat scalars on purpose. A line carries ids, counts, durations and states. It never carries
 * personal data: no names, addresses, message text or form answers (docs/plan/04-security-privacy.md §7.3).
 */

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];

export type LogValue = string | number | boolean | null;

export type LogFields = Readonly<Record<string, LogValue>>;

export interface Logger {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
  /** Returns a logger that adds `fields` to every line it writes. */
  child(fields: LogFields): Logger;
}

export interface LoggerOptions {
  /** Name of the service writing the lines: `web`, `app` or `worker`. */
  service: string;
  /** Lines below this level are dropped. Defaults to `info`. */
  level?: LogLevel;
  /** Receives each finished line without its newline. Defaults to standard output. */
  write?: (line: string) => void;
  /** Clock for the `time` field. Defaults to the system clock. */
  now?: () => Date;
}

/** Keys the logger sets itself. A caller's field with one of these names is left out of the line. */
const RESERVED_KEYS: ReadonlySet<string> = new Set(['time', 'level', 'service', 'msg']);

function writeToStdout(line: string): void {
  process.stdout.write(`${line}\n`);
}

export function createLogger(options: LoggerOptions): Logger {
  const threshold = LOG_LEVELS.indexOf(options.level ?? 'info');
  const write = options.write ?? writeToStdout;
  const now = options.now ?? (() => new Date());

  function build(bound: LogFields): Logger {
    function emit(level: LogLevel, message: string, fields?: LogFields): void {
      if (LOG_LEVELS.indexOf(level) < threshold) return;
      const line: Record<string, LogValue> = {
        time: now().toISOString(),
        level,
        service: options.service,
        msg: message,
      };
      for (const [key, value] of Object.entries({ ...bound, ...fields })) {
        if (!RESERVED_KEYS.has(key)) line[key] = value;
      }
      write(JSON.stringify(line));
    }

    return {
      debug: (message, fields) => {
        emit('debug', message, fields);
      },
      info: (message, fields) => {
        emit('info', message, fields);
      },
      warn: (message, fields) => {
        emit('warn', message, fields);
      },
      error: (message, fields) => {
        emit('error', message, fields);
      },
      child: (fields) => build({ ...bound, ...fields }),
    };
  }

  return build({});
}
