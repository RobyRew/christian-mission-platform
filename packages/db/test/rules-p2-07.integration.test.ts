/**
 * Rules of P2-07 that the database holds (docs/hardening.md, "P2-07 — events, calendar views, feeds"; the
 * migrations 0038_events.sql, 0072 and 0094_calendar_links.sql): the reach of a context made for
 * `events.manage`, `event_visible_to`, the waiting assignment, `own_events`, the feed functions, the feed
 * tokens, a season's days for a person and for the public, "Tell them now", the audience check and the view
 * `event_public`. Rows are written as the superuser; each question is asked as `app_rw` in a context made by
 * hand. Names are invented.
 */
import { createHash, randomBytes } from 'node:crypto';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { type Context, withContext } from '../src/context.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;

let database: MigratedDatabase;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

async function adminRows<T extends object>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query<T>(text, values)).rows,
  );
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  const [row] = await adminRows<{ value: T }>(text, values);
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row.value;
}

/** What a refused statement says: its code and the constraint it names; null when it was not refused. */
async function refusalOf(
  work: Promise<unknown>,
): Promise<{ code: string | undefined; constraint: string | undefined } | null> {
  try {
    await work;
    return null;
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

/** `work` as `app_rw` in `context`. */
function asApp<T>(context: Context, work: (client: pg.ClientBase) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, (client) => withContext(client, context, work));
}

/** A context made for `events.manage`, held for the organisation or for places. */
function manager(
  person: string,
  held: { org?: boolean; seasons?: string[]; regions?: string[]; purpose?: string },
): Context {
  return {
    actor: {
      person,
      purpose: held.purpose ?? 'events.manage',
      permissions: held.org === true ? ['events.manage'] : [],
      regions: held.regions ?? [],
      seasons: held.seasons ?? [],
      teams: [],
    },
  };
}

/** The context of a person in their own right, made for no permission. */
function own(person: string): Context {
  return { actor: { person, permissions: [], regions: [], seasons: [], teams: [] } };
}

const FEED: Context = { system: 'calendar-feed' };

let counter = 0;
function slug(prefix: string): string {
  counter += 1;
  return `${prefix}-${String(counter)}-${randomBytes(3).toString('hex')}`;
}

async function addSeason(state: string): Promise<string> {
  return adminValue<string>(
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on)
     values ($1, '{"en":"Example Season"}', 'mission', 'Europe/Bucharest', $2, current_date - 10,
             current_date + 10, current_date + 60, current_date + 70)
     returning id::text as value`,
    [slug('p207'), state],
  );
}

async function addRegion(): Promise<string> {
  return adminValue<string>(
    `insert into region (key, name) values ($1, '{"en":"Example Region"}') returning id::text as value`,
    [slug('r').slice(0, 29)],
  );
}

async function addPerson(name: string, region: string | null = null): Promise<string> {
  return adminValue<string>(
    `insert into person (given_name, family_name, source, region_id) values ($1, 'Example', 'staff', $2)
     returning id::text as value`,
    [name, region],
  );
}

async function assign(
  person: string,
  role: string,
  scope: { season?: string; region?: string; org?: boolean },
  active = true,
): Promise<void> {
  await adminRows(
    `insert into role_assignment (person_id, role, scope_type, season_id, region_id, starts_at, active)
     values ($1, $2, $3, $4, $5, now() - interval '1 day', $6)`,
    [
      person,
      role,
      scope.season !== undefined ? 'season' : scope.region !== undefined ? 'region' : 'org',
      scope.season ?? null,
      scope.region ?? null,
      active,
    ],
  );
}

interface NewEvent {
  visibility: 'public' | 'season' | 'region' | 'team' | 'role';
  season?: string | null;
  region?: string | null;
  team?: string | null;
  role?: string | null;
  /** Days from now of the start; the event lasts one hour. */
  days?: number;
}

async function addEvent(fields: NewEvent): Promise<string> {
  return adminValue<string>(
    `insert into event (season_id, kind, visibility, region_id, team_id, role, title, starts_at, ends_at,
                        time_zone)
     values ($1, 'meeting', $2, $3, $4, $5, '{"en":"Example event"}',
             now() + make_interval(days => $6::int), now() + make_interval(days => $6::int, hours => 1),
             'Europe/Bucharest')
     returning id::text as value`,
    [
      fields.season ?? null,
      fields.visibility,
      fields.region ?? null,
      fields.team ?? null,
      fields.role ?? null,
      fields.days ?? 5,
    ],
  );
}

async function addTeam(season: string, published: boolean): Promise<string> {
  const location = await adminValue<string>(
    `insert into location (name) values ($1) returning id::text as value`,
    [slug('Example place')],
  );
  const team = await adminValue<string>(
    `insert into team (season_id, location_id, name) values ($1, $2, $3) returning id::text as value`,
    [season, location, slug('Example team')],
  );
  if (published) {
    await adminRows(`insert into team_opening (season_id, participants) values ($1, 'placed')`, [
      season,
    ]);
  }
  return team;
}

/** Places a person in a team as the superuser, with the guards of the placement switched off for the insert. */
async function addMember(team: string, season: string, person: string): Promise<void> {
  await withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    for (const name of ['team_member_guard', 'team_member_marks', 'team_member_roles']) {
      await client.query(`alter table team_member disable trigger ${name}`);
    }
    await client.query(
      `insert into team_member (team_id, season_id, person_id) values ($1, $2, $3)`,
      [team, season, person],
    );
    await client.query('commit');
  });
}

/** Whether `who` may see the event, as `event_visible_to` answers. */
async function visibleTo(event: string, who: string | null): Promise<boolean> {
  return adminValue<boolean>(
    `select event_visible_to(e, $2::uuid) as value from event e where e.id = $1`,
    [event, who],
  );
}

describe('the reach of a context made for events.manage (event_in_reach, policy event_manage)', () => {
  let seasonOne: string;
  let seasonTwo: string;
  let regionOne: string;
  let regionTwo: string;
  let staff: string;
  const ids: Record<string, string> = {};
  let all: string[];

  beforeAll(async () => {
    seasonOne = await addSeason('preparation');
    seasonTwo = await addSeason('preparation');
    regionOne = await addRegion();
    regionTwo = await addRegion();
    staff = await addPerson('Staff');
    ids['open'] = await addEvent({ visibility: 'public' });
    ids['seasonOne'] = await addEvent({ visibility: 'season', season: seasonOne });
    ids['seasonTwo'] = await addEvent({ visibility: 'season', season: seasonTwo });
    ids['regionalOne'] = await addEvent({ visibility: 'region', region: regionOne });
    ids['regionalTwo'] = await addEvent({ visibility: 'region', region: regionTwo });
    ids['publicOneInTwo'] = await addEvent({
      visibility: 'public',
      region: regionOne,
      season: seasonTwo,
    });
    ids['seasonOneOfRegionOne'] = await addEvent({
      visibility: 'season',
      season: seasonOne,
      region: regionOne,
    });
    all = Object.values(ids).sort();
  }, LONG_TIMEOUT);

  async function reach(context: Context): Promise<string[]> {
    const rows = await asApp(context, async (client) => {
      const { rows } = await client.query<{ id: string }>(`select id::text as id from event`);
      return rows;
    });
    return rows
      .map((row) => row.id)
      .filter((id) => all.includes(id))
      .sort();
  }

  const named = (...keys: string[]): string[] => keys.map((key) => ids[key] ?? '').sort();

  test('the organisation reaches every event, a season its own, a region only its public and regional events', async () => {
    expect(await reach(manager(staff, { org: true }))).toEqual(all);
    expect(await reach(manager(staff, { seasons: [seasonOne] }))).toEqual(
      named('seasonOne', 'seasonOneOfRegionOne'),
    );
    expect(await reach(manager(staff, { regions: [regionOne] }))).toEqual(
      named('regionalOne', 'publicOneInTwo'),
    );
  });

  test('a context made for another purpose reads no event, whatever it holds', async () => {
    expect(await reach(manager(staff, { org: true, purpose: 'seasons.manage' }))).toEqual([]);
    expect(await reach(own(staff))).toEqual([]);
  });

  test('writing follows the reach: a season writes its own, not another’s, and a region writes no season event', async () => {
    const insert = (context: Context, season: string, visibility: string) =>
      asApp(context, (client) =>
        client.query(
          `insert into event (season_id, kind, visibility, title, starts_at, ends_at, time_zone)
           values ($1, 'other', $2, '{"en":"Example write"}', now(), now() + interval '1 hour', 'UTC')`,
          [season, visibility],
        ),
      );
    expect(
      await refusalOf(insert(manager(staff, { seasons: [seasonOne] }), seasonOne, 'season')),
    ).toBeNull();
    expect(await refusalOf(insert(manager(staff, { org: true }), seasonTwo, 'season'))).toBeNull();
    expect(
      (await refusalOf(insert(manager(staff, { seasons: [seasonOne] }), seasonTwo, 'season')))
        ?.code,
    ).toBe('42501');
    expect(
      (await refusalOf(insert(manager(staff, { regions: [regionOne] }), seasonOne, 'season')))
        ?.code,
    ).toBe('42501');
    const changed = await asApp(manager(staff, { seasons: [seasonOne] }), (client) =>
      client.query(`update event set place = 'Example hall' where id = $1`, [ids['seasonTwo']]),
    );
    expect(changed.rowCount).toBe(0);
  });
});

describe('event_visible_to', () => {
  let seasonOne: string;
  let seasonTwo: string;
  let draft: string;
  let regionOne: string;
  let regionTwo: string;
  let reader: string;
  let outsider: string;
  let otherSeasonReader: string;
  let regionalReader: string;
  let coordinator: string;
  let teamMember: string;
  let team: string;
  let unpublished: string;
  let unpublishedTeamMember: string;

  beforeAll(async () => {
    seasonOne = await addSeason('preparation');
    seasonTwo = await addSeason('preparation');
    draft = await addSeason('draft');
    regionOne = await addRegion();
    regionTwo = await addRegion();
    reader = await addPerson('Reader', regionOne);
    await assign(reader, 'missionary', { season: seasonOne });
    outsider = await addPerson('Outsider', regionOne);
    otherSeasonReader = await addPerson('Other', regionOne);
    await assign(otherSeasonReader, 'missionary', { season: seasonTwo });
    regionalReader = await addPerson('Regional');
    await assign(regionalReader, 'regional_coordinator', { region: regionTwo });
    coordinator = await addPerson('Coordinator');
    await assign(coordinator, 'coordinator', { season: seasonOne });
    team = await addTeam(seasonOne, true);
    teamMember = await addPerson('Member');
    await assign(teamMember, 'missionary', { season: seasonOne });
    await addMember(team, seasonOne, teamMember);
    unpublished = await addTeam(seasonTwo, false);
    unpublishedTeamMember = await addPerson('Waiting member');
    await assign(unpublishedTeamMember, 'missionary', { season: seasonTwo });
    await addMember(unpublished, seasonTwo, unpublishedTeamMember);
  }, LONG_TIMEOUT);

  test('a public event is visible to all unless its season is a draft', async () => {
    const open = await addEvent({ visibility: 'public' });
    const inSeason = await addEvent({ visibility: 'public', season: seasonOne });
    const inDraft = await addEvent({ visibility: 'public', season: draft });
    expect(await visibleTo(open, null)).toBe(true);
    expect(await visibleTo(inSeason, null)).toBe(true);
    expect(await visibleTo(inSeason, outsider)).toBe(true);
    expect(await visibleTo(inDraft, null)).toBe(false);
    expect(await visibleTo(inDraft, reader)).toBe(false);
  });

  test('a season event needs portal.read reaching its season', async () => {
    const event = await addEvent({ visibility: 'season', season: seasonOne });
    expect(await visibleTo(event, reader)).toBe(true);
    expect(await visibleTo(event, coordinator)).toBe(true);
    expect(await visibleTo(event, regionalReader)).toBe(true);
    expect(await visibleTo(event, null)).toBe(false);
    expect(await visibleTo(event, outsider)).toBe(false);
    expect(await visibleTo(event, otherSeasonReader)).toBe(false);
  });

  test('a region event is for the people of the region and the holders of a region-scoped assignment', async () => {
    const one = await addEvent({ visibility: 'region', region: regionOne, season: seasonOne });
    const two = await addEvent({ visibility: 'region', region: regionTwo, season: seasonOne });
    // `reader` is of region one and reads the portal of the season.
    expect(await visibleTo(one, reader)).toBe(true);
    expect(await visibleTo(two, reader)).toBe(false);
    // `regionalReader` has no region of their own, and an assignment for region two.
    expect(await visibleTo(two, regionalReader)).toBe(true);
    expect(await visibleTo(one, regionalReader)).toBe(false);
    // Of the region but no reader of the season's portal.
    expect(await visibleTo(one, outsider)).toBe(false);
  });

  test('a team event is for the members of a team whose placements are published', async () => {
    const published = await addEvent({ visibility: 'team', season: seasonOne, team });
    const waiting = await addEvent({ visibility: 'team', season: seasonTwo, team: unpublished });
    expect(await visibleTo(published, teamMember)).toBe(true);
    expect(await visibleTo(published, reader)).toBe(false);
    expect(await visibleTo(waiting, unpublishedTeamMember)).toBe(false);
  });

  test('a role event is for the live holders of the role in the season', async () => {
    const event = await addEvent({ visibility: 'role', season: seasonOne, role: 'missionary' });
    expect(await visibleTo(event, reader)).toBe(true);
    expect(await visibleTo(event, teamMember)).toBe(true);
    // A reader of the season's portal who holds another role, and a holder of the role in another season.
    expect(await visibleTo(event, coordinator)).toBe(false);
    expect(await visibleTo(event, otherSeasonReader)).toBe(false);
  });
});

describe('a waiting staff role (event_assignment_live)', () => {
  test('grants no role event in the portal or the feed, and the same role live does', async () => {
    const season = await addSeason('preparation');
    const waiting = await addPerson('Waiting');
    const live = await addPerson('Live');
    await assign(waiting, 'coordinator', { season }, false);
    await assign(live, 'coordinator', { season }, true);
    const event = await addEvent({ visibility: 'role', season, role: 'coordinator' });
    const seasonEvent = await addEvent({ visibility: 'season', season });

    expect(await visibleTo(event, live)).toBe(true);
    expect(await visibleTo(event, waiting)).toBe(false);
    expect(await visibleTo(seasonEvent, live)).toBe(true);
    expect(await visibleTo(seasonEvent, waiting)).toBe(false);

    const ownList = (person: string) =>
      asApp(own(person), async (client) => {
        const { rows } = await client.query<{ id: string }>(
          `select id::text as id from own_events(now() - interval '1 day', now() + interval '30 days')`,
        );
        return rows.map((row) => row.id);
      });
    expect(await ownList(live)).toEqual(expect.arrayContaining([event, seasonEvent]));
    const waitingSees = await ownList(waiting);
    expect(waitingSees).not.toContain(event);
    expect(waitingSees).not.toContain(seasonEvent);

    const feedOf = async (person: string): Promise<string[]> => {
      const token = randomBytes(32);
      await adminRows(
        `insert into calendar_feed_token (person_id, token_hash) values ($1, sha256($2))`,
        [person, token],
      );
      return asApp(FEED, async (client) => {
        const { rows } = await client.query<{ id: string }>(
          `select id::text as id from calendar_feed_events(sha256($1))`,
          [token],
        );
        return rows.map((row) => row.id);
      });
    };
    expect(await feedOf(live)).toEqual(expect.arrayContaining([event, seasonEvent]));
    const waitingFeed = await feedOf(waiting);
    expect(waitingFeed).not.toContain(event);
    expect(waitingFeed).not.toContain(seasonEvent);
  });
});

describe('own_events', () => {
  test('lists the events of the person in their own context, and nothing without a person or with a purpose set', async () => {
    const season = await addSeason('preparation');
    const person = await addPerson('Reader');
    await assign(person, 'missionary', { season });
    const event = await addEvent({ visibility: 'season', season });
    const open = await addEvent({ visibility: 'public' });
    const ask = (client: pg.ClientBase) =>
      client
        .query<{ id: string }>(
          `select id::text as id from own_events(now() - interval '1 day', now() + interval '30 days')`,
        )
        .then((result) => result.rows.map((row) => row.id));

    expect(await asApp(own(person), ask)).toEqual(expect.arrayContaining([event, open]));
    // No person: a public event is visible to anyone, yet the function lists nothing.
    expect(await withClient(database.urls.app, ask)).toEqual([]);
    expect(await asApp({ system: 'digest' }, ask)).toEqual([]);
    // A purpose set: the same person, in a context made for something.
    expect(await asApp(manager(person, { org: true }), ask)).toEqual([]);
    expect(await asApp(manager(person, { org: true, purpose: 'portal.read' }), ask)).toEqual([]);
  });
});

describe('calendar_feed_events and calendar_feed_locale', () => {
  let person: string;
  let live: Buffer;
  let revoked: Buffer;
  let unknown: Buffer;
  const ids: Record<string, string> = {};

  /** A public event that ended `ago` days ago. */
  async function ended(ago: number): Promise<string> {
    return adminValue<string>(
      `insert into event (kind, visibility, title, starts_at, ends_at, time_zone)
       values ('other', 'public', '{"en":"Example past event"}', now() - make_interval(days => $1::int, hours => 1),
               now() - make_interval(days => $1::int), 'UTC')
       returning id::text as value`,
      [ago],
    );
  }

  beforeAll(async () => {
    person = await addPerson('Feed reader');
    const gone = await addPerson('Feed leaver');
    live = randomBytes(32);
    revoked = randomBytes(32);
    unknown = randomBytes(32);
    await adminRows(
      `insert into calendar_feed_token (person_id, token_hash) values ($1, sha256($2))`,
      [person, live],
    );
    await adminRows(
      `insert into calendar_feed_token (person_id, token_hash) values ($1, sha256($2))`,
      [gone, revoked],
    );
    await adminRows(`update calendar_feed_token set revoked_at = now() where person_id = $1`, [
      gone,
    ]);
    ids['recent'] = await ended(89);
    ids['old'] = await ended(91);
    ids['coming'] = await addEvent({ visibility: 'public', days: 3 });
  }, LONG_TIMEOUT);

  const ask = (token: Buffer) =>
    asApp(FEED, async (client) => {
      const { rows: owner } = await client.query<{ locale: string | null }>(
        `select calendar_feed_locale(sha256($1)) as locale`,
        [token],
      );
      const { rows } = await client.query<{ id: string }>(
        `select id::text as id from calendar_feed_events(sha256($1))`,
        [token],
      );
      return { locale: owner[0]?.locale ?? null, events: rows.map((row) => row.id) };
    });

  test('a live token gives the person’s language and their events from 90 days back', async () => {
    const answer = await ask(live);
    expect(answer.locale).not.toBeNull();
    expect(answer.events).toContain(ids['recent']);
    expect(answer.events).toContain(ids['coming']);
    expect(answer.events).not.toContain(ids['old']);
  });

  test('a revoked or unknown hash gives no language and no event', async () => {
    expect(await ask(revoked)).toEqual({ locale: null, events: [] });
    expect(await ask(unknown)).toEqual({ locale: null, events: [] });
  });
});

describe('calendar_feed_token', () => {
  let person: string;
  let other: string;

  beforeAll(async () => {
    person = await addPerson('Token holder');
    other = await addPerson('Token bystander');
  }, LONG_TIMEOUT);

  const hash = (): Buffer => createHash('sha256').update(randomBytes(32)).digest();
  const make = (who: Context, token: Buffer = hash(), madeFor = 'other') =>
    asApp(who, (client) =>
      client.query(`insert into calendar_feed_token (token_hash, made_for) values ($1, $2)`, [
        token,
        madeFor,
      ]),
    );
  const revokeAll = (who: Context) =>
    asApp(who, (client) =>
      client.query(`update calendar_feed_token set revoked_at = now() where revoked_at is null`),
    );

  test('a person holds five live tokens at most, stops one alone, and makes another in its place', async () => {
    const most = { code: '23514', constraint: 'calendar_feed_token_most' };
    for (const madeFor of ['apple', 'google', 'outlook', 'other', 'apple']) {
      expect(await refusalOf(make(own(person), hash(), madeFor))).toBeNull();
    }
    expect(await refusalOf(make(own(person)))).toMatchObject(most);
    // Somebody else's are counted alone.
    expect(await refusalOf(make(own(await addPerson('Counted alone'))))).toBeNull();
    const stopped = await asApp(own(person), (client) =>
      client.query(
        `update calendar_feed_token set revoked_at = now() where made_for = 'google' and revoked_at is null`,
      ),
    );
    expect(stopped.rowCount).toBe(1);
    expect(await refusalOf(make(own(person)))).toBeNull();
    expect(await refusalOf(make(own(person)))).toMatchObject(most);
    expect((await revokeAll(own(person))).rowCount).toBe(5);
    expect((await revokeAll(own(person))).rowCount).toBe(0);
  });

  test('two posts of one person at the same moment make no sixth token', async () => {
    const who = await addPerson('Two hands');
    for (let made = 0; made < 4; made += 1) await make(own(who));
    const waits = () =>
      adminValue<boolean>(
        `select exists (
           select from pg_locks l join pg_database d on d.oid = l.database
            where l.locktype = 'advisory' and not l.granted and d.datname = current_database()
         ) as value`,
      );
    // The second post comes while the first has written its token and has not ended.
    let second: ReturnType<typeof refusalOf> | undefined;
    await asApp(own(who), async (client) => {
      await client.query(`insert into calendar_feed_token (token_hash) values ($1)`, [hash()]);
      const answered = new AbortController();
      second = refusalOf(make(own(who))).finally(() => {
        answered.abort();
      });
      for (let asked = 0; asked < 200; asked += 1) {
        if (answered.signal.aborted || (await waits())) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    });
    expect(await second).toMatchObject({ constraint: 'calendar_feed_token_most' });
  });

  test('a token names one of the four kinds of calendar', async () => {
    const who = await addPerson('Other maker');
    expect(await refusalOf(make(own(who), hash(), 'another'))).toMatchObject({
      code: '23514',
      constraint: 'calendar_feed_token_made_for',
    });
  });

  test('the day it was read is written once a day, by the feed alone, and nothing else about the reading', async () => {
    const who = await addPerson('Read holder');
    const token = hash();
    await make(own(who), token, 'google');
    const row = () =>
      adminRows<{ day: string | null; today: string; changed: string }>(
        `select last_read_on::text as day, (now() at time zone 'Europe/Bucharest')::date::text as today,
                xmin::text as changed
           from calendar_feed_token where token_hash = $1`,
        [token],
      ).then(([first]) => first);
    const mark = (context: Context) =>
      asApp(context, (client) =>
        client.query(`select calendar_feed_mark($1, 'Europe/Bucharest')`, [token]),
      );
    // Outside the feed's context the function writes nothing, and the owner cannot write the day by hand.
    await mark(own(who));
    expect((await row())?.day).toBeNull();
    expect(
      await refusalOf(
        asApp(own(who), (client) =>
          client.query(`update calendar_feed_token set last_read_on = current_date`),
        ),
      ),
    ).toMatchObject({ code: '42501' });
    await mark(FEED);
    const first = await row();
    expect(first?.day).toBe(first?.today);
    await mark(FEED);
    expect((await row())?.changed).toBe(first?.changed);
    // The columns the table has: a new one about the reader has to be thought of here.
    expect(
      await adminValue<string[]>(
        `select array_agg(column_name::text order by column_name) as value
           from information_schema.columns where table_name = 'calendar_feed_token'`,
      ),
    ).toEqual([
      'created_at',
      'id',
      'last_read_on',
      'made_for',
      'person_id',
      'revoked_at',
      'token_hash',
    ]);
    // A stopped token is read no more, and keeps the day it had.
    await revokeAll(own(who));
    await mark(FEED);
    expect((await row())?.day).toBe(first?.day);
  });

  test('nothing but the revocation changes, and a token is revoked once, as the guard holds even for the superuser', async () => {
    const token = hash();
    const who = await addPerson('Guarded holder');
    await adminRows(`insert into calendar_feed_token (person_id, token_hash) values ($1, $2)`, [
      who,
      token,
    ]);
    const edit = (set: string) =>
      refusalOf(adminRows(`update calendar_feed_token set ${set} where person_id = $1`, [who]));
    expect(await edit(`revoked_at = now(), token_hash = '\\x${'00'.repeat(32)}'`)).toMatchObject({
      code: '23514',
      constraint: 'calendar_feed_token_guard',
    });
    expect(await edit(`revoked_at = now(), person_id = '${other}'`)).toMatchObject({
      constraint: 'calendar_feed_token_guard',
    });
    expect(
      await edit(`revoked_at = now(), created_at = created_at - interval '1 day'`),
    ).toMatchObject({
      constraint: 'calendar_feed_token_guard',
    });
    expect(await edit(`revoked_at = null`)).toMatchObject({
      constraint: 'calendar_feed_token_guard',
    });
    // The control: the revocation alone passes, and a second revocation does not.
    expect(await edit(`revoked_at = now()`)).toBeNull();
    expect(await edit(`revoked_at = now() + interval '1 hour'`)).toMatchObject({
      constraint: 'calendar_feed_token_guard',
    });
  });

  test('no delete and no truncate outside the erasure', async () => {
    const who = await addPerson('Kept holder');
    await adminRows(`insert into calendar_feed_token (person_id, token_hash) values ($1, $2)`, [
      who,
      hash(),
    ]);
    expect(
      await refusalOf(adminRows(`delete from calendar_feed_token where person_id = $1`, [who])),
    ).toMatchObject({ code: '23514', constraint: 'calendar_feed_token_guard' });
    expect(await refusalOf(adminRows(`truncate calendar_feed_token`))).toMatchObject({
      code: '23514',
      constraint: 'calendar_feed_token_guard',
    });
    expect(
      await adminValue<number>(
        `select count(*)::int as value from calendar_feed_token where person_id = $1`,
        [who],
      ),
    ).toBe(1);
  });

  test('the person acts only in their own context', async () => {
    const holder = await addPerson('Own holder');
    const token = hash();
    await make(own(holder), token);
    // Another person's context cannot make a token for them, read theirs or revoke theirs.
    expect(
      await refusalOf(
        asApp(own(other), (client) =>
          client.query(`insert into calendar_feed_token (person_id, token_hash) values ($1, $2)`, [
            holder,
            hash(),
          ]),
        ),
      ),
    ).toMatchObject({ code: '42501' });
    const seen = await asApp(own(other), (client) =>
      client.query(`select id from calendar_feed_token where person_id = $1`, [holder]),
    );
    expect(seen.rows).toEqual([]);
    expect((await revokeAll(own(other))).rowCount).toBe(0);
    // The holder in a context made for a permission cannot make, read or revoke theirs.
    const staff = manager(holder, { org: true });
    expect(await refusalOf(make(staff))).toMatchObject({ code: '42501' });
    const read = await asApp(staff, (client) => client.query(`select id from calendar_feed_token`));
    expect(read.rows).toEqual([]);
    expect((await revokeAll(staff)).rowCount).toBe(0);
    // The control: in their own context the holder reads and revokes it.
    const mine = await asApp(own(holder), (client) =>
      client.query(`select id from calendar_feed_token`),
    );
    expect(mine.rows).toHaveLength(1);
    expect((await revokeAll(own(holder))).rowCount).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 0094_calendar_links.sql: the season's days, an event of a team in a link, and "Tell them now".
// ---------------------------------------------------------------------------------------------------------

/** A statement as the superuser with the triggers of `table` off, for a state no test here is about; each is put back
    as it was, `enable always` included. */
async function unguarded(table: string, text: string, values: unknown[]): Promise<void> {
  await withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    await client.query(`set local session_replication_role = 'replica'`);
    const { rows } = await client.query<{ name: string }>(
      `select tgname as name from pg_trigger
        where tgrelid = $1::regclass and not tgisinternal and tgenabled = 'A'`,
      [table],
    );
    for (const { name } of rows) await client.query(`alter table ${table} disable trigger ${name}`);
    await client.query(text, values);
    for (const { name } of rows) {
      await client.query(`alter table ${table} enable always trigger ${name}`);
    }
    await client.query('commit');
  });
}

async function addApplication(season: string, person: string, status: string): Promise<void> {
  await unguarded(
    'application',
    `insert into application (season_id, person_id, form_definition_id, status, submitted_at, idempotency_key,
                              withdrawn_at)
     values ($1, $2, gen_random_uuid(), $3::text, case when $3 <> 'draft' then now() end,
             case when $3 <> 'draft' then gen_random_uuid() end, case when $3 = 'withdrawn' then now() end)`,
    [season, person, status],
  );
}

/** A season with every day set, and the hour of its teams. */
async function fullSeason({ countdown = true, state = 'preparation' } = {}): Promise<string> {
  const season = await adminValue<string>(
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         answers_on, training_day, training_hour, training_venue, training_address, starts_on,
                         ends_on, evaluation_day, contribution_due_on, travel_due_on)
     values ($1, '{"en":"Example Season"}', 'mission', 'Europe/Bucharest', $2, current_date - 10,
             current_date + 10, current_date + 12, current_date + 30, '10:00', 'Example Hall',
             '4 Example Street', current_date + 60, current_date + 70, current_date + 90, current_date + 40,
             current_date + 45)
     returning id::text as value`,
    [slug('p207'), state],
  );
  await adminRows(
    `insert into team_opening (season_id, way, opens_at, countdown, version)
     values ($1, 'hour', now() + interval '30 days', $2, 1)`,
    [season, countdown],
  );
  return season;
}

type Dates = Record<string, unknown>;

const CLOSE = ['registration_closes_on'];
const SENT = [
  ...CLOSE,
  'answers_on',
  'training_day',
  'training_hour',
  'training_venue',
  'training_address',
  'starts_on',
  'ends_on',
  'evaluation_day',
];
const ACCEPTED = [...SENT, 'contribution_due_on', 'travel_due_on'];
const DAYS = [...ACCEPTED, 'teams_open_at'];

/** The names of the days a row gives. */
const daysOf = (row: Dates | undefined): string[] =>
  DAYS.filter((day) => row?.[day] !== null && row?.[day] !== undefined);

/** The days of a person's seasons, as their calendar in the app reads them. */
const ownDates = (person: string): Promise<Dates[]> =>
  asApp(own(person), async (client) => {
    const { rows } = await client.query<Dates>(`select * from own_season_dates()`);
    return rows;
  });

/** The same by a new link of theirs, and its events. */
async function linkOf(person: string): Promise<{ dates: Dates[]; events: Dates[] }> {
  const token = createHash('sha256').update(randomBytes(32)).digest();
  await adminRows(`insert into calendar_feed_token (person_id, token_hash) values ($1, $2)`, [
    person,
    token,
  ]);
  return asApp(FEED, async (client) => {
    const { rows: dates } = await client.query<Dates>(`select * from calendar_feed_dates($1)`, [
      token,
    ]);
    const { rows: events } = await client.query<Dates>(`select * from calendar_feed_events($1)`, [
      token,
    ]);
    return { dates, events };
  });
}

describe('the days of a season for a person (season_dates_for)', () => {
  test('follow the application, and are the same in the calendar and by the link', async () => {
    const season = await fullSeason();
    const given: Record<string, string[] | null> = {
      draft: CLOSE,
      submitted: SENT,
      in_review: SENT,
      waitlisted: SENT,
      accepted: DAYS,
      declined: null,
      withdrawn: null,
    };
    for (const [status, days] of Object.entries(given)) {
      const person = await addPerson(`Applicant ${status}`);
      await addApplication(season, person, status);
      const own = await ownDates(person);
      expect([status, own.length === 0 ? null : daysOf(own[0])]).toEqual([status, days]);
      expect((await linkOf(person)).dates).toEqual(own);
    }
    expect(await ownDates(await addPerson('Nobody'))).toEqual([]);
  });

  test('the hour of the teams is one for everybody who is accepted, placed, leading or in no team', async () => {
    const season = await fullSeason();
    const team = await addTeam(season, false);
    // The leaders know before the others, at an hour of their own, which stands in no calendar.
    await adminRows(
      `update team_opening set leaders = 'before', leaders_at = now() - interval '1 hour' where season_id = $1`,
      [season],
    );
    const rows: Dates[] = [];
    for (const place of ['none', 'participant', 'leader']) {
      const person = await addPerson(`Accepted ${place}`);
      await addApplication(season, person, 'accepted');
      if (place !== 'none') await addMember(team, season, person);
      if (place === 'leader') {
        await unguarded(
          'team_member',
          `update team_member set function = 'leader', opened_at = now(), opened_how = 'pressed'
            where person_id = $1`,
          [person],
        );
      }
      const [row] = await ownDates(person);
      if (row === undefined) throw new Error(`No dates for ${place}`);
      rows.push(row);
    }
    expect(rows[0]?.['teams_open_at']).toBeInstanceOf(Date);
    expect(rows[1]).toEqual(rows[0]);
    expect(rows[2]).toEqual(rows[0]);
  });

  test('no hour of the teams while the office does not show it', async () => {
    const season = await fullSeason({ countdown: false });
    const person = await addPerson('Uncounted');
    await addApplication(season, person, 'accepted');
    expect(daysOf((await ownDates(person))[0])).toEqual(ACCEPTED);
  });

  test('no hour of the teams once people know their team when they are placed, though one was planned', async () => {
    const season = await fullSeason();
    const person = await addPerson('Told when placed');
    await addApplication(season, person, 'accepted');
    expect(daysOf((await ownDates(person))[0])).toEqual(DAYS);
    await adminRows(`update team_opening set participants = 'placed' where season_id = $1`, [
      season,
    ]);
    const own = await ownDates(person);
    expect(daysOf(own[0])).toEqual(ACCEPTED);
    expect((await linkOf(person)).dates).toEqual(own);
  });

  test('nothing for a suspended person, for a draft of a season, outside the own context and outside the feed', async () => {
    const season = await fullSeason();
    const person = await addPerson('Suspended later');
    await addApplication(season, person, 'accepted');
    expect(await ownDates(person)).toHaveLength(1);
    const read = (context: Context, text: string, values: unknown[] = []) =>
      asApp(context, async (client) => (await client.query<Dates>(text, values)).rows);
    const token = createHash('sha256').update(randomBytes(32)).digest();
    await adminRows(`insert into calendar_feed_token (person_id, token_hash) values ($1, $2)`, [
      person,
      token,
    ]);
    const byLink = `select * from calendar_feed_dates($1)`;
    expect(await read(FEED, byLink, [token])).toHaveLength(1);
    expect(await read(own(person), byLink, [token])).toEqual([]);
    expect(await read(manager(person, { org: true }), `select * from own_season_dates()`)).toEqual(
      [],
    );
    expect(
      await refusalOf(read(own(person), `select * from season_dates_for($1)`, [person])),
    ).toMatchObject({ code: '42501' });

    const unsaid = await fullSeason({ state: 'draft' });
    await addApplication(unsaid, person, 'accepted');
    expect((await ownDates(person)).map((row) => row['season'])).toEqual([season]);

    await unguarded(
      'person',
      `update person set suspended_at = now(), suspended_by = id where id = $1`,
      [person],
    );
    expect(await ownDates(person)).toEqual([]);
    expect(await read(FEED, byLink, [token])).toEqual([]);
  });

  test('the public view has the seasons the site shows, and no hour of a team', async () => {
    const shown = await fullSeason();
    const hidden = await addSeason('draft');
    const over = await addSeason('archived');
    const { rows, fields } = await withClient(database.urls.app, (client) =>
      client.query<{ season: string }>(`select * from season_dates_public`),
    );
    const seasons = rows.map((row) => row.season);
    expect(seasons).toContain(shown);
    expect(seasons).not.toContain(hidden);
    expect(seasons).not.toContain(over);
    expect(fields.map(({ name }) => name).filter((name) => name.includes('team'))).toEqual([]);
  });
});

describe('an event of a team in a link (calendar_feed_events)', () => {
  test('gives its kind and its hours, and no title, words or place, once the team is open to them', async () => {
    const season = await addSeason('preparation');
    const team = await addTeam(season, true);
    const member = await addPerson('Opened member');
    await assign(member, 'missionary', { season });
    await addMember(team, season, member);
    const event = await addEvent({ visibility: 'team', season, team });
    const shared = await addEvent({ visibility: 'season', season });
    await adminRows(
      `update event set place = 'Example Hall', description = '{"en":"Example words"}' where id = any ($1)`,
      [[event, shared]],
    );
    const { events } = await linkOf(member);
    expect(events.find((row) => row['id'] === event)).toMatchObject({
      kind: 'meeting',
      visibility: 'team',
      title: null,
      description: null,
      place: null,
    });
    // The control: an event of the season keeps what was written of it.
    expect(events.find((row) => row['id'] === shared)).toMatchObject({
      title: { en: 'Example event' },
      place: 'Example Hall',
    });
  });
});

describe('"Tell them now" (event_change_tell)', () => {
  const tell = (context: Context, event: string): Promise<boolean | undefined> =>
    asApp(context, async (client) => {
      const { rows } = await client.query<{ told: boolean }>(
        `select event_change_tell($1) as told`,
        [event],
      );
      return rows[0]?.told;
    });
  let season: string;
  let staff: string;
  let goer: string;
  let elsewhere: string;
  let office: Context;

  beforeAll(async () => {
    season = await addSeason('preparation');
    staff = await addPerson('Teller');
    await assign(staff, 'coordinator', { season });
    goer = await addPerson('Told');
    await assign(goer, 'missionary', { season });
    elsewhere = await addPerson('Elsewhere');
    await assign(elsewhere, 'missionary', { season: await addSeason('preparation') });
    office = manager(staff, { seasons: [season] });
  }, LONG_TIMEOUT);

  /** Who of the three was told, once for each notice: a region's role of the tests above reads every season. */
  const toldOf = (event: string): Promise<string[]> =>
    adminRows<{ person: string }>(
      `select person_id::text as person from notification
        where kind = 'event_changed' and subject_id = $1 and person_id = any ($2) order by 1`,
      [event, [staff, goer, elsewhere]],
    ).then((rows) => rows.map((row) => row.person));

  test('writes one notice to whoever may see the event, not to whoever tells, once a version', async () => {
    const event = await addEvent({ visibility: 'season', season });
    expect(await tell(office, event)).toBe(true);
    expect(await toldOf(event)).toEqual([goer]);
    expect(await tell(office, event)).toBe(false);
    expect(await toldOf(event)).toEqual([goer]);
    // The next change is told again.
    await adminRows(`update event set version = version + 1 where id = $1`, [event]);
    expect(await tell(office, event)).toBe(true);
    expect(await toldOf(event)).toEqual([goer, goer]);
  });

  test('tells a role its own event alone, and nobody of one that ended or of a season that is a draft', async () => {
    const roles = await addEvent({ visibility: 'role', season, role: 'coordinator' });
    expect(await tell(office, roles)).toBe(true);
    expect(await toldOf(roles)).toEqual([]);
    const over = await addEvent({ visibility: 'season', season, days: -2 });
    expect(await tell(office, over)).toBe(false);
    expect(await toldOf(over)).toEqual([]);
    const draft = await addSeason('draft');
    const early = await addEvent({ visibility: 'season', season: draft });
    expect(await tell(manager(staff, { seasons: [draft] }), early)).toBe(false);
  });

  test('tells nobody of an event of a team that is a secret, and says so', async () => {
    const team = await addTeam(season, false);
    await addMember(team, season, goer);
    const event = await addEvent({ visibility: 'team', season, team });
    expect(await tell(office, event)).toBe(false);
    expect(await toldOf(event)).toEqual([]);
    // The control: the same event once the teams are out, which is the first time this version is told.
    await adminRows(`insert into team_opening (season_id, participants) values ($1, 'placed')`, [
      season,
    ]);
    expect(await tell(office, event)).toBe(true);
    expect(await toldOf(event)).toEqual([goer]);
  });

  test('is refused out of the reach of whoever tells, and in a context made for nothing', async () => {
    const event = await addEvent({ visibility: 'season', season });
    for (const context of [
      own(staff),
      own(goer),
      manager(staff, { seasons: [await addSeason('preparation')] }),
      manager(staff, { org: true, purpose: 'seasons.manage' }),
    ]) {
      expect(await refusalOf(tell(context, event))).toMatchObject({ code: '42501' });
    }
    expect(await toldOf(event)).toEqual([]);
  });
});

describe('the check event_audience', () => {
  let season: string;
  let otherSeason: string;
  let region: string;
  let team: string;

  beforeAll(async () => {
    season = await addSeason('preparation');
    otherSeason = await addSeason('preparation');
    region = await addRegion();
    team = await addTeam(season, false);
  }, LONG_TIMEOUT);

  const put = (
    visibility: string,
    fields: { season?: string; region?: string; team?: string; role?: string },
  ) =>
    refusalOf(
      adminRows(
        `insert into event (season_id, kind, visibility, region_id, team_id, role, title, starts_at, ends_at, time_zone)
         values ($1, 'other', $2, $3, $4, $5, '{"en":"Example audience"}', now(), now() + interval '1 hour', 'UTC')`,
        [
          fields.season ?? null,
          visibility,
          fields.region ?? null,
          fields.team ?? null,
          fields.role ?? null,
        ],
      ),
    );
  const audience = { code: '23514', constraint: 'event_audience' };

  test('season events need a season, region events a region, team events exactly a team, role events exactly a role', async () => {
    expect(await put('season', { season })).toBeNull();
    expect(await put('region', { region })).toBeNull();
    expect(await put('team', { season, team })).toBeNull();
    expect(await put('role', { role: 'missionary' })).toBeNull();
    expect(await put('public', {})).toBeNull();

    expect(await put('season', {})).toMatchObject(audience);
    expect(await put('region', {})).toMatchObject(audience);
    expect(await put('team', { season })).toMatchObject(audience);
    expect(await put('season', { season, team })).toMatchObject(audience);
    expect(await put('team', { team })).toMatchObject(audience);
    expect(await put('role', {})).toMatchObject(audience);
    expect(await put('public', { role: 'missionary' })).toMatchObject(audience);
  });

  test('a team event is of the team’s own season', async () => {
    expect(await put('team', { season: otherSeason, team })).toMatchObject({
      code: '23503',
      constraint: 'event_team',
    });
  });
});

describe('the view event_public', () => {
  const states = [
    ['draft', false],
    ['announced', true],
    ['registration_open', true],
    ['preparation', true],
    ['in_mission', true],
    ['thanks', true],
    ['archived', false],
  ] as const;

  test('lists only public events of no season or of a season from announced to thanks', async () => {
    const seen: string[] = [];
    const expected: string[] = [];
    const notExpected: string[] = [];
    const open = await addEvent({ visibility: 'public' });
    expected.push(open);
    seen.push(open);
    for (const [state, listed] of states) {
      const season = await addSeason(state);
      const event = await addEvent({ visibility: 'public', season });
      (listed ? expected : notExpected).push(event);
      seen.push(event);
      // The same season's event for its own people is never public.
      notExpected.push(await addEvent({ visibility: 'season', season }));
    }
    const rows = await withClient(database.urls.app, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `select id::text as id from event_public`,
      );
      return rows.map((row) => row.id);
    });
    expect(rows.filter((id) => expected.includes(id) || notExpected.includes(id)).sort()).toEqual(
      [...expected].sort(),
    );
  });
});
