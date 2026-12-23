/**
 * The two programs of PostgreSQL the copies are made and restored with, `pg_dump` and `pg_restore`
 * (docs/slices/P1-20.md). Each is started without a shell; where it connects, and the password, go to it in
 * its environment, never in its arguments, which any process of the machine can read. The rest of this
 * command's environment, which holds other secrets, is not passed on.
 *
 * The dump goes through standard output and standard input, on the file itself. What a program writes on its
 * standard error can repeat rows, names and hosts, so it is read for a known cause and never repeated.
 */
import { spawn } from 'node:child_process';
import { open } from 'node:fs/promises';
import { join } from 'node:path';

import { parse as readAsDriver } from 'pg-connection-string';

import { codeOf } from './errors.ts';
import { type Env, placeOf, Refusal, valueOf } from './settings.ts';

/** The directory of the programs, when they are not on the path; tools/db/local.ts reads the same setting. */
const PROGRAMS = 'PLATFORM_PGBIN';
const DEFAULT_PATH = '/usr/local/bin:/usr/bin:/bin';

type Program = 'pg_dump' | 'pg_restore';

/** What the program reads in its environment to connect as `url` says, and nothing else. */
export function programEnvironment(env: Env, url: string): Record<string, string> {
  const { host, port, database } = placeOf(url);
  const read = readAsDriver(url);
  const mode = (read as { sslmode?: unknown }).sslmode;
  return {
    PATH: valueOf(env, 'PATH') ?? DEFAULT_PATH,
    LC_ALL: 'C',
    PGHOST: host,
    PGPORT: port,
    PGDATABASE: database,
    ...(read.user === undefined ? {} : { PGUSER: read.user }),
    ...(read.password === undefined ? {} : { PGPASSWORD: read.password }),
    ...(typeof mode === 'string' ? { PGSSLMODE: mode } : {}),
  };
}

/** The most of a program's standard error that is kept, to look for a cause in. */
const HEARD = 65_536;

async function runProgram(
  env: Env,
  program: Program,
  args: readonly string[],
  url: string,
  file: { path: string; as: 'input' | 'output' },
): Promise<void> {
  const directory = valueOf(env, PROGRAMS);
  const handle = await open(file.path, file.as === 'output' ? 'wx' : 'r', 0o600);
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(directory === undefined ? program : join(directory, program), args, {
        env: programEnvironment(env, url),
        stdio: [
          file.as === 'input' ? handle.fd : 'ignore',
          file.as === 'output' ? handle.fd : 'ignore',
          'pipe',
        ],
      });
      let heard = '';
      child.stderr?.setEncoding('utf8').on('data', (text: string) => {
        if (heard.length < HEARD) heard += text;
      });
      child.on('error', (error) => {
        reject(
          codeOf(error) === 'ENOENT'
            ? new Refusal(`${program} is not installed here`)
            : new Error(`${program} could not be started`),
        );
      });
      child.on('close', (code) => {
        if (code === 0) resolve();
        else if (heard.includes('server version mismatch')) {
          reject(new Refusal(`${program} is of an older version than the server`));
        } else reject(new Refusal(`${program} ended with code ${String(code ?? 'none')}`));
      });
    });
    if (file.as === 'output') await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Dumps the database of `url` into the new file `path`, as another session's exported snapshot sees it. */
export async function dump(env: Env, url: string, snapshot: string, path: string): Promise<void> {
  await runProgram(
    env,
    'pg_dump',
    ['--no-password', '--format=custom', `--snapshot=${snapshot}`, '--lock-wait-timeout=60000'],
    url,
    { path, as: 'output' },
  );
}

/** Restores the dump `path` into the database of `url`, all of it in one transaction or nothing. */
export async function restoreDump(env: Env, url: string, path: string): Promise<void> {
  await runProgram(
    env,
    'pg_restore',
    [
      '--no-password',
      '--exit-on-error',
      '--single-transaction',
      `--dbname=${placeOf(url).database}`,
    ],
    url,
    { path, as: 'input' },
  );
}
