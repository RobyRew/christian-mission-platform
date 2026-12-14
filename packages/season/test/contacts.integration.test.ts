import { randomUUID } from 'node:crypto';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Client, createPool, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { SEED_PEOPLE, SEED_REGIONS, SEED_SEASONS } from '../../db/src/seed/data.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { SeasonError } from '../src/errors.ts';
import { contactCandidates, listContacts, removeContact, setContact } from '../src/store.ts';
import { organisationManager, seasonManager } from './support/contexts.ts';

// docs/slices/P1-01.md, acceptance test 18 (decision 6, "src/store.ts" contacts): without a context made for
// `seasons.manage` on the season nothing is read or written; `contactCandidates` gives only people with a
// standing staff assignment in the organisation, the season or the region, and records a read;
// `setContact` with anyone else is `not_candidate`; `listContacts` records a read. Written from the
// contract alone, on the seed: Ana and Mara (System Admins) and Dan (Director) hold their roles in the
// organisation, Sam is the seeded season's Coordinator and its contact for the East.

const LONG_TIMEOUT = 60_000;

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
}

function region(key: string): string {
  const found = SEED_REGIONS.find((each) => each.key === key);
  if (found === undefined) throw new Error(`The seed has no region ${key}`);
  return found.id;
}

const ANA = seeded('Ana');
const MARA = seeded('Mara');
const DAN = seeded('Dan');
const SAM = seeded('Sam');
// docs/slices/P4-06.md: the Treasurer of the organisation, a standing staff assignment too.
const TEO = seeded('Teo');
const LUCIA = seeded('Lucía');
const EAST = region('east');
const WEST = region('west');
const SEASON = SEED_SEASONS[0]?.id ?? '';

let database: MigratedDatabase;
let pool: pg.Pool;
/** A second season, a draft, which no context of these tests is made for unless it says so. */
let otherSeason: string;
/** The people the tests add, each named for the assignment they hold. */
type Added =
  | 'eastRegional'
  | 'westRegional'
  | 'otherSeason'
  | 'missionary'
  | 'revoked'
  | 'ended'
  | 'waiting'
  | 'future';
const added: Partial<Record<Added, string>> = {};

async function admin<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, work);
}

async function addPerson(givenName: string): Promise<string> {
  return admin(async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff') returning id`,
      [givenName],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no person');
    return row.id;
  });
}

/** Adds a person with one assignment, written by the superuser with the columns given. */
async function addAssigned(
  givenName: string,
  assignment: {
    role: string;
    scopeType: 'org' | 'season' | 'region';
    season?: string;
    region?: string;
  },
): Promise<string> {
  const person = await addPerson(givenName);
  const { role, scopeType, season = null, region: regionId = null } = assignment;
  await admin(async (client) => {
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, season_id, region_id)
       values ($1, $2, $3, $4::uuid, $5::uuid)`,
      [person, role, scopeType, season, regionId],
    );
  });
  return person;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  pool = createPool(database.urls.app, 4);
  pool.on('error', () => undefined);
  otherSeason = randomUUID();
  await admin(async (client) => {
    await client.query(
      `insert into season (id, slug, name, time_zone) values ($1, 'autumn-camps-2030', $2::jsonb, 'Europe/Madrid')`,
      [otherSeason, JSON.stringify({ en: 'Autumn Camps 2030' })],
    );
  });

  // Standing staff assignments in a region.
  added.eastRegional = await addAssigned('Rhea', {
    role: 'regional_coordinator',
    scopeType: 'region',
    region: EAST,
  });
  added.westRegional = await addAssigned('Wes', {
    role: 'regional_coordinator',
    scopeType: 'region',
    region: WEST,
  });
  // A staff role in another season.
  added.otherSeason = await addAssigned('Otto', {
    role: 'coordinator',
    scopeType: 'season',
    season: otherSeason,
  });
  // A role of the season that is not a staff role.
  added.missionary = await addAssigned('Mia', {
    role: 'missionary',
    scopeType: 'season',
    season: SEASON,
  });
  // Staff roles in the organisation that do not stand: revoked, ended, waiting, not begun, each written so
  // by the superuser's insert.
  added.revoked = await admin(async (client) => {
    const person = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Rex', 'Example', 'staff') returning id`,
    );
    const id = person.rows[0]?.id ?? '';
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, revoked_at, revoked_by)
       values ($1, 'treasurer', 'org', now(), $2)`,
      [id, ANA],
    );
    return id;
  });
  added.ended = await admin(async (client) => {
    const person = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Enid', 'Example', 'staff') returning id`,
    );
    const id = person.rows[0]?.id ?? '';
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, starts_at, ends_at)
       values ($1, 'treasurer', 'org', now() - interval '2 days', now() - interval '1 day')`,
      [id],
    );
    return id;
  });
  added.waiting = await admin(async (client) => {
    const person = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Wanda', 'Example', 'staff') returning id`,
    );
    const id = person.rows[0]?.id ?? '';
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, active) values ($1, 'treasurer', 'org', false)`,
      [id],
    );
    return id;
  });
  added.future = await admin(async (client) => {
    const person = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Faye', 'Example', 'staff') returning id`,
    );
    const id = person.rows[0]?.id ?? '';
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, starts_at)
       values ($1, 'treasurer', 'org', now() + interval '1 day')`,
      [id],
    );
    return id;
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
}, LONG_TIMEOUT);

/** Runs `work` in one transaction of the staff application's role under `context`. */
function under<T>(context: Context, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  return withContext(pool, context, work);
}

/** A Coordinator of the seeded season: `seasons.manage` for that season only. */
const coordinator = (): Context => seasonManager(SAM, [SEASON]);
/** A context made for `seasons.manage` that reaches another season only. */
const elsewhere = (): Context => seasonManager(DAN, [otherSeason]);

interface ContactRow {
  region_id: string;
  person_id: string;
}

async function storedContacts(): Promise<ContactRow[]> {
  return admin(async (client) => {
    const result = await client.query<ContactRow>(
      `select region_id::text as region_id, person_id::text as person_id from season_region_contact
        where season_id = $1 order by region_id`,
      [SEASON],
    );
    return result.rows;
  });
}

async function versionOf(season: string): Promise<number> {
  return admin(async (client) => {
    const result = await client.query<{ version: number }>(
      `select version from season where id = $1`,
      [season],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no such season');
    return row.version;
  });
}

interface AccessRow {
  id: string;
  actor_person: string | null;
  kind: string;
  subject: string;
  filter: string;
  row_count: number;
}

/** The records of reads written after `after`, oldest first. */
async function accessSince(after: string): Promise<AccessRow[]> {
  return admin(async (client) => {
    const result = await client.query<AccessRow>(
      `select id::text as id, actor_person::text as actor_person, kind, subject, filter::text as filter,
              row_count
         from data_access_event where id > $1::bigint order by id`,
      [after],
    );
    return result.rows;
  });
}

async function lastAccess(): Promise<string> {
  return admin(async (client) => {
    const result = await client.query<{ id: string }>(
      `select coalesce(max(id), 0)::text as id from data_access_event`,
    );
    return result.rows[0]?.id ?? '0';
  });
}

async function auditCount(): Promise<number> {
  return admin(async (client) => {
    const result = await client.query<{ count: number }>(
      `select count(*)::int as count from audit_event`,
    );
    return result.rows[0]?.count ?? 0;
  });
}

/** Every given name a record of a read must not hold. */
const NAMES = ['Ana', 'Mara', 'Dan', 'Sam', 'Rhea', 'Wes', 'Example'];

function expectNoName(text: string): void {
  for (const name of NAMES) expect(text).not.toContain(name);
}

async function expectCode(work: Promise<unknown>, code: string): Promise<void> {
  const error: unknown = await work.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(SeasonError);
  expect((error as SeasonError).code).toBe(code);
}

describe('18. without a context made for seasons.manage on the season, nothing is read or written', () => {
  test(
    '18: the store reads no contact and no candidate under a context made for another season',
    async () => {
      expect(await under(elsewhere(), (client) => listContacts(client, SEASON))).toEqual([]);
      expect(
        await under(elsewhere(), (client) =>
          contactCandidates(client, { season: SEASON, region: EAST }),
        ),
      ).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    '18: setContact and removeContact under a context made for another season change nothing',
    async () => {
      const before = await storedContacts();
      const version = await versionOf(SEASON);
      const audits = await auditCount();
      expect(before).toEqual([{ region_id: EAST, person_id: SAM }]);

      await expect(
        under(elsewhere(), (client) =>
          setContact(client, { season: SEASON, region: WEST, person: DAN, expected: version }),
        ),
      ).rejects.toThrow();
      await expect(
        under(elsewhere(), (client) =>
          removeContact(client, { season: SEASON, region: EAST, expected: version }),
        ),
      ).rejects.toThrow();

      expect(await storedContacts()).toEqual(before);
      expect(await versionOf(SEASON)).toBe(version);
      expect(await auditCount()).toBe(audits);
    },
    LONG_TIMEOUT,
  );

  test(
    '18: the table and the names of its people are hidden from a context for another season, another permission, or none',
    async () => {
      const contexts: Context[] = [
        elsewhere(),
        // The season's place, for another permission.
        {
          actor: {
            person: DAN,
            purpose: 'events.manage',
            permissions: [],
            regions: [],
            seasons: [SEASON],
            teams: [],
          },
        },
        // The organisation, for another permission.
        {
          actor: {
            person: DAN,
            purpose: 'events.manage',
            permissions: ['events.manage'],
            regions: [],
            seasons: [],
            teams: [],
          },
        },
      ];
      for (const context of contexts) {
        const seen = await under(context, async (client) => {
          const contacts = await client.query<{ count: number }>(
            `select count(*)::int as count from season_region_contact`,
          );
          const person = await client.query<{ count: number }>(
            `select count(*)::int as count from person where id = $1`,
            [SAM],
          );
          return [contacts.rows[0]?.count, person.rows[0]?.count];
        });
        expect(seen).toEqual([0, 0]);
      }

      // No context at all: a plain transaction of the staff application's role.
      const plain = await withClient(database.urls.app, async (client) => {
        const result = await client.query<{ count: number }>(
          `select count(*)::int as count from season_region_contact`,
        );
        return result.rows[0]?.count;
      });
      expect(plain).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    '18: row security refuses an insert of a contact under a context made for another season',
    async () => {
      const error: unknown = await under(elsewhere(), async (client) => {
        await client.query(
          `insert into season_region_contact (season_id, region_id, person_id) values ($1, $2, $3)`,
          [SEASON, WEST, DAN],
        );
      }).then(
        () => undefined,
        (thrown: unknown) => thrown,
      );
      expect((error as { code?: unknown } | undefined)?.code).toBe('42501');
      expect(await storedContacts()).toEqual([{ region_id: EAST, person_id: SAM }]);
    },
    LONG_TIMEOUT,
  );

  test(
    "18: the same contexts made for seasons.manage on the season read the contact and the contact's name",
    async () => {
      for (const context of [coordinator(), organisationManager(DAN)]) {
        const seen = await under(context, async (client) => {
          const contacts = await client.query<{ count: number }>(
            `select count(*)::int as count from season_region_contact where season_id = $1`,
            [SEASON],
          );
          const person = await client.query<{ count: number }>(
            `select count(*)::int as count from person where id = $1`,
            [SAM],
          );
          return [contacts.rows[0]?.count, person.rows[0]?.count];
        });
        expect(seen).toEqual([1, 1]);
      }
    },
    LONG_TIMEOUT,
  );
});

describe('18. contactCandidates', () => {
  const eastExpected = (): string[] => [ANA, MARA, DAN, SAM, TEO, added.eastRegional ?? ''].sort();
  const westExpected = (): string[] => [ANA, MARA, DAN, SAM, TEO, added.westRegional ?? ''].sort();

  test(
    '18: gives only people with a standing staff assignment in the organisation, the season or the region',
    async () => {
      for (const context of [coordinator(), organisationManager(DAN)]) {
        const east = await under(context, (client) =>
          contactCandidates(client, { season: SEASON, region: EAST }),
        );
        expect(east.map((each) => each.person).sort()).toEqual(eastExpected());
        const west = await under(context, (client) =>
          contactCandidates(client, { season: SEASON, region: WEST }),
        );
        expect(west.map((each) => each.person).sort()).toEqual(westExpected());
      }
    },
    LONG_TIMEOUT,
  );

  test(
    '18: leaves out a revoked, ended, waiting or not yet begun assignment, a role that is not staff, another season and another region',
    async () => {
      const east = await under(coordinator(), (client) =>
        contactCandidates(client, { season: SEASON, region: EAST }),
      );
      const people = east.map((each) => each.person);
      for (const left of [
        added.revoked,
        added.ended,
        added.waiting,
        added.future,
        added.missionary,
        added.otherSeason,
        added.westRegional,
        LUCIA,
      ]) {
        expect(people).not.toContain(left);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    '18: names each candidate by their given and family name',
    async () => {
      const east = await under(coordinator(), (client) =>
        contactCandidates(client, { season: SEASON, region: EAST }),
      );
      const sam = east.find((each) => each.person === SAM);
      expect(sam?.name).toContain('Sam');
      expect(sam?.name).toContain('Example');
      const rhea = east.find((each) => each.person === added.eastRegional);
      expect(rhea?.name).toContain('Rhea');
    },
    LONG_TIMEOUT,
  );

  test(
    '18: records one read by the acting person, with the number of rows and no name',
    async () => {
      const mark = await lastAccess();
      const east = await under(coordinator(), (client) =>
        contactCandidates(client, { season: SEASON, region: EAST }),
      );
      const records = await accessSince(mark);
      expect(records).toHaveLength(1);
      const [record] = records;
      expect(record?.kind).toBe('read');
      expect(record?.actor_person).toBe(SAM);
      expect(record?.row_count).toBe(east.length);
      expect(record?.subject).not.toBe('');
      expectNoName(record?.filter ?? '');
    },
    LONG_TIMEOUT,
  );
});

describe('18. setContact', () => {
  test(
    '18: refuses anyone who is not a candidate with not_candidate and changes nothing',
    async () => {
      const before = await storedContacts();
      const version = await versionOf(SEASON);
      const audits = await auditCount();
      const refused: [string, string | undefined][] = [
        [WEST, LUCIA],
        [EAST, added.westRegional],
        [WEST, added.eastRegional],
        [WEST, added.otherSeason],
        [WEST, added.missionary],
        [WEST, added.revoked],
        [WEST, added.ended],
        [WEST, added.waiting],
        [WEST, added.future],
      ];
      for (const [regionId, person] of refused) {
        await expectCode(
          under(coordinator(), (client) =>
            setContact(client, {
              season: SEASON,
              region: regionId,
              person: person ?? '',
              expected: version,
            }),
          ),
          'not_candidate',
        );
      }
      expect(await storedContacts()).toEqual(before);
      expect(await versionOf(SEASON)).toBe(version);
      expect(await auditCount()).toBe(audits);
    },
    LONG_TIMEOUT,
  );

  test(
    '18: writes a candidate as the contact of the region and raises the version',
    async () => {
      const version = await versionOf(SEASON);
      const wes = added.westRegional ?? '';
      const saved = await under(coordinator(), (client) =>
        setContact(client, { season: SEASON, region: WEST, person: wes, expected: version }),
      );
      expect(saved.version).toBe(version + 1);
      expect(await versionOf(SEASON)).toBe(version + 1);
      expect(await storedContacts()).toEqual(
        [
          { region_id: EAST, person_id: SAM },
          { region_id: WEST, person_id: wes },
        ].sort((one, other) => one.region_id.localeCompare(other.region_id)),
      );
    },
    LONG_TIMEOUT,
  );
});

describe('18. listContacts', () => {
  test(
    '18: gives each region its contact and records one read by the acting person, with no name',
    async () => {
      const mark = await lastAccess();
      const contacts = await under(coordinator(), (client) => listContacts(client, SEASON));
      expect(contacts).toHaveLength(2);

      const east = contacts.find((each) => each.person === SAM);
      expect(east?.region).toBe('east');
      expect(east?.name).toContain('Sam');
      const west = contacts.find((each) => each.person === added.westRegional);
      expect(west?.region).toBe('west');
      expect(west?.name).toContain('Wes');

      const records = await accessSince(mark);
      expect(records).toHaveLength(1);
      const [record] = records;
      expect(record?.kind).toBe('read');
      expect(record?.actor_person).toBe(SAM);
      expect(record?.row_count).toBe(2);
      expectNoName(record?.filter ?? '');
    },
    LONG_TIMEOUT,
  );

  test(
    "18: removeContact under the season's context takes the contact away",
    async () => {
      const version = await versionOf(SEASON);
      const saved = await under(coordinator(), (client) =>
        removeContact(client, { season: SEASON, region: WEST, expected: version }),
      );
      expect(saved.version).toBe(version + 1);
      expect(await storedContacts()).toEqual([{ region_id: EAST, person_id: SAM }]);
    },
    LONG_TIMEOUT,
  );
});
