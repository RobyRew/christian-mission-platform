/**
 * The choice of recipients against a database (docs/slices/P1-14.md, acceptance tests 22 to 24, decisions
 * 17 and 19): `readersOf` under `digest` and `inboxReaders` under `contact-alert`, over the seed's staff and
 * assignments the test adds, and under any other context no one. The database is this file's own; the seed,
 * people, addresses, switches and assignments are written through the superuser.
 */
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '@platform/db/client';
import { type Queryable, withContext } from '@platform/db/context';
import { SEED_CONTACTS, SEED_PEOPLE, SEED_SEASONS } from '@platform/db/seed/data';
import { BASE_LOCALE, isLocale } from '@platform/i18n';
import { seed } from '@platform/db/seed';

import { inboxReaders, readersOf, type Recipient } from '../src/notices/recipients.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';

const LONG_TIMEOUT = 60_000;

const OTHER_SEASON = '5eed0014-0000-4000-8000-000000000302';

/** The people this file adds, each with what makes them count or not. */
const ADDED = {
  orgCoordinator: '5eed0014-0000-4000-8000-000000000401',
  otherSeasonCoordinator: '5eed0014-0000-4000-8000-000000000402',
  treasurer: '5eed0014-0000-4000-8000-000000000403',
  revoked: '5eed0014-0000-4000-8000-000000000404',
  ended: '5eed0014-0000-4000-8000-000000000405',
  inactive: '5eed0014-0000-4000-8000-000000000406',
  digestOff: '5eed0014-0000-4000-8000-000000000407',
  unverified: '5eed0014-0000-4000-8000-000000000408',
  noContact: '5eed0014-0000-4000-8000-000000000409',
  alertOff: '5eed0014-0000-4000-8000-000000000410',
  missionary: '5eed0014-0000-4000-8000-000000000411',
} as const;

type Added = keyof typeof ADDED;

const LOCALES: Record<Added, 'en' | 'ro' | 'es'> = {
  orgCoordinator: 'es',
  otherSeasonCoordinator: 'ro',
  treasurer: 'ro',
  revoked: 'en',
  ended: 'en',
  inactive: 'en',
  digestOff: 'es',
  unverified: 'en',
  noContact: 'en',
  alertOff: 'ro',
  missionary: 'en',
};

/** The given name of an added person: a label of what the person is in the test, not a name. */
function labelOf(key: Added): string {
  return `Added ${key}`;
}

function addressOf(key: Added): string {
  return `${key.toLowerCase()}@example.org`;
}

let database: MigratedDatabase | undefined;
let workerPool: pg.Pool | undefined;
let season = '';

function db(): MigratedDatabase {
  if (database === undefined) throw new Error('The migrated database is missing.');
  return database;
}

function worker(): pg.Pool {
  if (workerPool === undefined) throw new Error('The worker pool is missing.');
  return workerPool;
}

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  season = SEED_SEASONS[0]?.id ?? '';
  if (season === '') throw new Error('The seed has no season.');
  workerPool = new pg.Pool({ connectionString: database.urls.worker, max: 4 });

  await withClient(db().urls.admin, async (client) => {
    await client.query(
      `insert into season (id, slug, name, time_zone) values
         ($1, 'example-other-season', '{"en": "Example Other Season"}', 'Europe/Madrid')`,
      [OTHER_SEASON],
    );
    for (const key of Object.keys(ADDED) as Added[]) {
      await client.query(
        `insert into person (id, given_name, family_name, locale, source) values ($1, $2, 'Example', $3, 'staff')`,
        [ADDED[key], labelOf(key), LOCALES[key]],
      );
      if (key === 'noContact') continue;
      await client.query(
        `insert into person_contact (person_id, email, verified_at) values ($1, $2, $3)`,
        [
          ADDED[key],
          addressOf(key),
          key === 'unverified' ? null : new Date('2026-11-01T09:00:00Z'),
        ],
      );
    }
    const orgCoordinator = (person: string): Promise<unknown> =>
      client.query(
        `insert into role_assignment (person_id, role, scope_type) values ($1, 'coordinator', 'org')`,
        [person],
      );
    await orgCoordinator(ADDED.orgCoordinator);
    await orgCoordinator(ADDED.digestOff);
    await orgCoordinator(ADDED.unverified);
    await orgCoordinator(ADDED.noContact);
    await orgCoordinator(ADDED.alertOff);
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, season_id) values ($1, 'coordinator', 'season', $2)`,
      [ADDED.otherSeasonCoordinator, OTHER_SEASON],
    );
    await client.query(
      `insert into role_assignment (person_id, role, scope_type) values ($1, 'treasurer', 'org')`,
      [ADDED.treasurer],
    );
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, revoked_at)
       values ($1, 'coordinator', 'org', now() - interval '1 hour')`,
      [ADDED.revoked],
    );
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, starts_at, ends_at)
       values ($1, 'coordinator', 'org', now() - interval '3 days', now() - interval '1 day')`,
      [ADDED.ended],
    );
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, active) values ($1, 'coordinator', 'org', false)`,
      [ADDED.inactive],
    );
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, season_id) values ($1, 'missionary', 'season', $2)`,
      [ADDED.missionary, season],
    );
    await client.query(
      `insert into notification_pref (person_id, kind, enabled) values
         ($1, 'application_digest', false), ($2, 'contact_alert', false)`,
      [ADDED.digestOff, ADDED.alertOff],
    );
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await workerPool?.end();
  await database?.drop();
}, LONG_TIMEOUT);

type Seen = Pick<Recipient, 'person' | 'address' | 'locale' | 'givenName'>;

/** The fields of a recipient the tests compare, sorted by person. */
function seen(recipients: readonly Recipient[]): Seen[] {
  return recipients
    .map(({ person, address, locale, givenName }) => ({ person, address, locale, givenName }))
    .sort((a, b) => a.person.localeCompare(b.person));
}

function expectedSeeded(givenName: string): Seen {
  const person = SEED_PEOPLE.find((each) => each.givenName === givenName);
  const contact = SEED_CONTACTS.find((each) => each.personId === person?.id);
  if (person === undefined || contact === undefined) {
    throw new Error(`The seed has no person and address for ${givenName}`);
  }
  const locale = person.locale ?? BASE_LOCALE;
  return {
    person: person.id,
    address: contact.email,
    locale: isLocale(locale) ? locale : BASE_LOCALE,
    givenName,
  };
}

function expectedAdded(key: Added): Seen {
  return {
    person: ADDED[key],
    address: addressOf(key),
    locale: LOCALES[key],
    givenName: labelOf(key),
  };
}

function sorted(list: Seen[]): Seen[] {
  return [...list].sort((a, b) => a.person.localeCompare(b.person));
}

function persons(recipients: readonly Recipient[]): string[] {
  return recipients.map((each) => each.person).sort();
}

async function underDigest<T>(work: (client: Queryable) => Promise<T>): Promise<T> {
  return withContext(worker(), { system: 'digest' }, work);
}

async function underAlert<T>(work: (client: Queryable) => Promise<T>): Promise<T> {
  return withContext(worker(), { system: 'contact-alert' }, work);
}

describe('readersOf under digest (acceptance 22)', () => {
  test('gives the System Admins, the Director, a Coordinator of the organisation and of the season, with locale and address', async () => {
    const readers = await underDigest((client) => readersOf(client, season));
    expect(seen(readers)).toEqual(
      sorted([
        expectedSeeded('Ana'),
        expectedSeeded('Mara'),
        expectedSeeded('Dan'),
        expectedSeeded('Sam'),
        expectedAdded('orgCoordinator'),
        expectedAdded('alertOff'),
      ]),
    );
  });

  test.each([
    'otherSeasonCoordinator',
    'treasurer',
    'revoked',
    'ended',
    'inactive',
    'digestOff',
    'unverified',
    'noContact',
    'missionary',
  ] as Added[])('leaves out %s', async (key) => {
    const readers = await underDigest((client) => readersOf(client, season));
    expect(readers.length).toBeGreaterThan(0);
    expect(persons(readers)).not.toContain(ADDED[key]);
  });

  test('for the other season gives its Coordinator and the organisation’s readers, not the seeded season’s Coordinator', async () => {
    const readers = await underDigest((client) => readersOf(client, OTHER_SEASON));
    const ids = persons(readers);
    expect(ids).toContain(ADDED.otherSeasonCoordinator);
    expect(ids).toContain(ADDED.orgCoordinator);
    expect(ids).toContain(seeded('Dan'));
    expect(ids).not.toContain(seeded('Sam'));
  });
});

describe('inboxReaders under contact-alert (acceptance 23)', () => {
  test('a Treasurer addressed by person is given', async () => {
    const readers = await underAlert((client) => inboxReaders(client, { person: ADDED.treasurer }));
    expect(seen(readers)).toEqual([expectedAdded('treasurer')]);
  });

  test('a Coordinator addressed by person is given', async () => {
    const readers = await underAlert((client) =>
      inboxReaders(client, { person: ADDED.orgCoordinator }),
    );
    expect(seen(readers)).toEqual([expectedAdded('orgCoordinator')]);
  });

  test('a seeded System Admin addressed by person is given', async () => {
    const readers = await underAlert((client) => inboxReaders(client, { person: seeded('Ana') }));
    expect(seen(readers)).toEqual([expectedSeeded('Ana')]);
  });

  test('a Missionary addressed by person gives nobody', async () => {
    const readers = await underAlert((client) =>
      inboxReaders(client, { person: ADDED.missionary }),
    );
    expect(readers).toEqual([]);
  });

  test.each(['revoked', 'ended', 'inactive', 'unverified', 'noContact'] as Added[])(
    'a Coordinator addressed by person who is %s gives nobody',
    async (key) => {
      const readers = await underAlert((client) => inboxReaders(client, { person: ADDED[key] }));
      expect(readers).toEqual([]);
    },
  );

  test('a person with contact_alert off is left out when addressed by person', async () => {
    const alertOff = await underAlert((client) => inboxReaders(client, { person: ADDED.alertOff }));
    expect(alertOff).toEqual([]);
    // Mara, a System Admin of the seed, has the contact alerts off.
    const mara = await underAlert((client) => inboxReaders(client, { person: seeded('Mara') }));
    expect(mara).toEqual([]);
  });

  // Corrected by the lead (docs/slices/P1-14.md, "As built, and after the review"): the inbox is the
  // organisation's, so a Coordinator of one season, who holds inbox.manage for that season only, cannot open
  // it and is not alerted. This test expected every active Coordinator.
  test('a role gives its Coordinators of the organisation and leaves out a Coordinator of one season', async () => {
    const readers = await underAlert((client) => inboxReaders(client, { role: 'coordinator' }));
    expect(seen(readers)).toEqual(
      sorted([expectedAdded('orgCoordinator'), expectedAdded('digestOff')]),
    );
    const people = readers.map((reader) => reader.person);
    expect(people).not.toContain(seeded('Sam'));
    expect(people).not.toContain(ADDED.otherSeasonCoordinator);
  });

  test('the Treasurer role gives the Treasurer, who holds the inbox under a condition', async () => {
    const readers = await underAlert((client) => inboxReaders(client, { role: 'treasurer' }));
    // The seed has a Treasurer of its own (docs/slices/P4-06.md), who reads beside the one added here.
    expect(persons(readers)).toContain(seeded('Teo'));
    expect(seen(readers.filter((reader) => reader.person !== seeded('Teo')))).toEqual([
      expectedAdded('treasurer'),
    ]);
  });

  test('a role nobody holds the inbox in gives nobody', async () => {
    const readers = await underAlert((client) => inboxReaders(client, { role: 'missionary' }));
    expect(readers).toEqual([]);
  });
});

describe('under any other context no one (acceptance 24)', () => {
  test.each(['reminders', 'retention', 'mail-delivery', 'guardian-consent'])(
    'under %s readersOf and inboxReaders return no one',
    async (system) => {
      const readers = await withContext(worker(), { system }, (client) =>
        readersOf(client, season),
      );
      expect(readers).toEqual([]);
      const byRole = await withContext(worker(), { system }, (client) =>
        inboxReaders(client, { role: 'coordinator' }),
      );
      expect(byRole).toEqual([]);
      const byPerson = await withContext(worker(), { system }, (client) =>
        inboxReaders(client, { person: ADDED.treasurer }),
      );
      expect(byPerson).toEqual([]);
    },
  );

  test('with no context readersOf and inboxReaders return no one', async () => {
    expect(await readersOf(worker(), season)).toEqual([]);
    expect(await inboxReaders(worker(), { role: 'coordinator' })).toEqual([]);
    expect(await inboxReaders(worker(), { person: seeded('Ana') })).toEqual([]);
  });

  test('the positive control: under digest and contact-alert the same calls give someone', async () => {
    expect((await underDigest((client) => readersOf(client, season))).length).toBeGreaterThan(0);
    expect(
      (await underAlert((client) => inboxReaders(client, { role: 'coordinator' }))).length,
    ).toBeGreaterThan(0);
  });
});

// Added by the lead after the mutation checks of part 1: a message addressed to a role alerts those who hold
// that role now. Each person below holds the inbox through an assignment of another role that stands, and the
// role the message is addressed to through an assignment that does not.
describe('a message addressed to a role alerts only those who hold that role now', () => {
  const HOLDERS = {
    revokedTreasurer: '5eed0014-0000-4000-8000-000000000501',
    inactiveTreasurer: '5eed0014-0000-4000-8000-000000000502',
    laterTreasurer: '5eed0014-0000-4000-8000-000000000503',
    endedTreasurer: '5eed0014-0000-4000-8000-000000000504',
  } as const;

  beforeAll(async () => {
    await withClient(db().urls.admin, async (client) => {
      for (const [key, person] of Object.entries(HOLDERS)) {
        await client.query(
          `insert into person (id, given_name, family_name, source) values ($1, $2, 'Example', 'staff')`,
          [person, `Holder ${key}`],
        );
        await client.query(
          `insert into person_contact (person_id, email, verified_at) values ($1, $2, now())`,
          [person, `${key.toLowerCase()}@example.org`],
        );
        await client.query(
          `insert into role_assignment (person_id, role, scope_type) values ($1, 'coordinator', 'org')`,
          [person],
        );
      }
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, revoked_at)
         values ($1, 'treasurer', 'org', now() - interval '1 hour')`,
        [HOLDERS.revokedTreasurer],
      );
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, active) values ($1, 'treasurer', 'org', false)`,
        [HOLDERS.inactiveTreasurer],
      );
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, starts_at)
         values ($1, 'treasurer', 'org', now() + interval '1 day')`,
        [HOLDERS.laterTreasurer],
      );
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, starts_at, ends_at)
         values ($1, 'treasurer', 'org', now() - interval '3 days', now() - interval '1 day')`,
        [HOLDERS.endedTreasurer],
      );
    });
  }, LONG_TIMEOUT);

  test('a Treasurer who coordinates one season is not alerted to a message to the role coordinator', async () => {
    // docs/slices/P1-09.md, ruling 35: such a person cannot open that message.
    const person = '5eed0014-0000-4000-8000-000000000505';
    await withClient(db().urls.admin, async (client) => {
      await client.query(
        `insert into person (id, given_name, family_name, source) values ($1, 'Holder ofBoth', 'Example', 'staff')`,
        [person],
      );
      await client.query(
        `insert into person_contact (person_id, email, verified_at) values ($1, 'both@example.org', now())`,
        [person],
      );
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, season_id) values
           ($1, 'coordinator', 'season', $2), ($1, 'treasurer', 'org', null)`,
        [person, season],
      );
    });
    try {
      const ofCoordinators = await underAlert((client) =>
        inboxReaders(client, { role: 'coordinator' }),
      );
      expect(persons(ofCoordinators)).not.toContain(person);
      expect(persons(ofCoordinators)).toContain(ADDED.orgCoordinator);
      const ofTreasurers = await underAlert((client) =>
        inboxReaders(client, { role: 'treasurer' }),
      );
      expect(persons(ofTreasurers)).toContain(person);
    } finally {
      await withClient(db().urls.admin, (client) =>
        client.query(
          `update role_assignment set revoked_at = now() - interval '1 minute' where person_id = $1`,
          [person],
        ),
      );
    }
  });

  test('a revoked, an inactive, a later and an ended assignment of the role count for nothing', async () => {
    const readers = await underAlert((client) => inboxReaders(client, { role: 'treasurer' }));
    // The Treasurer added here and the seed's own (docs/slices/P4-06.md), and none of the four assignments
    // that count for nothing.
    expect(persons(readers)).toEqual([ADDED.treasurer, seeded('Teo')].sort());
  });

  test('each of them is still alerted to a message addressed to their standing role', async () => {
    const readers = await underAlert((client) => inboxReaders(client, { role: 'coordinator' }));
    for (const person of Object.values(HOLDERS)) expect(persons(readers)).toContain(person);
  });
});
