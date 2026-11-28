/**
 * The directories of the two file stores (docs/slices/P1-03.md). Each is a setting of its own, so that a
 * deployment gives them separate volumes: the public one mounted in `web` read-only, the private one never
 * mounted there.
 */
import { type Environment, readSettings } from '@platform/core/settings';
import { z } from 'zod';

/**
 * An absolute path of ASCII letters, digits and `. _ - /`, without a `..` segment: nothing a shell, a
 * configuration file or a log line would read as anything but a path.
 */
const directory = z
  .string()
  .regex(/^\/[A-Za-z0-9._/-]*$/)
  .refine((path) => !path.split('/').includes('..'));

const privateSettings = z.object({ FILES_PRIVATE_DIR: directory });
const publicSettings = z.object({ FILES_PUBLIC_DIR: directory });

/** The private store's directory, `FILES_PRIVATE_DIR`: originals and variants. */
export function readPrivateDir(env: Environment): string {
  return readSettings(privateSettings, env).FILES_PRIVATE_DIR;
}

/** The public store's directory, `FILES_PUBLIC_DIR`: published copies only. */
export function readPublicDir(env: Environment): string {
  return readSettings(publicSettings, env).FILES_PUBLIC_DIR;
}
