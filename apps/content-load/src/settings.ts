/**
 * The content tool's settings (docs/slices/P1-15.md, "src/settings.ts"), read through
 * `@platform/core/settings`: a setting it cannot use is named, never its value. `check` reads none; `load`
 * reads the database's address, the two file stores and the wait; `report` reads the address alone.
 */
import { addressProblem } from '@platform/db/address';
import { type Environment, readSettings } from '@platform/core/settings';
import { z } from 'zod';

/** How long `load` waits for the worker by default, in seconds (decision 9). */
export const WAIT_SECONDS_DEFAULT = 900;
export const WAIT_SECONDS_MIN = 60;
export const WAIT_SECONDS_MAX = 7200;

const POSTGRES_ADDRESS = /^postgres(?:ql)?:\/\//;

/** An address of PostgreSQL the driver can read. Nothing of it is kept in a refusal. */
const databaseAddress = z
  .string()
  .refine((value) => POSTGRES_ADDRESS.test(value) && addressProblem(value) === undefined);

/**
 * An absolute path of ASCII letters, digits and `. _ - /`, without a `..` segment, as
 * `@platform/media/settings` reads the stores' directories.
 */
const directory = z
  .string()
  .regex(/^\/[A-Za-z0-9._/-]*$/)
  .refine((path) => !path.split('/').includes('..'));

const reportSchema = z.object({
  // The address of the role app_rw: the tool writes through the stores as that role (decision 7).
  DATABASE_APP_URL: databaseAddress,
});

const loadSchema = reportSchema.extend({
  FILES_PRIVATE_DIR: directory,
  FILES_PUBLIC_DIR: directory,
  CONTENT_LOAD_WAIT_SECONDS: z.coerce
    .number()
    .int()
    .min(WAIT_SECONDS_MIN)
    .max(WAIT_SECONDS_MAX)
    .default(WAIT_SECONDS_DEFAULT),
});

export interface ReportSettings {
  /** The address of the role `app_rw`. */
  databaseUrl: string;
}

export interface LoadSettings extends ReportSettings {
  /** `FILES_PRIVATE_DIR`: originals and variants. */
  privateDir: string;
  /** `FILES_PUBLIC_DIR`: published copies. */
  publicDir: string;
  /** How long to wait for the worker to process the pictures uploaded, in seconds. */
  waitSeconds: number;
}

/** The settings of `report`. Throws a `SettingsError` naming each setting it cannot use. */
export function readReportSettings(env: Environment): ReportSettings {
  const parsed = readSettings(reportSchema, env);
  return { databaseUrl: parsed.DATABASE_APP_URL };
}

/** The settings of `load`. Throws a `SettingsError` naming each setting it cannot use. */
export function readLoadSettings(env: Environment): LoadSettings {
  const parsed = readSettings(loadSchema, env);
  return {
    databaseUrl: parsed.DATABASE_APP_URL,
    privateDir: parsed.FILES_PRIVATE_DIR,
    publicDir: parsed.FILES_PUBLIC_DIR,
    waitSeconds: parsed.CONTENT_LOAD_WAIT_SECONDS,
  };
}
