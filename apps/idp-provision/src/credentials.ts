import { randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import type { Credentials } from './reconcile.ts';

/** Only the file's owner may read or write it. */
const OWNER_ONLY = 0o600;

/** Asks the system to put what it holds for `path` on the disk. */
function flush(path: string): void {
  const descriptor = openSync(path, 'r');
  try {
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Writes the credentials the provider generated to `path` as JSON, readable by the file's owner only.
 *
 * The secrets are written to a new file beside `path`, created for its owner alone and flushed to the disk,
 * which then takes the place of `path` in one step. A file that existed before, whatever its permissions
 * and whoever had it open, is never written to: its readers keep the old content, `path` is at no moment a
 * file others can read the secrets from, and an interrupted run leaves either the old file or the new one,
 * whole.
 */
export function writeCredentials(path: string, credentials: Credentials): void {
  const directory = dirname(path);
  const temporary = join(directory, `.${basename(path)}.${randomBytes(8).toString('hex')}.tmp`);
  // 'wx' fails when the name exists, so the file is always one this call created.
  const descriptor = openSync(temporary, 'wx', OWNER_ONLY);
  try {
    try {
      // writeFileSync writes until the whole text is out; a short write cannot pass for a finished one.
      writeFileSync(descriptor, `${JSON.stringify(credentials, null, 2)}\n`);
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  // The new name is itself an entry of the directory, which is flushed in turn.
  flush(directory);
}
