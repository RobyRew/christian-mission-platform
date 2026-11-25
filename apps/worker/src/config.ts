import { LOG_LEVELS, type LogLevel } from '@platform/core/log';
import { z } from 'zod';

const settings = z.object({
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
});

export interface WorkerConfig {
  logLevel: LogLevel;
}

/** Thrown when the environment holds a setting the worker cannot use. Names the settings, never their values. */
export class ConfigError extends Error {
  readonly settings: readonly string[];

  constructor(names: readonly string[]) {
    super(`Invalid settings: ${names.join(', ')}`);
    this.name = 'ConfigError';
    this.settings = names;
  }
}

export function loadConfig(env: Readonly<Record<string, string | undefined>>): WorkerConfig {
  const parsed = settings.safeParse(env);
  if (!parsed.success) {
    const names = new Set(parsed.error.issues.map((issue) => issue.path.join('.')));
    throw new ConfigError([...names].sort());
  }
  return { logLevel: parsed.data.LOG_LEVEL };
}
