import { randomUUID } from 'node:crypto';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { loadActor } from '../src/actor.ts';
import { createPool, withClient } from '../src/client.ts';
import { createInvitation } from '../src/invitations.ts';
import { SEED_PEOPLE, SEED_SEASONS } from '../src/seed/data.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

// docs/hardening.md, P1-S5: the export of a person's invitations (lifecycle_rows, migration 0074) leaves
// out the token hash, the address hash and the address mark, and keeps the rest of the row.

describe('P1-S5: the export of a person own invitations', () => {
  let database: MigratedDatabase;
  let pool: pg.Pool;
  let ana = '';
  let season = '';

  beforeAll(async () => {
    database = await migratedDatabase({ environment: 'ci' });
    await seed({ adminUrl: database.urls.admin });
    pool = createPool(database.urls.app, 2);
    pool.on('error', () => undefined);
    ana = SEED_PEOPLE.find((each) => each.givenName === 'Ana')?.id ?? '';
    season = SEED_SEASONS[0]?.id ?? '';
  }, 120_000);
  afterAll(async () => {
    await pool.end();
    await database.drop();
  }, 60_000);

  test('holds no token hash, address hash or address mark, and does hold the row', async () => {
    const actor = await loadActor(pool, ana, { secondFactor: true });
    if (actor === undefined) throw new Error('The test relies on Ana as an actor');
    const { id } = await createInvitation(pool, actor, {
      role: 'coordinator',
      scope: { type: 'season', id: season },
      address: `export.${randomUUID().slice(0, 8)}@example.org`,
      addressKey: new Uint8Array(32).fill(3),
    });
    const rows = await withClient(database.urls.admin, async (client) => {
      const stored = await client.query<{
        token_hash: string | null;
        address_hash: string | null;
        address_mark: string | null;
      }>(
        `select encode(token_hash, 'hex') as token_hash, encode(address_hash, 'hex') as address_hash,
                encode(address_mark, 'hex') as address_mark
           from role_invitation where id = $1`,
        [id],
      );
      const exported = await client.query<{ item: Record<string, unknown> }>(
        `select item from lifecycle_rows($1) where entity = 'role_invitation' and item ->> 'id' = $2`,
        [ana, id],
      );
      return { stored: stored.rows[0], exported: exported.rows };
    });
    // The control: the row is exported, with its masked address, and the three values exist in the table.
    expect(rows.exported).toHaveLength(1);
    expect(rows.exported[0]?.item).toMatchObject({ id });
    expect(rows.stored?.token_hash).toBeTruthy();
    expect(rows.stored?.address_hash).toBeTruthy();
    expect(rows.stored?.address_mark).toBeTruthy();
    const item = rows.exported[0]?.item ?? {};
    expect(String(item['masked'])).toContain('…@');
    for (const name of ['token_hash', 'address_hash', 'address_mark']) {
      expect(item, name).not.toHaveProperty(name);
    }
    const text = JSON.stringify(item);
    for (const kept of [
      rows.stored?.token_hash,
      rows.stored?.address_hash,
      rows.stored?.address_mark,
    ]) {
      expect(text).not.toContain(kept ?? 'no value');
    }
  });
});
