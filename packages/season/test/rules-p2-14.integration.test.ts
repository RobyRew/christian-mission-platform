import { createHash, randomUUID } from 'node:crypto';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { chatProvisioningHandler } from '../../../apps/worker/src/chat/provision.ts';
import { type Client, createPool, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { ChatError } from '../src/chat/errors.ts';
import { buildRoster } from '../src/chat/roster.ts';
import {
  chatSeasons,
  issueTicket,
  listResets,
  recordReset,
  recordSync,
  redeemTicket,
  replaceUnread,
  requestReset,
  rosterRows,
  rosterStates,
  searchPeople,
  waitingResets,
} from '../src/chat/store.ts';

// docs/hardening.md, "P2-14 — the chat in the portal": the rules that live in the database or in the store
// over it, written from their sentences on a season of invented people (all of them named Example).

const LONG_TIMEOUT = 60_000;
const SERVICE_SECRET = 'S'.repeat(40);

let database: MigratedDatabase;
let appPool: pg.Pool;
let workerPool: pg.Pool;

/** The people seeded by name, and `application:<name>` for the application of each that has one. */
interface Ids {
  [key: string]: string;
  adult: string;
  coordinator: string;
  coordinatorElsewhere: string;
  declined: string;
  director: string;
  ended: string;
  inactive: string;
  long: string;
  minorNoThenYes: string;
  minorNone: string;
  minorYes: string;
  minorYesThenNo: string;
  missionary: string;
  nobody: string;
  revoked: string;
  submitted: string;
  sysadmin: string;
  teammate: string;
  unserved: string;
  zephyr: string;
}

const ids: Ids = {
  adult: '',
  coordinator: '',
  coordinatorElsewhere: '',
  declined: '',
  director: '',
  ended: '',
  inactive: '',
  long: '',
  minorNoThenYes: '',
  minorNone: '',
  minorYes: '',
  minorYesThenNo: '',
  missionary: '',
  nobody: '',
  revoked: '',
  submitted: '',
  sysadmin: '',
  teammate: '',
  unserved: '',
  zephyr: '',
};
/** The id seeded under `key`; a key nothing was seeded under stops the test. */
function idOf(key: string): string {
  const id = ids[key];
  if (id === undefined) throw new Error(`Nothing was seeded under ${key}.`);
  return id;
}

const forms = new Map<string, string>();
/** The seasons seeded by name. */
interface Seasons {
  [key: string]: string;
  served: string;
  justIn: string;
  justOut: string;
  openEnded: string;
  unpublished: string;
}

const seasons: Seasons = {
  served: '',
  justIn: '',
  justOut: '',
  openEnded: '',
  unpublished: '',
};
let teamId = '';
let adminPerson = '';

async function admin<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, work);
}

async function one<T extends Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
): Promise<T> {
  return admin(async (client) => {
    const result = await client.query<T>(text, values);
    const [row] = result.rows;
    if (row === undefined) throw new Error('The statement gave no row');
    return row;
  });
}

async function addPerson(
  givenName: string,
  birth: string | null,
  familyName = 'Example',
): Promise<string> {
  const row = await one<{ id: string }>(
    `insert into person (given_name, family_name, birth_date, source)
     values ($1, $2, $3::date, 'staff') returning id`,
    [givenName, familyName, birth],
  );
  return row.id;
}

async function addSeason(
  slug: string,
  starts: string | null,
  ends: string | null,
  published: boolean,
): Promise<string> {
  const row = await one<{ id: string }>(
    `insert into season (slug, name, time_zone, starts_on, ends_on)
     values ($1, $2::jsonb, 'Europe/Madrid', ${starts ?? 'null'}, ${ends ?? 'null'}) returning id`,
    [slug, JSON.stringify({ en: `Example ${slug}` })],
  );
  if (published) {
    await admin((client) =>
      client.query(
        `insert into team_publication (season_id, published_by, announced_by) values ($1, $2, $2)`,
        [row.id, adminPerson],
      ),
    );
  }
  return row.id;
}

async function addApplication(season: string, person: string, status: string): Promise<string> {
  let form = forms.get(season);
  if (form === undefined) {
    form = (
      await one<{ id: string }>(
        `insert into form_definition (season_id, kind, version, status, schema, created_by, published_at, published_by)
         values ($1, 'application', 1, 'published', '{"questions":[]}'::jsonb, $2, now(), $2) returning id`,
        [season, adminPerson],
      )
    ).id;
    forms.set(season, form);
  }
  const row = await one<{ id: string }>(
    `insert into application (season_id, person_id, status, form_definition_id, submitted_at, idempotency_key)
     values ($1, $2, $3, $4, now(), gen_random_uuid()) returning id`,
    [season, person, status, form],
  );
  return row.id;
}

async function addConsent(
  application: string,
  person: string,
  given: boolean,
  ago: string,
): Promise<void> {
  await admin((client) =>
    client.query(
      `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by, created_at)
       values ($1, $2, 'guardian_chat', 'text:chat.consent@0123456789abcdef', 'en', $3, 'guardian',
               now() - $4::interval)`,
      [person, application, given, ago],
    ),
  );
}

async function addRole(
  person: string,
  role: string,
  scope: { season: string } | 'org',
  extra: { revoked?: boolean; ended?: boolean; inactive?: boolean } = {},
): Promise<void> {
  await admin((client) =>
    client.query(
      `insert into role_assignment
         (person_id, role, scope_type, season_id, starts_at, ends_at, revoked_at, revoked_by, active)
       values ($1, $2, $3, $4::uuid, now() - interval '3 days',
               case when $5 then now() - interval '1 day' end,
               case when $6 then now() - interval '1 day' end,
               case when $6 then $8::uuid end, $7)`,
      [
        person,
        role,
        scope === 'org' ? 'org' : 'season',
        scope === 'org' ? null : scope.season,
        extra.ended === true,
        extra.revoked === true,
        extra.inactive !== true,
        adminPerson,
      ],
    ),
  );
}

async function addMember(person: string, fn: string): Promise<void> {
  await admin((client) =>
    client.query(
      `insert into team_member (team_id, season_id, person_id, function) values ($1, $2, $3, $4)`,
      [teamId, seasons.served, person, fn],
    ),
  );
}

/** A person's own context: no purpose, no permission. */
function own(person: string): Context {
  return {
    actor: { person, permissions: [], regions: [], seasons: [], teams: [], purpose: undefined },
  };
}

/** A context made for `chat.reset_access`, held for the organisation. */
function resetter(person: string): Context {
  return {
    actor: {
      person,
      purpose: 'chat.reset_access',
      permissions: ['chat.reset_access'],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

const CHAT_SERVICE: Context = { system: 'chat-service' };

function underApp<T>(context: Context, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  return withContext(appPool, context, work);
}

function underWorker<T>(context: Context, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  return withContext(workerPool, context, work);
}

function sha256(text: string): Buffer {
  return createHash('sha256').update(text, 'utf8').digest();
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  appPool = createPool(database.urls.app, 4);
  appPool.on('error', () => undefined);
  workerPool = createPool(database.urls.worker, 4);
  workerPool.on('error', () => undefined);

  adminPerson = await addPerson('Admin', '1980-01-01');
  seasons.served = await addSeason('chat-served', 'current_date - 60', 'current_date + 30', true);
  seasons.justIn = await addSeason(
    'chat-just-in',
    `(current_date - interval '12 months' - interval '10 days')::date`,
    `(current_date - interval '12 months' + interval '1 day')::date`,
    true,
  );
  seasons.justOut = await addSeason(
    'chat-just-out',
    `(current_date - interval '12 months' - interval '10 days')::date`,
    `(current_date - interval '12 months' - interval '1 day')::date`,
    true,
  );
  seasons.openEnded = await addSeason('chat-open-ended', null, null, true);
  seasons.unpublished = await addSeason(
    'chat-unpublished',
    'current_date - 60',
    'current_date + 30',
    false,
  );

  const location = await one<{ id: string }>(
    `insert into location (name) values ('Example Hall') returning id`,
  );
  const team = await one<{ id: string }>(
    `insert into team (season_id, location_id, name) values ($1, $2, 'Example team') returning id`,
    [seasons.served, location.id],
  );
  teamId = team.id;

  const young = `(current_date - interval '10 years')::text`;
  const birthOf = async (name: string, minor: boolean): Promise<string> => {
    const birth = minor ? (await one<{ d: string }>(`select ${young} as d`)).d : '1990-01-01';
    return addPerson(name, birth);
  };

  ids.adult = await birthOf('Adult', false);
  ids.minorNone = await birthOf('MinorNone', true);
  ids.minorYes = await birthOf('MinorYes', true);
  ids.minorYesThenNo = await birthOf('MinorYesThenNo', true);
  ids.minorNoThenYes = await birthOf('MinorNoThenYes', true);
  ids.submitted = await birthOf('Submitted', false);
  ids.declined = await birthOf('Declined', false);
  ids.teammate = await birthOf('Teammate', false);
  ids.director = await birthOf('Director', false);
  ids.coordinator = await birthOf('Coordinator', false);
  ids.coordinatorElsewhere = await birthOf('CoordinatorElsewhere', false);
  ids.sysadmin = await birthOf('Sysadmin', false);
  ids.revoked = await birthOf('Revoked', false);
  ids.ended = await birthOf('Ended', false);
  ids.inactive = await birthOf('Inactive', false);
  ids.missionary = await birthOf('Missionary', false);
  ids.nobody = await birthOf('Nobody', false);
  ids.unserved = await birthOf('Unserved', false);
  ids.zephyr = await addPerson('Zephyr', '1991-02-03');
  ids.long = await addPerson('Q'.repeat(100), '1991-02-03', 'R'.repeat(100));

  for (const key of [
    'adult',
    'minorNone',
    'minorYes',
    'minorYesThenNo',
    'minorNoThenYes',
    'zephyr',
    'long',
  ]) {
    const application = await addApplication(seasons.served, idOf(key), 'accepted');
    ids[`application:${key}`] = application;
  }
  const teammateApplication = await addApplication(seasons.served, ids.teammate, 'accepted');
  await addApplication(seasons.served, ids.submitted, 'submitted');
  await addApplication(seasons.served, ids.declined, 'declined');
  await addApplication(seasons.unpublished, ids.unserved, 'accepted');

  await addConsent(idOf('application:minorYes'), ids.minorYes, true, '1 hour');
  await addConsent(idOf('application:minorYesThenNo'), ids.minorYesThenNo, true, '2 hours');
  await addConsent(idOf('application:minorYesThenNo'), ids.minorYesThenNo, false, '1 hour');
  await addConsent(idOf('application:minorNoThenYes'), ids.minorNoThenYes, false, '2 hours');
  await addConsent(idOf('application:minorNoThenYes'), ids.minorNoThenYes, true, '1 hour');

  await addMember(ids.adult, 'leader');
  for (const key of ['minorNone', 'minorYes', 'minorYesThenNo', 'minorNoThenYes', 'teammate']) {
    await addMember(idOf(key), 'helper');
  }

  // A person placed in a team whose application is no longer accepted: the trigger that removes such a
  // member is switched off for this one write, so that the team clause of the rule stands alone.
  await admin(async (client) => {
    await client.query(`alter table application disable trigger application_team_leave`);
    await client.query(
      `update application set status = 'withdrawn', withdrawn_at = now(), version = version + 1 where id = $1`,
      [teammateApplication],
    );
    await client.query(`alter table application enable always trigger application_team_leave`);
  });
  await addRole(ids.director, 'director', 'org');
  await addRole(ids.coordinator, 'coordinator', { season: seasons.served });
  await addRole(ids.coordinatorElsewhere, 'coordinator', {
    season: seasons.unpublished,
  });
  await addRole(ids.sysadmin, 'system_admin', 'org');
  await addRole(ids.revoked, 'director', 'org', { revoked: true });
  await addRole(ids.ended, 'coordinator', { season: seasons.served }, { ended: true });
  await addRole(ids.inactive, 'director', 'org', { inactive: true });
  await addRole(ids.missionary, 'missionary', { season: seasons.served });
}, LONG_TIMEOUT);

afterAll(async () => {
  await appPool.end();
  await workerPool.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('a ticket', () => {
  async function issued(person: string, createdAgo?: string): Promise<string> {
    const ticket = await underApp(own(person), (client) => issueTicket(client, person));
    if (createdAgo !== undefined) {
      // The table's check ties the end to the start by 60 seconds, so both move together.
      await admin((client) =>
        client.query(
          `update chat_ticket set created_at = now() - $2::interval,
                                  expires_at = now() - $2::interval + interval '60 seconds'
            where digest = $1`,
          [sha256(ticket), createdAgo],
        ),
      );
    }
    return ticket;
  }

  const redeem = (ticket: string) =>
    underApp(CHAT_SERVICE, (client) => redeemTicket(client, ticket));

  test('redeems once, with the person it was issued to', async () => {
    const person = ids.adult;
    const ticket = await issued(person);
    expect(await redeem(ticket)).toEqual({ kind: 'redeemed', person });
    expect(await redeem(ticket)).toEqual({ kind: 'unknown' });
  });

  test('redeems within its 60 seconds and not after', async () => {
    const person = ids.adult;
    expect(await redeem(await issued(person, '50 seconds'))).toEqual({ kind: 'redeemed', person });
    expect(await redeem(await issued(person, '70 seconds'))).toEqual({ kind: 'unknown' });
  });

  test('gives unknown, used and expired tickets the same answer', async () => {
    const person = ids.adult;
    const used = await issued(person);
    await redeem(used);
    const expired = await issued(person, '5 minutes');
    const unknown = randomUUID().replaceAll('-', '').padEnd(43, 'a').slice(0, 43);
    const answers = [await redeem(used), await redeem(expired), await redeem(unknown)];
    expect(answers).toEqual([{ kind: 'unknown' }, { kind: 'unknown' }, { kind: 'unknown' }]);
    expect(await redeem('short')).toEqual({ kind: 'unknown' });
  });

  test('is marked used by the policy alone once, and not when used or past its end', async () => {
    const person = ids.adult;
    const fresh = await issued(person);
    const used = await issued(person);
    await redeem(used);
    const expired = await issued(person, '5 minutes');
    const mark = (ticket: string) =>
      underApp(CHAT_SERVICE, async (client) => {
        const result = await client.query(
          `update chat_ticket set used_at = now() where digest = $1`,
          [sha256(ticket)],
        );
        return result.rowCount;
      });
    expect(await mark(used)).toBe(0);
    expect(await mark(expired)).toBe(0);
    expect(await mark(fresh)).toBe(1);
  });

  test('is kept as its SHA-256 alone', async () => {
    const person = ids.adult;
    const ticket = await issued(person);
    const row = await one<{ digest: Buffer; whole: string }>(
      `select digest, t::text as whole from chat_ticket t where digest = $1`,
      [sha256(ticket)],
    );
    expect(row.digest).toEqual(sha256(ticket));
    expect(row.whole).not.toContain(ticket);
  });
});

describe('under 18', () => {
  const minor = async (birth: string | null, mark: boolean | null): Promise<boolean> => {
    const row = await one<{ minor: boolean }>(`select chat_minor($1::date, $2::boolean) as minor`, [
      birth,
      mark,
    ]);
    return row.minor;
  };
  const day = async (expression: string): Promise<string> =>
    (await one<{ d: string }>(`select (${expression})::date::text as d`)).d;

  test('is the birth date today: 18 turns today means an adult, a day before means a minor', async () => {
    expect(await minor(await day(`current_date - interval '18 years'`), null)).toBe(false);
    expect(
      await minor(await day(`current_date - interval '18 years' + interval '1 day'`), null),
    ).toBe(true);
  });

  test('is the birth date over the application’s mark when both are there', async () => {
    expect(await minor('1990-01-01', true)).toBe(false);
    expect(await minor(await day(`current_date - interval '5 years'`), false)).toBe(true);
  });

  test('is the application’s mark when there is no birth date, and an adult without either', async () => {
    expect(await minor(null, true)).toBe(true);
    expect(await minor(null, false)).toBe(false);
    expect(await minor(null, null)).toBe(false);
  });
});

describe('a season’s roster rows', () => {
  async function rows(): Promise<Awaited<ReturnType<typeof rosterRows>>> {
    return underWorker(CHAT_SERVICE, (client) => rosterRows(client, seasons.served));
  }

  test('hold its accepted applicants, its team members and its active staff, and nobody else', async () => {
    const people = new Set((await rows()).map((row) => row.person));
    const expected = [
      'adult',
      'minorNone',
      'minorYes',
      'minorYesThenNo',
      'minorNoThenYes',
      'teammate',
      'director',
      'coordinator',
      'sysadmin',
      'zephyr',
      'long',
    ];
    expect([...people].sort()).toEqual(expected.map((key) => idOf(key)).sort());
    for (const key of [
      'submitted',
      'declined',
      'coordinatorElsewhere',
      'revoked',
      'ended',
      'inactive',
      'missionary',
      'nobody',
      'unserved',
    ]) {
      expect(people.has(idOf(key))).toBe(false);
    }
  });

  test('name the staff role that puts a person in, and none for the others', async () => {
    const byPerson = new Map((await rows()).map((row) => [row.person, row.staff]));
    expect(byPerson.get(ids.director)).toBe('director');
    expect(byPerson.get(ids.coordinator)).toBe('coordinator');
    expect(byPerson.get(ids.sysadmin)).toBe('system_admin');
    expect(byPerson.get(ids.adult)).toBeNull();
  });

  test('give a minor whose last guardian_chat answer is not yes the gate, and a roster with no conversation for them', async () => {
    const found = await rows();
    const consent = new Map(found.map((row) => [row.person, row.guardianChat]));
    expect(consent.get(ids.minorNone)).toBe(false);
    expect(consent.get(ids.minorYes)).toBe(true);
    expect(consent.get(ids.minorYesThenNo)).toBe(false);
    expect(consent.get(ids.minorNoThenYes)).toBe(true);
    expect(found.find((row) => row.person === ids.minorNone)?.minor).toBe(true);
    expect(found.find((row) => row.person === ids.adult)?.minor).toBe(false);

    const roster = buildRoster(
      { season: seasons.served, slug: 'chat-served', name: { en: 'x' }, writableUntil: null },
      found,
    );
    const gate = (key: string): string | undefined =>
      roster.people.find((person) => person.person === idOf(key))?.gate;
    expect(gate('minorNone')).toBe('guardian_consent');
    expect(gate('minorYesThenNo')).toBe('guardian_consent');
    expect(gate('minorYes')).toBe('open');
    expect(gate('minorNoThenYes')).toBe('open');
    expect(gate('adult')).toBe('open');
    const members = roster.conversations.flatMap((conversation) =>
      conversation.members.map((member) => member.person),
    );
    expect(members).not.toContain(ids.minorNone);
    expect(members).not.toContain(ids.minorYesThenNo);
    expect(members).toContain(ids.minorYes);
    expect(members).toContain(ids.minorNoThenYes);
  });

  test('are given to the chat service alone', async () => {
    await expect(
      underWorker(own(ids.director), (client) => rosterRows(client, seasons.served)),
    ).resolves.toEqual([]);
  });
});

describe('the seasons the chat serves', () => {
  test('are those published and within 12 months of their end, with writableUntil twelve months after it', async () => {
    const served = await underWorker(CHAT_SERVICE, (client) => chatSeasons(client));
    const slugs = served.map((season) => season.slug).sort();
    expect(slugs).toEqual(['chat-just-in', 'chat-open-ended', 'chat-served']);
    const expected = await one<{ served: string; just_in: string }>(
      `select (ends_on + interval '12 months')::date::text as served,
              (select (ends_on + interval '12 months')::date::text from season where slug = 'chat-just-in') as just_in
         from season where slug = 'chat-served'`,
    );
    const byslug = new Map(served.map((season) => [season.slug, season.writableUntil]));
    expect(byslug.get('chat-served')).toBe(expected.served);
    expect(byslug.get('chat-just-in')).toBe(expected.just_in);
    expect(byslug.get('chat-open-ended')).toBeNull();
  });

  test('are not listed to a context that is neither the service nor made for chat.reset_access', async () => {
    await expect(underApp(own(ids.adult), (client) => chatSeasons(client))).resolves.toEqual([]);
    const listed = await underApp(resetter(ids.director), (client) => chatSeasons(client));
    expect(listed).toHaveLength(3);
  });
});

describe('the record of a roster sent', () => {
  const counts = { people: 4, conversations: 2, closed: 1, gated: 1, supervised: 2 };

  test('keeps the digest and sent_at it had before a failed try, and records the failure', async () => {
    const season = seasons.openEnded;
    const digest = 'a'.repeat(64);
    await underWorker(CHAT_SERVICE, (client) =>
      recordSync(client, season, counts, { kind: 'sent', digest }),
    );
    const before = await one<{ digest: string; sent_at: Date; tried_at: Date }>(
      `select digest, sent_at, tried_at from chat_roster_sync where season_id = $1`,
      [season],
    );
    expect(before.digest).toBe(digest);

    await underWorker(CHAT_SERVICE, (client) =>
      recordSync(
        client,
        season,
        { ...counts, people: 9 },
        { kind: 'failed', failure: 'unreachable' },
      ),
    );
    const after = await one<{
      digest: string;
      sent_at: Date;
      tried_at: Date;
      failure: string;
      people: number;
    }>(
      `select digest, sent_at, tried_at, failure, people from chat_roster_sync where season_id = $1`,
      [season],
    );
    expect(after.digest).toBe(digest);
    expect(after.sent_at).toEqual(before.sent_at);
    expect(after.failure).toBe('unreachable');
    expect(after.people).toBe(9);
    expect(after.tried_at.getTime()).toBeGreaterThanOrEqual(before.tried_at.getTime());

    // Control: a try the service took replaces the digest and clears the failure.
    const next = 'b'.repeat(64);
    await underWorker(CHAT_SERVICE, (client) =>
      recordSync(client, season, counts, { kind: 'sent', digest: next }),
    );
    const taken = await one<{ digest: string; failure: string | null }>(
      `select digest, failure from chat_roster_sync where season_id = $1`,
      [season],
    );
    expect(taken).toEqual({ digest: next, failure: null });
  });

  test('keeps nothing as sent for a season whose first try failed', async () => {
    const season = seasons.justIn;
    await underWorker(CHAT_SERVICE, (client) =>
      recordSync(client, season, counts, { kind: 'failed', failure: 'refused' }),
    );
    const row = await one<{ digest: string | null; sent_at: Date | null; failure: string }>(
      `select digest, sent_at, failure from chat_roster_sync where season_id = $1`,
      [season],
    );
    expect(row).toEqual({ digest: null, sent_at: null, failure: 'refused' });
  });
});

describe('the unread totals kept', () => {
  const unread = (person: string): Promise<number | undefined> =>
    admin(async (client) => {
      const result = await client.query<{ unread: number }>(
        `select unread from chat_unread where person_id = $1`,
        [person],
      );
      return result.rows[0]?.unread;
    });

  test('replaceUnread deletes the people the answer does not name', async () => {
    const a = ids.adult;
    const b = ids.teammate;
    const c = ids.director;
    await underWorker(CHAT_SERVICE, (client) =>
      replaceUnread(client, [
        { person: a, unread: 3 },
        { person: b, unread: 4 },
        { person: c, unread: 5 },
      ]),
    );
    expect([await unread(a), await unread(b), await unread(c)]).toEqual([3, 4, 5]);
    await underWorker(CHAT_SERVICE, (client) =>
      replaceUnread(client, [
        { person: a, unread: 7 },
        { person: c, unread: 5 },
      ]),
    );
    expect([await unread(a), await unread(b), await unread(c)]).toEqual([7, undefined, 5]);
    await underWorker(CHAT_SERVICE, (client) => replaceUnread(client, []));
    expect([await unread(a), await unread(c)]).toEqual([undefined, undefined]);
  });

  test('the job keeps only people of this round’s rosters', async () => {
    const inRoster = ids.adult;
    const outside = ids.nobody;
    const stale = ids.director;
    await underWorker(CHAT_SERVICE, (client) =>
      replaceUnread(client, [{ person: stale, unread: 9 }]),
    );
    const fetchStub: typeof fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/unread')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              totals: [
                { person: inRoster, unread: 2 },
                { person: outside, unread: 8 },
              ],
            }),
          ),
        );
      }
      expect(init?.method).toBeDefined();
      return Promise.resolve(new Response('', { status: 200 }));
    };
    const handler = chatProvisioningHandler(
      { origin: 'https://chat.example.org', secret: SERVICE_SECRET },
      { fetch: fetchStub },
    );
    const client = await workerPool.connect();
    try {
      const log = { info: (): void => undefined };
      await handler.handle(
        { id: randomUUID(), payload: {}, attempt: 1 },
        { client, context: CHAT_SERVICE, log: log as unknown as never },
      );
    } finally {
      client.release();
    }
    expect(await unread(inRoster)).toBe(2);
    expect(await unread(outside)).toBeUndefined();
    expect(await unread(stale)).toBeUndefined();
  });
});

describe('a request to reset chat access', () => {
  const ask = (person: string, as = ids.director): Promise<string> =>
    underApp(resetter(as), (client) => requestReset(client, person));

  test('is refused for an id out of form', async () => {
    await expect(ask('not-an-id')).rejects.toMatchObject({ code: 'invalid' });
    await expect(ask('')).rejects.toBeInstanceOf(ChatError);
  });

  test('is refused for a person outside every served roster, and for no person at all', async () => {
    await expect(ask(ids.unserved)).rejects.toMatchObject({ code: 'outside_chat' });
    await expect(ask(ids.nobody)).rejects.toMatchObject({ code: 'outside_chat' });
    await expect(ask(ids.submitted)).rejects.toMatchObject({ code: 'outside_chat' });
    await expect(ask(randomUUID())).rejects.toMatchObject({ code: 'outside_chat' });
  });

  test('writes an audit event chat.reset_request for a person of a roster, and is refused a second time while waiting', async () => {
    const person = ids.minorYes;
    const id = await ask(person);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const audit = await one<{ count: string }>(
      `select count(*)::text as count from audit_event where action = 'chat.reset_request' and entity_id = $1`,
      [person],
    );
    expect(audit.count).toBe('1');
    await expect(ask(person)).rejects.toMatchObject({ code: 'waiting' });
    // The refusal wrote no second event.
    const again = await one<{ count: string }>(
      `select count(*)::text as count from audit_event where action = 'chat.reset_request' and entity_id = $1`,
      [person],
    );
    expect(again.count).toBe('1');
  });

  test('is accepted again once the earlier one was sent', async () => {
    const person = ids.teammate;
    const id = await ask(person);
    await admin((client) =>
      client.query(
        `update chat_reset_request set sent_at = now(), effective_at = now() + interval '1 day' where id = $1`,
        [id],
      ),
    );
    await expect(ask(person)).resolves.toMatch(/^[0-9a-f-]{36}$/);
  });

  test('stops blocking a new one after 10 failed tries, and is then given up', async () => {
    const person = ids.adult;
    const id = await ask(person);
    for (let attempt = 0; attempt < 12; attempt += 1) {
      await underWorker(CHAT_SERVICE, (client) =>
        recordReset(client, id, { kind: 'failed', failure: 'unreachable' }),
      );
      if (attempt === 8) {
        // Nine failed tries still wait and still block.
        await expect(ask(person)).rejects.toMatchObject({ code: 'waiting' });
        const waiting = await underWorker(CHAT_SERVICE, (client) => waitingResets(client));
        expect(waiting.map((each) => each.id)).toContain(id);
      }
    }
    const row = await one<{ tries: number }>(`select tries from chat_reset_request where id = $1`, [
      id,
    ]);
    expect(row.tries).toBe(10);
    const waiting = await underWorker(CHAT_SERVICE, (client) => waitingResets(client));
    expect(waiting.map((each) => each.id)).not.toContain(id);
    const listed = await underApp(resetter(ids.director), (client) => listResets(client));
    expect(listed.find((each) => each.id === id)?.state).toBe('given_up');
    await expect(ask(person)).resolves.toMatch(/^[0-9a-f-]{36}$/);
  });

  test('is refused by the policy for a person outside the rosters, and for a context without chat.reset_access', async () => {
    const insert = (context: Context, person: string) =>
      underApp(context, (client) =>
        client.query(`insert into chat_reset_request (person_id) values ($1)`, [person]),
      );
    await expect(insert(resetter(ids.director), ids.nobody)).rejects.toMatchObject({
      code: '42501',
    });
    await expect(insert(own(ids.director), ids.zephyr)).rejects.toMatchObject({
      code: '42501',
    });
    // Control: the same insert by someone with the permission, for a person of a roster, is taken.
    await expect(insert(resetter(ids.director), ids.zephyr)).resolves.toBeDefined();
  });
});

describe('the reads of whoever holds no chat.reset_access', () => {
  test('give nothing, and the same reads give rows to a context that holds it', async () => {
    await admin((client) =>
      client.query(
        `insert into chat_reset_request (person_id, requested_by, sent_at, effective_at)
         values ($1, $2, now(), now() + interval '1 day')`,
        [ids.coordinator, ids.director],
      ),
    );
    const read = (context: Context) =>
      underApp(context, async (client) => {
        const states = await client.query(`select * from chat_roster_states()`);
        const people = await client.query(`select * from chat_people('example')`);
        const resets = await client.query(`select * from chat_resets()`);
        return [states.rowCount, people.rowCount, resets.rowCount];
      });
    expect(await read(own(ids.director))).toEqual([0, 0, 0]);
    const held = await read(resetter(ids.director));
    for (const count of held) expect(count).toBeGreaterThan(0);
  });
});

describe('the search of people', () => {
  const events = async (): Promise<number> =>
    Number(
      (
        await one<{ count: string }>(
          `select count(*)::text as count from data_access_event where subject = 'chat.people'`,
        )
      ).count,
    );
  const search = (query: string) =>
    underApp(resetter(ids.director), (client) => searchPeople(client, query));

  test('reads nothing for fewer than 2 or more than 100 characters, and records no read for them', async () => {
    const before = await events();
    expect(await search('z')).toEqual([]);
    expect(await search('  z ')).toEqual([]);
    expect(await search('Q'.repeat(100) + ' R')).toEqual([]);
    expect(await search('z'.repeat(101))).toEqual([]);
    expect(await events()).toBe(before);
  });

  test('finds people from 2 to 100 characters, and records one read for each search', async () => {
    const before = await events();
    const found = await search('ze');
    expect(found.map((person) => person.person)).toEqual([ids.zephyr]);
    expect(await events()).toBe(before + 1);
    const long = await search('Q'.repeat(100));
    expect(long.map((person) => person.person)).toEqual([ids.long]);
    expect(await events()).toBe(before + 2);
  });

  test('is limited in the database too: the function gives no row below 2 or above 100 characters', async () => {
    const raw = (query: string) =>
      underApp(resetter(ids.director), async (client) => {
        const result = await client.query(`select person from chat_people($1)`, [query]);
        return result.rowCount;
      });
    expect(await raw('Z')).toBe(0);
    expect(await raw('ZE')).toBe(1);
    expect(await raw('Q'.repeat(100))).toBe(1);
    expect(await raw('Q'.repeat(100) + ' R')).toBe(0);
  });

  test('reads nothing without chat.reset_access', async () => {
    const found = await underApp(own(ids.director), (client) => searchPeople(client, 'zephyr'));
    expect(found).toEqual([]);
    const states = await underApp(own(ids.director), (client) => rosterStates(client));
    expect(states).toEqual([]);
  });
});
