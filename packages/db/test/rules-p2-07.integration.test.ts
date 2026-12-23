/**
 * Rules of P2-07 that the database holds (docs/hardening.md, "P2-07 — events, calendar views, feeds"; the
 * migration 0038_events.sql and the feed's functions as 0072 defines them): the reach of a context made for
 * `events.manage`, `event_visible_to`, the waiting assignment, `own_events`, the two feed functions, the
 * feed token, the audience check and the view `event_public`. Rows are written as the superuser; each
 * question is asked as `app_rw` in a context made by hand. Names are invented.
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
    const by = await addPerson('Publisher');
    await adminRows(
      `insert into team_publication (season_id, published_by, announced_by) values ($1, $2, $2)`,
      [season, by],
    );
  }
  return team;
}

/** Places a person in a team as the superuser, with the guards of the placement switched off for the insert. */
async function addMember(team: string, season: string, person: string): Promise<void> {
  await withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    for (const name of ['team_member_guard', 'team_member_roles', 'team_member_notify']) {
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
  const make = (who: Context, token: Buffer = hash()) =>
    asApp(who, (client) =>
      client.query(`insert into calendar_feed_token (token_hash) values ($1)`, [token]),
    );
  const revokeAll = (who: Context) =>
    asApp(who, (client) =>
      client.query(`update calendar_feed_token set revoked_at = now() where revoked_at is null`),
    );

  test('a person holds one live token, revokes it once, and makes another after', async () => {
    expect(await refusalOf(make(own(person)))).toBeNull();
    expect(await refusalOf(make(own(person)))).toMatchObject({ code: '23505' });
    expect((await revokeAll(own(person))).rowCount).toBe(1);
    expect((await revokeAll(own(person))).rowCount).toBe(0);
    expect(await refusalOf(make(own(person)))).toBeNull();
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
