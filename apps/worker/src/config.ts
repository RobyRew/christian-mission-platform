import { LOG_LEVELS, type LogLevel } from '@platform/core/log';
import { type Environment, readSettings } from '@platform/core/settings';
import { z } from 'zod';

const settings = z.object({
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
});

export interface WorkerConfig {
  logLevel: LogLevel;
}

/** Reads the worker's settings. Throws a `SettingsError` naming a setting it cannot use. */
export function loadConfig(env: Environment): WorkerConfig {
  const parsed = readSettings(settings, env);
  return { logLevel: parsed.LOG_LEVEL };
}
