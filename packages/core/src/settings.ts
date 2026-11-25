import type { z } from 'zod';

/** The environment as a process sees it. */
export type Environment = Readonly<Record<string, string | undefined>>;

/**
 * Thrown when the environment holds a setting a service cannot use, or lacks one it needs.
 *
 * It carries the names of the settings and never their values: a value can be a secret, and this error is
 * logged.
 */
export class SettingsError extends Error {
  readonly settings: readonly string[];

  constructor(names: readonly string[]) {
    super(`Invalid settings: ${names.join(', ')}`);
    this.name = 'SettingsError';
    this.settings = names;
  }
}

/**
 * Validates the environment against a schema whose keys are the names of the settings. An empty value
 * counts as absent. Returns the parsed settings, or throws a {@link SettingsError} naming every setting at
 * fault.
 */
export function readSettings<Schema extends z.ZodType>(
  schema: Schema,
  env: Environment,
): z.output<Schema> {
  // A setting left empty, as `NAME=` in an environment file, is a setting that is not set.
  const present = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined && value !== ''),
  );
  const parsed = schema.safeParse(present);
  if (parsed.success) return parsed.data;
  const names = new Set(parsed.error.issues.map((issue) => issue.path.join('.') || '(settings)'));
  throw new SettingsError([...names].sort());
}
