import { LOG_LEVELS, type LogLevel } from '@platform/core/log';
import { type Environment, readSettings, SettingsError } from '@platform/core/settings';
import { readPrivateDir } from '@platform/media/settings';
import { z } from 'zod';

/** The scheme of an address the PostgreSQL driver connects to. */
const POSTGRES_ADDRESS = /^postgres(?:ql)?:\/\//;

const settings = z.object({
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  DATABASE_WORKER_URL: z.string().regex(POSTGRES_ADDRESS).optional(),
  // Digits only: `Number` would also take ` 30`, `3e1` or `0x1e`.
  MEDIA_PROCESS_INTERVAL_SECONDS: z
    .string()
    .regex(/^[0-9]{1,4}$/)
    .transform(Number)
    .pipe(z.number().int().min(5).max(3600))
    .optional(),
});

/** Seconds between the end of one round of image processing and the start of the next, when not set. */
const DEFAULT_INTERVAL_SECONDS = 30;

/**
 * The image processing of docs/slices/P1-03.md: the worker's database address, the private file store's
 * directory, and how often pending images are looked for. The settings and the timer they drive go when the
 * queue of P0-09 calls `processPending`.
 */
export interface MediaConfig {
  databaseUrl: string;
  privateDir: string;
  intervalSeconds: number;
}

export interface WorkerConfig {
  logLevel: LogLevel;
  /** Absent when neither the database address nor the private directory is set. */
  media?: MediaConfig;
}

/** A setting left empty, as `NAME=` in an environment file, counts as not set, as `readSettings` counts it. */
function isSet(env: Environment, name: string): boolean {
  const value = env[name];
  return value !== undefined && value !== '';
}

/**
 * Reads the worker's settings. Throws a `SettingsError` naming every setting it cannot use: one that is
 * out of form, or one of `DATABASE_WORKER_URL` and `FILES_PRIVATE_DIR` set without the other.
 */
export function loadConfig(env: Environment): WorkerConfig {
  const faults = new Set<string>();
  const collect = (error: unknown): void => {
    if (!(error instanceof SettingsError)) throw error;
    for (const name of error.settings) faults.add(name);
  };

  let parsed: z.output<typeof settings> | undefined;
  try {
    parsed = readSettings(settings, env);
  } catch (error) {
    collect(error);
  }

  const hasDatabase = isSet(env, 'DATABASE_WORKER_URL');
  const hasDirectory = isSet(env, 'FILES_PRIVATE_DIR');
  let privateDir: string | undefined;
  if (hasDatabase && !hasDirectory) faults.add('FILES_PRIVATE_DIR');
  if (hasDirectory && !hasDatabase) faults.add('DATABASE_WORKER_URL');
  if (hasDirectory) {
    try {
      privateDir = readPrivateDir(env);
    } catch (error) {
      collect(error);
    }
  }

  if (faults.size > 0 || parsed === undefined) throw new SettingsError([...faults].sort());

  const config: WorkerConfig = { logLevel: parsed.LOG_LEVEL };
  if (parsed.DATABASE_WORKER_URL !== undefined && privateDir !== undefined) {
    config.media = {
      databaseUrl: parsed.DATABASE_WORKER_URL,
      privateDir,
      intervalSeconds: parsed.MEDIA_PROCESS_INTERVAL_SECONDS ?? DEFAULT_INTERVAL_SECONDS,
    };
  }
  return config;
}
