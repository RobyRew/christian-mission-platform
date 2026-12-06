/**
 * A bootstrap that writes no mark refuses a marked database before it changes anything, a role's password
 * included (docs/slices/P0-07.md, "After the review: part 1", 21): the roles belong to the whole cluster, and
 * a staging deployment still on it would lose its logins.
 *
 * Every address carries the password the environment gives its role, the production run's as the staging
 * run's, so that even a bootstrap that changed the roles first would leave each role the password it had.
 * The order is therefore held by the statements bootstrap() sends, read with a spy on the driver's client:
 * before the refusal, nothing but reads. The stored forms of the passwords are compared as well: each form
 * has a fresh salt, so a bootstrap that sets a password changes its form even to the same password.
 */
import { randomBytes } from 'node:crypto';

import pg from 'pg';
import { describe, expect, test, vi } from 'vitest';

import { withDatabase } from '../src/address.ts';
import { bootstrap, type BootstrapOptions, SERVICE_ROLES } from '../src/bootstrap.ts';
import { withClient } from '../src/client.ts';
import { adminUrl, migratorUrl } from './support/database.ts';

const LONG_TIMEOUT = 120_000;
const ROLES = ['migrator', ...Object.keys(SERVICE_ROLES)];
/**
 * How many times the refused run is tried before its stored forms are found changed. Another test file's
 * bootstrap may set the same passwords between the two reads, as the roles are the whole cluster's; a
 * bootstrap that sets them itself changes every form on every try.
 */
const TRIES = 5;

function setting(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '')
    throw new Error(`${name} is not set: run npm run db:setup`);
  return value;
}

function optionsFor(database: string, mark: string | null): BootstrapOptions {
  return {
    adminUrl: adminUrl(),
    migratorUrl: withDatabase(migratorUrl(), database),
    serviceUrls: Object.fromEntries(
      Object.entries(SERVICE_ROLES).map(([role, name]) => [
        role,
        withDatabase(setting(name), database),
      ]),
    ),
    mark,
    // The local cluster is the place of every address here; the stand-in accepts each one.
    checkAddress: () => undefined,
  };
}

/** The stored form of each role's password, as the superuser reads it. */
async function storedForms(): Promise<Record<string, string | null>> {
  return withClient(adminUrl(), async (client) => {
    const result = await client.query<{ rolname: string; rolpassword: string | null }>(
      'select rolname, rolpassword from pg_authid where rolname = any($1::text[]) order by rolname',
      [ROLES],
    );
    return Object.fromEntries(result.rows.map((row) => [row.rolname, row.rolpassword]));
  });
}

/** Every statement the driver's clients are asked to send while `work` runs, in order. */
async function statementsOf(work: () => Promise<void>): Promise<string[]> {
  const spy = vi.spyOn(pg.Client.prototype, 'query');
  try {
    await work();
    // Read before the spy is restored, which forgets its calls.
    return spy.mock.calls.map(([first]) => {
      const text: unknown = typeof first === 'string' ? first : (first as { text?: unknown }).text;
      return typeof text === 'string' ? text.trim() : '';
    });
  } finally {
    spy.mockRestore();
  }
}

describe('a bootstrap that writes no mark, on a marked database', () => {
  test(
    'is refused after reads only, and every role keeps the stored form of its password',
    async () => {
      const database = `test_${randomBytes(8).toString('hex')}`;
      try {
        // The positive control of the spy: the staging run's statements change the roles.
        const staging = await statementsOf(() => bootstrap(optionsFor(database, 'staging')));
        expect(staging.some((text) => /^alter role /i.test(text))).toBe(true);

        let kept = false;
        for (let attempt = 0; attempt < TRIES && !kept; attempt += 1) {
          const before = await storedForms();
          expect(Object.keys(before).sort()).toEqual([...ROLES].sort());

          const sent = await statementsOf(async () => {
            await expect(bootstrap(optionsFor(database, null))).rejects.toThrow(/carries a mark/);
          });
          // The order: everything sent before the refusal reads, and nothing changes.
          expect(sent.length).toBeGreaterThan(0);
          for (const text of sent) expect(text).toMatch(/^select\b/i);

          kept = JSON.stringify(await storedForms()) === JSON.stringify(before);
        }
        expect(kept).toBe(true);
      } finally {
        await withClient(adminUrl(), async (client) => {
          await client.query(
            `drop database if exists ${client.escapeIdentifier(database)} with (force)`,
          );
        });
      }
    },
    LONG_TIMEOUT,
  );
});
