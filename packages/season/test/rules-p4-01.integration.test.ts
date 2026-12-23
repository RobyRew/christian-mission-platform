/**
 * The rules of P4-01 that live in the database and in the season package (docs/hardening.md, "The rules
 * their builders named", P4-01): the Alumni role at archiving, the policies and guard of `season_thanks`,
 * its figures, `saveThanks`, `removeThanks` and the past seasons of a person. Rows are written as the
 * superuser; each question is asked as the service asks it, as `app_rw` in a person's context. Names and
 * addresses are invented.
 */
import { randomBytes, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { type Context, type Queryable, withContext } from '../../db/src/context.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { isThanksError } from '../src/thanks/errors.ts';
import { readPastSeason, readPastSeasons } from '../src/thanks/past.ts';
import { readThanksTab, removeThanks, saveThanks } from '../src/thanks/thanks.ts';
import { seasonManager } from './support/contexts.ts';

const LONG_TIMEOUT = 120_000;

type State = 'preparation' | 'thanks' | 'archived' | 'draft';

let database: MigratedDatabase;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

async function admin(text: string, values: unknown[] = []): Promise<void> {
  await withClient(database.urls.admin, (client) => client.query(text, values));
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ value: T }>(text, values);
    const [row] = rows;
    if (row === undefined) throw new Error('The statement the test relies on returned no row');
    return row.value;
  });
}

async function adminRows<T extends object>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query<T>(text, values)).rows,
  );
}

/** A season in `state`, written by the superuser (so no guard of a context stands in the way). */
async function newSeason(state: State): Promise<string> {
  const id = randomUUID();
  await admin(
    `insert into season (id, slug, name, time_zone, registration_opens_on, registration_closes_on,
                         starts_on, ends_on, state)
     values ($1, $2, '{"en":"Example Season"}', 'Europe/Bucharest', '2030-03-01', '2030-05-31',
             '2030-07-01', '2030-07-12', $3)`,
    [id, `p401-${randomBytes(4).toString('hex')}`, state],
  );
  return id;
}

async function newPerson(name: string): Promise<string> {
  return adminValue<string>(
    `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff')
     returning id::text as value`,
    [name],
  );
}

/** An application of `person`, with the published questions of the season made when it has none. */
async function apply(season: string, person: string, status: string): Promise<void> {
  await admin(
    `insert into form_definition (season_id, kind, version, status, schema, created_by, published_at, published_by)
     select $1, 'application', 1, 'published', '{"questions":[]}', $2, now(), $2
      where not exists (select from form_definition where season_id = $1 and kind = 'application')`,
    [season, person],
  );
  await admin(
    `insert into application (season_id, person_id, status, form_definition_id, submitted_at, idempotency_key)
     select $1, $2, $3, id, now(), gen_random_uuid() from form_definition where season_id = $1 and kind = 'application'`,
    [season, person, status],
  );
}

async function giveRole(person: string, role: string, season: string): Promise<void> {
  await admin(
    `insert into role_assignment (person_id, role, scope_type, season_id) values ($1, $2, 'season', $3)`,
    [person, role, season],
  );
}

interface RoleRow {
  role: string;
  live: boolean;
  ends_at: Date | null;
}

/** The roles a person holds in a season, each with whether it is live now. */
async function rolesOf(person: string, season: string): Promise<RoleRow[]> {
  return adminRows<RoleRow>(
    `select role, (revoked_at is null and (ends_at is null or ends_at > now())) as live, ends_at
       from role_assignment where person_id = $1 and season_id = $2 order by role, created_at`,
    [person, season],
  );
}

function liveRoles(rows: readonly RoleRow[]): string[] {
  return rows.filter((row) => row.live).map((row) => row.role);
}

/** The context of a person in their own right, made for no permission. */
function own(person: string): Context {
  return { actor: { person, permissions: [], regions: [], seasons: [], teams: [] } };
}

async function asApp<T>(context: Context, work: (client: Queryable) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, (client) => withContext(client, context, work));
}

/** Archives a season as `archiver` does: a plain update of its state under their `seasons.manage`. */
async function archive(season: string, archiver: string): Promise<void> {
  await asApp(seasonManager(archiver, [season]), async (client) => {
    await client.query(
      `update season set state = 'archived', version = version + 1, updated_at = now() where id = $1`,
      [season],
    );
  });
}

/** The rows of an answer the context's client gives. */
function rowsOf(result: unknown): unknown[] {
  return (result as { rows: unknown[] }).rows;
}

const WORDS = { title: { en: 'Thank you' }, body: { en: 'A paragraph of thanks.' } };

describe('archiving gives Alumni to every person with an accepted application, once', () => {
  test('grants one live Alumni role to an accepted person and none to a person whose application is not accepted', async () => {
    const season = await newSeason('thanks');
    const accepted = await newPerson('Accepted');
    const waitlisted = await newPerson('Waitlisted');
    const archiver = await newPerson('Archiver');
    await apply(season, accepted, 'accepted');
    await apply(season, waitlisted, 'waitlisted');

    await archive(season, archiver);

    expect(liveRoles(await rolesOf(accepted, season))).toEqual(['alumni']);
    expect(liveRoles(await rolesOf(waitlisted, season))).toEqual([]);
  });

  test('adds no second role to a person who already holds a live Alumni role there', async () => {
    const season = await newSeason('thanks');
    const held = await newPerson('Held');
    const fresh = await newPerson('Fresh');
    const archiver = await newPerson('Archiver');
    await apply(season, held, 'accepted');
    await apply(season, fresh, 'accepted');
    await giveRole(held, 'alumni', season);

    await archive(season, archiver);

    expect((await rolesOf(held, season)).filter((row) => row.role === 'alumni')).toHaveLength(1);
    expect((await rolesOf(fresh, season)).filter((row) => row.role === 'alumni')).toHaveLength(1);
  });
});

describe('archiving ends the Applicant and Missionary roles, never the archiver’s own nor team or coordinator roles', () => {
  test('ends the roles of others now, and leaves the archiver’s, a team leader’s and a coordinator’s live', async () => {
    const season = await newSeason('thanks');
    const archiver = await newPerson('Archiver');
    const member = await newPerson('Member');
    const leader = await newPerson('Leader');
    const coordinator = await newPerson('Coordinator');
    await apply(season, member, 'accepted');
    await giveRole(member, 'applicant', season);
    await giveRole(member, 'missionary', season);
    await giveRole(archiver, 'applicant', season);
    await giveRole(archiver, 'missionary', season);
    await giveRole(coordinator, 'coordinator', season);
    const team = await adminValue<string>(
      `with l as (insert into location (name) values ('Example Hall ' || $2) returning id)
       insert into team (season_id, location_id, name) select $1, id, 'Example Team' from l
       returning id::text as value`,
      [season, randomBytes(3).toString('hex')],
    );
    await admin(
      `insert into role_assignment (person_id, role, scope_type, team_id) values ($1, 'team_leader', 'team', $2)`,
      [leader, team],
    );

    await archive(season, archiver);

    const ended = await rolesOf(member, season);
    expect(ended.filter((row) => row.role !== 'alumni').every((row) => !row.live)).toBe(true);
    expect(new Set(ended.filter((row) => row.role !== 'alumni').map((row) => row.role))).toEqual(
      new Set(['applicant', 'missionary']),
    );
    expect(liveRoles(ended)).toEqual(['alumni']);
    expect(liveRoles(await rolesOf(archiver, season))).toEqual(['applicant', 'missionary']);
    expect(
      await adminRows(
        `select role from role_assignment where person_id = $1 and revoked_at is null and ends_at is null`,
        [leader],
      ),
    ).toEqual([{ role: 'team_leader' }]);
    expect(liveRoles(await rolesOf(coordinator, season))).toEqual(['coordinator']);
  });

  test('writes no role for a season archived with no accepted application', async () => {
    const season = await newSeason('draft');
    const archiver = await newPerson('Archiver');
    const applicant = await newPerson('Applicant');
    await apply(season, applicant, 'submitted');

    await archive(season, archiver);

    expect(
      await adminRows(`select 1 from role_assignment where season_id = $1 and role = 'alumni'`, [
        season,
      ]),
    ).toEqual([]);
    expect(
      await adminRows(`select 1 from season where id = $1 and state = 'archived'`, [season]),
    ).toHaveLength(1);
    // The control: the same archiving of a season with an accepted application writes the role.
    const other = await newSeason('thanks');
    const accepted = await newPerson('Accepted');
    await apply(other, accepted, 'accepted');
    await archive(other, archiver);
    expect(liveRoles(await rolesOf(accepted, other))).toEqual(['alumni']);
  });
});

describe('season_thanks policies', () => {
  async function thanksOf(context: Context, season: string): Promise<number> {
    return asApp(context, async (client) => {
      const result = await client.query(
        `select season_id from season_thanks where season_id = $1`,
        [season],
      );
      return rowsOf(result).length;
    });
  }

  test('is invisible to a participant while the season is not in thanks or archived, and to a person outside the season', async () => {
    const early = await newSeason('preparation');
    const later = await newSeason('thanks');
    const closed = await newSeason('archived');
    const taking = await newPerson('Taking');
    const outside = await newPerson('Outside');
    for (const season of [early, later, closed]) {
      await apply(season, taking, 'accepted');
      await admin(
        `insert into season_thanks (season_id, title, body) values ($1, $2::jsonb, $3::jsonb)`,
        [season, JSON.stringify(WORDS.title), JSON.stringify(WORDS.body)],
      );
    }

    expect(await thanksOf(own(taking), early)).toBe(0);
    expect(await thanksOf(own(taking), later)).toBe(1);
    expect(await thanksOf(own(taking), closed)).toBe(1);
    expect(await thanksOf(own(outside), later)).toBe(0);
    expect(await thanksOf(own(outside), closed)).toBe(0);
  });

  test('is read and written only by a context made for seasons.manage that reaches the season', async () => {
    const season = await newSeason('preparation');
    const elsewhere = await newSeason('preparation');
    const manager = await newPerson('Manager');
    const taking = await newPerson('Taking');
    await apply(season, taking, 'accepted');
    const insert = (context: Context, target: string): Promise<unknown> =>
      asApp(context, (client) =>
        client.query(
          `insert into season_thanks (season_id, title, body) values ($1, $2::jsonb, $3::jsonb)`,
          [target, JSON.stringify(WORDS.title), JSON.stringify(WORDS.body)],
        ),
      );

    // A manager of another season and a person with no purpose are refused; the manager of the season writes.
    await expect(insert(seasonManager(manager, [elsewhere]), season)).rejects.toMatchObject({
      code: '42501',
    });
    await expect(insert(own(taking), season)).rejects.toMatchObject({ code: '42501' });
    await insert(seasonManager(manager, [season]), season);

    expect(await thanksOf(seasonManager(manager, [season]), season)).toBe(1);
    expect(await thanksOf(seasonManager(manager, [elsewhere]), season)).toBe(0);
    // A context made for another purpose, though it holds seasons.manage for the season, reads nothing.
    const otherPurpose: Context = {
      actor: {
        person: manager,
        purpose: 'applications.review',
        permissions: [],
        regions: [],
        seasons: [season],
        teams: [],
      },
    };
    expect(await thanksOf(otherPurpose, season)).toBe(0);
  });
});

describe('season_thanks of an archived season', () => {
  test('refuses an insert, update and delete under a context with season_thanks_archived, and lets the seed write', async () => {
    const season = await newSeason('preparation');
    const manager = await newPerson('Manager');
    const context = seasonManager(manager, [season]);
    const words = [season, JSON.stringify(WORDS.title), JSON.stringify(WORDS.body)];
    // The control: while the season is open the same three statements are allowed.
    await asApp(context, async (client) => {
      await client.query(
        `insert into season_thanks (season_id, title, body) values ($1, $2::jsonb, $3::jsonb)`,
        words,
      );
      await client.query(`update season_thanks set title = $2::jsonb where season_id = $1`, [
        season,
        JSON.stringify({ en: 'Changed' }),
      ]);
      await client.query(`delete from season_thanks where season_id = $1`, [season]);
    });
    const closed = await newSeason('archived');
    const closedWords = [closed, JSON.stringify(WORDS.title), JSON.stringify(WORDS.body)];
    const closedContext = seasonManager(manager, [closed]);

    const refused = { code: '23514', constraint: 'season_thanks_archived' };
    const insertSql = `insert into season_thanks (season_id, title, body) values ($1, $2::jsonb, $3::jsonb)`;
    const updateSql = `update season_thanks set title = $2::jsonb where season_id = $1`;
    const deleteSql = `delete from season_thanks where season_id = $1`;
    await expect(
      asApp(closedContext, (client) => client.query(insertSql, closedWords)),
    ).rejects.toMatchObject(refused);
    // The seed (no context) may write; the statements under a context are then refused.
    await admin(insertSql, closedWords);
    await expect(
      asApp(closedContext, (client) =>
        client.query(updateSql, [closed, JSON.stringify({ en: 'Again' })]),
      ),
    ).rejects.toMatchObject(refused);
    await expect(
      asApp(closedContext, (client) => client.query(deleteSql, [closed])),
    ).rejects.toMatchObject(refused);
    await admin(updateSql, [closed, JSON.stringify({ en: 'Seed' })]);
    await admin(deleteSql, [closed]);
  });
});

describe('season_thanks_figures', () => {
  async function figuresOf(context: Context, season: string): Promise<unknown[]> {
    return asApp(context, async (client) => {
      return rowsOf(await client.query(`select * from season_thanks_figures($1)`, [season]));
    });
  }

  test('gives one row of counts to a seasons.manage context reaching the season and none to anyone else', async () => {
    const season = await newSeason('thanks');
    const elsewhere = await newSeason('thanks');
    const manager = await newPerson('Manager');
    const first = await newPerson('First');
    const second = await newPerson('Second');
    await apply(season, first, 'accepted');
    await apply(season, second, 'accepted');
    await apply(season, await newPerson('Third'), 'declined');
    await giveRole(first, 'alumni', season);

    expect(await figuresOf(seasonManager(manager, [season]), season)).toEqual([
      { took_part: 2, alumni: 1 },
    ]);
    expect(await figuresOf(seasonManager(manager, [elsewhere]), season)).toEqual([]);
    expect(await figuresOf(own(first), season)).toEqual([]);
  });
});

describe('saveThanks and removeThanks', () => {
  test('a null expected version inserts, and a second insert is stale', async () => {
    const season = await newSeason('thanks');
    const manager = seasonManager(await newPerson('Manager'), [season]);

    expect(
      await asApp(manager, (client) => saveThanks(client, { season, expected: null, ...WORDS })),
    ).toBe(1);
    await expect(
      asApp(manager, (client) => saveThanks(client, { season, expected: null, ...WORDS })),
    ).rejects.toSatisfy((error) => isThanksError(error, 'stale'));
  });

  test('an expected version updates only at that version and bumps it by one', async () => {
    const season = await newSeason('thanks');
    const manager = seasonManager(await newPerson('Manager'), [season]);
    await asApp(manager, (client) => saveThanks(client, { season, expected: null, ...WORDS }));

    await expect(
      asApp(manager, (client) => saveThanks(client, { season, expected: 5, ...WORDS })),
    ).rejects.toSatisfy((error) => isThanksError(error, 'stale'));
    const next = await asApp(manager, (client) =>
      saveThanks(client, { season, expected: 1, title: { en: 'Second' }, body: WORDS.body }),
    );
    expect(next).toBe(2);
    const tab = await asApp(manager, (client) => readThanksTab(client, season));
    expect(tab.thanks?.version).toBe(2);
    expect(tab.thanks?.title.en).toBe('Second');
    await expect(
      asApp(manager, (client) => saveThanks(client, { season, expected: 1, ...WORDS })),
    ).rejects.toSatisfy((error) => isThanksError(error, 'stale'));
  });

  test('an archived season is refused, whether the thank-you is new or exists, and nothing is written', async () => {
    const season = await newSeason('archived');
    const kept = await newSeason('archived');
    await admin(
      `insert into season_thanks (season_id, title, body) values ($1, $2::jsonb, $3::jsonb)`,
      [kept, JSON.stringify({ en: 'Seed' }), JSON.stringify(WORDS.body)],
    );
    const manager = await newPerson('Manager');

    await expect(
      asApp(seasonManager(manager, [season]), (client) =>
        saveThanks(client, { season, expected: null, ...WORDS }),
      ),
    ).rejects.toSatisfy((error) => isThanksError(error, 'archived'));
    await expect(
      asApp(seasonManager(manager, [kept]), (client) =>
        saveThanks(client, { season: kept, expected: 1, ...WORDS }),
      ),
    ).rejects.toSatisfy((error) => isThanksError(error, 'archived'));
    await expect(
      asApp(seasonManager(manager, [kept]), (client) =>
        removeThanks(client, { season: kept, expected: 1 }),
      ),
    ).rejects.toSatisfy((error) => isThanksError(error, 'archived'));
    expect(await adminRows(`select 1 from season_thanks where season_id = $1`, [season])).toEqual(
      [],
    );
    expect(await adminRows(`select title from season_thanks where season_id = $1`, [kept])).toEqual(
      [{ title: { en: 'Seed' } }],
    );
  });

  test('removeThanks deletes only at the expected version, else stale', async () => {
    const season = await newSeason('thanks');
    const manager = seasonManager(await newPerson('Manager'), [season]);
    await asApp(manager, (client) => saveThanks(client, { season, expected: null, ...WORDS }));

    await expect(
      asApp(manager, (client) => removeThanks(client, { season, expected: 2 })),
    ).rejects.toSatisfy((error) => isThanksError(error, 'stale'));
    expect(
      await adminRows(`select 1 from season_thanks where season_id = $1`, [season]),
    ).toHaveLength(1);
    await asApp(manager, (client) => removeThanks(client, { season, expected: 1 }));
    expect(await adminRows(`select 1 from season_thanks where season_id = $1`, [season])).toEqual(
      [],
    );
    await expect(
      asApp(manager, (client) => removeThanks(client, { season, expected: 1 })),
    ).rejects.toSatisfy((error) => isThanksError(error, 'stale'));
  });
});

describe('readPastSeasons and readPastSeason', () => {
  test('give only thanks or archived seasons with an accepted application or a live Alumni role, null for anyone else', async () => {
    const person = await newPerson('Past');
    const stranger = await newPerson('Stranger');
    const accepted = await newSeason('thanks');
    const alumniOnly = await newSeason('archived');
    const notAccepted = await newSeason('thanks');
    const tooEarly = await newSeason('preparation');
    const endedAlumni = await newSeason('archived');
    const inactiveAlumni = await newSeason('archived');
    const revokedAlumni = await newSeason('archived');
    await admin(
      `insert into role_assignment (person_id, role, scope_type, season_id, active)
       values ($1, 'alumni', 'season', $2, false)`,
      [person, inactiveAlumni],
    );
    await admin(
      `insert into role_assignment (person_id, role, scope_type, season_id, starts_at, revoked_at)
       values ($1, 'alumni', 'season', $2, now() - interval '2 days', now() - interval '1 day')`,
      [person, revokedAlumni],
    );
    await apply(accepted, person, 'accepted');
    await giveRole(person, 'alumni', alumniOnly);
    await apply(notAccepted, person, 'submitted');
    await apply(tooEarly, person, 'accepted');
    await admin(
      `insert into role_assignment (person_id, role, scope_type, season_id, starts_at, ends_at)
       values ($1, 'alumni', 'season', $2, now() - interval '2 days', now() - interval '1 day')`,
      [person, endedAlumni],
    );

    const seasons = await asApp(own(person), (client) => readPastSeasons(client, person));
    expect(seasons.map((season) => season.id).toSorted()).toEqual(
      [accepted, alumniOnly].toSorted(),
    );
    expect(await asApp(own(stranger), (client) => readPastSeasons(client, stranger))).toEqual([]);

    const page = await asApp(own(person), (client) => readPastSeason(client, person, accepted));
    expect(page?.id).toBe(accepted);
    for (const other of [notAccepted, tooEarly, endedAlumni, inactiveAlumni, revokedAlumni]) {
      expect(
        await asApp(own(person), (client) => readPastSeason(client, person, other)),
      ).toBeNull();
    }
    expect(
      await asApp(own(stranger), (client) => readPastSeason(client, stranger, accepted)),
    ).toBeNull();
  });

  test('records an application read, for the list and for one season', async () => {
    const person = await newPerson('Reader');
    const season = await newSeason('thanks');
    await apply(season, person, 'accepted');
    const readsOf = async (): Promise<number> =>
      Number(
        await adminValue<string>(
          `select count(*)::text as value from data_access_event
            where subject = 'application' and filter->>'person_id' = $1`,
          [person],
        ),
      );

    await asApp(own(person), (client) => readPastSeasons(client, person));
    expect(await readsOf()).toBe(1);
    await asApp(own(person), (client) => readPastSeason(client, person, season));
    expect(await readsOf()).toBe(2);
    await asApp(own(person), (client) => readPastSeason(client, person, randomUUID()));
    expect(await readsOf()).toBe(3);
  });
});
