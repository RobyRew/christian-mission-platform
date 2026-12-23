/**
 * The second round of the hardening review H6 (docs/hardening.md, "Hardening review H6"), as tests of
 * 0078_address_by_link.sql: an address verified by an invitation's link gives way to the provider's verified
 * claim, and to nothing else; and the one question the roles screen may ask of an account whose person
 * `person_of_account` does not give. Claims are made as `app_rw` with no context, as the application makes them
 * (P-134); the rows they rest on are written as the superuser. Names and addresses are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../src/client.ts';
import { type Context, withContext } from '../src/context.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;

/** The refusal of a claim of an address another person holds verified. */
const HELD = { code: '23505', constraint: 'person_contact_verified_email' };

let db: MigratedDatabase;
let pool: pg.Pool;
/** A person with an account and no address, who suspends the others. */
let admin: string;

async function asAdmin<R extends object>(text: string, values: unknown[] = []): Promise<R[]> {
  return withClient(db.urls.admin, async (client) => (await client.query<R>(text, values)).rows);
}

async function addPerson(givenName: string, source: string, sub: string | null): Promise<string> {
  const [row] = await asAdmin<{ id: string }>(
    `insert into person (given_name, family_name, source, account_sub) values ($1, 'Example', $2, $3)
     returning id::text as id`,
    [givenName, source, sub],
  );
  if (row === undefined) throw new Error('The insert of a person gave no row');
  return row.id;
}

/** An imported person who holds `email` unverified, as the import writes one. */
async function addImported(givenName: string, email: string): Promise<string> {
  const person = await addPerson(givenName, 'imported', null);
  await asAdmin('insert into person_contact (person_id, email) values ($1, $2)', [person, email]);
  return person;
}

/** `claim_person` as `app_rw`; without `by`, by its five arguments, as a sign-in with the provider makes it. */
async function claim(
  sub: string,
  email: string,
  by?: 'link',
  names: readonly [string | null, string | null] = ['Ada', 'Example'],
): Promise<string | null> {
  const { rows } = await pool.query<{ person: string | null }>(
    by === 'link'
      ? `select claim_person($1, $2, $3, $4, 'en', true)::text as person`
      : `select claim_person($1, $2, $3, $4, 'en')::text as person`,
    [sub, email, ...names],
  );
  return rows[0]?.person ?? null;
}

/** The person of a claim that gives one. */
async function claimed(sub: string, email: string, by?: 'link'): Promise<string> {
  const person = await claim(sub, email, by);
  if (person === null) throw new Error('The claim gave no person');
  return person;
}

async function refusalOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('The claim was not refused');
}

/** The contact of a person, with where a verification came from only when there is one. */
async function contactOf(person: string): Promise<object | undefined> {
  const [row] = await asAdmin<object>(
    `select email, case when verified_at is not null then verified_by end as verified
       from person_contact where person_id = $1`,
    [person],
  );
  return row;
}

/** The audit entries of addresses set back to unverified that name `person`, every column of them. */
async function releasesOf(person: string): Promise<Record<string, unknown>[]> {
  return asAdmin<Record<string, unknown>>(
    `select * from audit_event where action = 'person_contact.unverify' and entity_id = $1`,
    [person],
  );
}

/** Suspends a person under `system.manage`, which the guard of `person` asks of every writer (0032). */
async function suspend(person: string): Promise<void> {
  await withClient(db.urls.admin, async (client) => {
    await client.query('begin');
    await client.query(
      `select set_config('platform.at', now()::text, true), set_config('platform.person', $1, true),
              set_config('platform.permissions', 'system.manage', true)`,
      [admin],
    );
    await client.query('update person set suspended_at = now(), suspended_by = $2 where id = $1', [
      person,
      admin,
    ]);
    await client.query('commit');
  });
}

beforeAll(async () => {
  db = await migratedDatabase();
  pool = createPool(db.urls.app, 2);
  admin = await addPerson('Ari', 'staff', 'sub-ari');
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await db.drop();
}, LONG_TIMEOUT);

describe('an address verified by a link gives way to the provider (claim_person, 0078)', () => {
  test('the owner who signs in gets a person with her address, and the link holder keeps an unverified row', async () => {
    const email = 'one@example.org';
    const holder = await claimed('sub-one-link', email, 'link');
    expect(await contactOf(holder)).toEqual({ email, verified: 'link' });

    const owner = await claimed('sub-one-owner', email);
    expect(owner).not.toBe(holder);
    expect(await contactOf(owner)).toEqual({ email, verified: 'provider' });
    expect(await contactOf(holder)).toEqual({ email, verified: null });
  });

  test('the audit entry names the two people and no address', async () => {
    const email = 'audited@example.org';
    const holder = await claimed('sub-audited-link', email, 'link');
    const owner = await claimed('sub-audited-owner', email);
    const entries = await releasesOf(holder);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      entity: 'person_contact',
      entity_id: holder,
      actor_person: owner,
      actor_system: null,
      fields: ['verified_at', 'verified_by'],
    });
    expect(JSON.stringify(entries)).not.toContain('example.org');
  });

  test('the owner of an imported record is linked to it, with its Alumni role, past a forwarded link', async () => {
    const email = 'alumna@example.org';
    const alumna = await addImported('Iris', email);
    const [season] = await asAdmin<{ id: string }>(
      `insert into season (slug, name, time_zone, state) values ('example-old', '{"en":"Example Old"}',
         'Europe/Madrid', 'archived') returning id::text as id`,
    );
    await asAdmin('insert into participation (person_id, season_id) values ($1, $2)', [
      alumna,
      season?.id,
    ]);
    const holder = await claimed('sub-alumna-forwarded', email, 'link');
    expect(holder).not.toBe(alumna);

    expect(await claimed('sub-alumna-owner', email)).toBe(alumna);
    expect(await contactOf(alumna)).toEqual({ email, verified: 'provider' });
    expect(await contactOf(holder)).toEqual({ email, verified: null });
    expect(
      await asAdmin('select role, season_id::text from role_assignment where person_id = $1', [
        alumna,
      ]),
    ).toEqual([{ role: 'alumni', season_id: season?.id }]);
  });

  test('a person who is here already, and now signs in with the address, gets it too', async () => {
    const owner = await claimed('sub-here', 'here.before@example.org');
    const holder = await claimed('sub-here-link', 'here.now@example.org', 'link');
    expect(await claimed('sub-here', 'here.now@example.org')).toBe(owner);
    expect(await contactOf(owner)).toEqual({ email: 'here.now@example.org', verified: 'provider' });
    expect(await contactOf(holder)).toEqual({ email: 'here.now@example.org', verified: null });
  });

  test('a claim that ends with no person sets nothing back', async () => {
    const email = 'nameless@example.org';
    const holder = await claimed('sub-nameless-link', email, 'link');
    expect(await claim('sub-nameless', email, undefined, [null, null])).toBeNull();
    expect(await contactOf(holder)).toEqual({ email, verified: 'link' });
    expect(await releasesOf(holder)).toEqual([]);
  });

  test('an address the provider verified for another person is refused as before', async () => {
    const email = 'provided@example.org';
    const holder = await claimed('sub-provided', email);
    expect(await refusalOf(claim('sub-provided-other', email))).toMatchObject(HELD);
    expect(await contactOf(holder)).toEqual({ email, verified: 'provider' });
    expect(await releasesOf(holder)).toEqual([]);
  });

  test.each([
    ['the provider', undefined],
    ['a link', 'link'],
  ] as const)('a claim by a link takes no address verified by %s', async (_name, by) => {
    const email = `kept.${by ?? 'provider'}@example.org`;
    const holder = await claimed(`sub-kept-${by ?? 'provider'}`, email, by);
    const taker = `sub-taker-${by ?? 'provider'}`;
    expect(await refusalOf(claim(taker, email, 'link'))).toMatchObject(HELD);
    expect(await contactOf(holder)).toEqual({ email, verified: by ?? 'provider' });
    expect(await releasesOf(holder)).toEqual([]);
    expect(await asAdmin('select id from person where account_sub = $1', [taker])).toEqual([]);
  });

  test("a person's own address goes from the link's to the provider's, and never back", async () => {
    const email = 'own@example.org';
    const person = await claimed('sub-own', email, 'link');
    expect(await claimed('sub-own', email)).toBe(person);
    expect(await contactOf(person)).toEqual({ email, verified: 'provider' });
    expect(await claimed('sub-own', email, 'link')).toBe(person);
    expect(await contactOf(person)).toEqual({ email, verified: 'provider' });
    expect(await releasesOf(person)).toEqual([]);
    // It is the provider's now: another account's claim no longer takes it.
    expect(await refusalOf(claim('sub-own-other', email))).toMatchObject(HELD);
  });
});

describe('the column person_contact.verified_by', () => {
  test('is the provider for a row written without it, takes no third value, and app_rw does not change it', async () => {
    const person = await addImported('Olga', 'olga@example.org');
    expect(
      await asAdmin('select verified_by from person_contact where person_id = $1', [person]),
    ).toEqual([{ verified_by: 'provider' }]);
    await expect(
      asAdmin(`update person_contact set verified_by = 'staff' where person_id = $1`, [person]),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      pool.query(`update person_contact set verified_by = 'provider' where person_id = $1`, [
        person,
      ]),
    ).rejects.toMatchObject({ code: '42501' });
  });

  test("is among what the person's export reads of their contact (lifecycle_rows)", async () => {
    const person = await claimed('sub-export', 'export@example.org', 'link');
    const [row] = await asAdmin<{ item: Record<string, unknown> }>(
      `select item from lifecycle_rows($1) where entity = 'person_contact'`,
      [person],
    );
    expect(row?.item).toMatchObject({ email: 'export@example.org', verified_by: 'link' });
  });
});

describe("an address verified by a link is not among a person's own (lifecycle_own_addresses)", () => {
  async function ownAddresses(person: string): Promise<string[]> {
    const [row] = await asAdmin<{ addresses: string[] }>(
      'select lifecycle_own_addresses($1) as addresses',
      [person],
    );
    return row?.addresses ?? [];
  }

  test('what is kept by the address goes to nobody by a link, and to its owner by the provider', async () => {
    const email = 'forwarded.owner@example.org';
    const stranger = await claimed('sub-lifecycle-stranger', email, 'link');
    expect(await ownAddresses(stranger)).toEqual([]);

    const owner = await claimed('sub-lifecycle-owner', email);
    expect(await ownAddresses(owner)).toEqual([email]);
    expect(await ownAddresses(stranger)).toEqual([]);
  });

  test("a person's own address counts from the day the provider verifies it", async () => {
    const email = 'invited.self@example.org';
    const person = await claimed('sub-lifecycle-self', email, 'link');
    expect(await ownAddresses(person)).toEqual([]);
    expect(await claimed('sub-lifecycle-self', email)).toBe(person);
    expect(await ownAddresses(person)).toEqual([email]);
  });
});

describe('account_person_suspended (0078)', () => {
  const made = (purpose: string | undefined, permissions: readonly string[]): Context => ({
    actor: { person: admin, purpose, permissions, regions: [], seasons: [], teams: [] },
  });

  async function asked(context: Context, sub: string): Promise<boolean | undefined> {
    return withContext(pool, context, async (client) => {
      const { rows } = await client.query<{ suspended: boolean }>(
        'select account_person_suspended($1) as suspended',
        [sub],
      );
      return rows[0]?.suspended;
    });
  }

  beforeAll(async () => {
    await suspend(await addPerson('Sela', 'self', 'sub-suspended'));
    await addPerson('Live', 'self', 'sub-live');
  }, LONG_TIMEOUT);

  test("tells a suspended person's account from the others, for a granter of any place", async () => {
    for (const context of [
      made('roles.assign', ['roles.assign']),
      // A granter of a season holds the permission in its scope alone: the purpose names it.
      made('roles.assign', []),
    ]) {
      expect(await asked(context, 'sub-suspended')).toBe(true);
      expect(await asked(context, 'sub-live')).toBe(false);
      expect(await asked(context, 'sub-of-nobody')).toBe(false);
    }
  });

  test('answers false under a context made for anything else, and outside one', async () => {
    expect(await asked(made(undefined, []), 'sub-suspended')).toBe(false);
    expect(await asked(made('people.view', ['people.view']), 'sub-suspended')).toBe(false);
    const { rows } = await pool.query<{ suspended: boolean | null }>(
      `select account_person_suspended('sub-suspended') as suspended`,
    );
    expect(rows).toEqual([{ suspended: false }]);
  });

  test('is run by app_rw alone', async () => {
    for (const url of [db.urls.web, db.urls.worker]) {
      await expect(
        withClient(url, (client) => client.query(`select account_person_suspended('sub-live')`)),
      ).rejects.toMatchObject({ code: '42501' });
    }
  });
});
