/**
 * What a person sees of a team that is opened (docs/slices/P1-24.md, section 3): each rule of 0095_team_reveal.sql. The
 * place of a team is that of one's own open teams alone; a parent who agreed reads the village from the office's hour,
 * and nothing before it; the public site reads the day the office shows, and no other. Each test writes what it needs as
 * the superuser, becomes a service role with a context written by hand, and is rolled back. Names are invented.
 */
import { createHash } from 'node:crypto';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;

const SEASON = '5eed0002-0000-4000-8000-000000000001';
const NORTH = '5eed0203-0021-4000-8000-000000000001';
/** Of the seed, both accepted: one of the north team, and one with no team. */
const HELPER = '5eed0203-0001-4000-8000-000000000004';
const TEAMLESS = '5eed0203-0001-4000-8000-000000000009';
const LINK = createHash('sha256').update('an invented link').digest();

const CAME = { way: `'now'`, opens_at: `now() - interval '1 hour'`, version: '1' };
const AHEAD = { way: `'hour'`, opens_at: `now() + interval '2 days'` };

let database: MigratedDatabase;

/** One transaction as the superuser, rolled back. */
async function rolledBack<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

/** Becomes `role`, of the person or the system given. */
async function become(
  client: pg.Client,
  hand: { person?: string; system?: string; purpose?: string },
  role = 'app_rw',
): Promise<void> {
  await client.query('reset role');
  await client.query(`set local role ${role}`);
  await client.query(
    `select set_config('platform.at', now()::text, true), set_config('platform.person', $1, true),
            set_config('platform.system', $2, true), set_config('platform.purpose', $3, true),
            set_config('platform.permissions', '', true), set_config('platform.regions', '', true),
            set_config('platform.seasons', '', true), set_config('platform.teams', '', true),
            set_config('platform.reason', '', true), set_config('platform.conditions', '', true)`,
    [hand.person ?? '', hand.system ?? '', hand.purpose ?? ''],
  );
}

async function leave(client: pg.Client): Promise<void> {
  await client.query('reset role');
  await client.query(`select set_config('platform.at', '', true)`);
}

/** The season's opening, each value as SQL; nobody has opened a team. */
async function opening(client: pg.Client, set: Readonly<Record<string, string>>): Promise<void> {
  await leave(client);
  await client.query(
    `update team_member set opened_at = null, opened_how = null, notified_at = null where season_id = $1`,
    [SEASON],
  );
  await client.query('update team set opened_at = null, opened_by = null where season_id = $1', [
    SEASON,
  ]);
  await client.query('delete from team_opening where season_id = $1', [SEASON]);
  const names = Object.keys(set);
  if (names.length === 0) return;
  await client.query(
    `insert into team_opening (season_id, ${names.join(', ')}) values ($1, ${Object.values(set).join(', ')})`,
    [SEASON],
  );
}

async function press(client: pg.Client, person: string): Promise<void> {
  await become(client, { person });
  await client.query('select team_open_mine($1)', [SEASON]);
}

/** The person is under 18 and their parent agreed by the link `LINK`; the season has its last day ahead. */
async function agreed(client: pg.Client, person: string, outcome = 'given'): Promise<void> {
  await leave(client);
  await client.query('alter table season disable trigger user');
  await client.query(
    `update season set registration_opens_on = date '2020-01-01', registration_closes_on = date '2020-01-02', training_day = null,
            answers_on = null, contribution_due_on = null, travel_due_on = null, evaluation_day = null,
            starts_on = current_date + 20, ends_on = current_date + 30 where id = $1`,
    [SEASON],
  );
  await client.query('alter table season enable trigger user');
  await client.query('alter table application disable trigger user');
  const { rows } = await client.query(
    `update application set minor = true where person_id = $1 and season_id = $2 returning id::text as id`,
    [person, SEASON],
  );
  await client.query('alter table application enable trigger user');
  const [application] = rows as { id: string }[];
  await client.query('alter table consent disable trigger user');
  await client.query(
    `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by)
     select $1, $2, kind, 'text:consent.' || kind || '@0123456789abcdef', 'ro', true, 'guardian'
       from unnest(array['guardian_processing', 'guardian_rules']) kind`,
    [person, application?.id],
  );
  await client.query('alter table consent enable trigger user');
  await client.query(
    `insert into guardian_consent_request (application_id, created_by, token_hash, locale, used_at, outcome)
     values ($1, $2, $3, 'ro', now(), $4)`,
    [application?.id, person, LINK, outcome],
  );
}

interface Trip {
  given_name: string;
  village: string | null;
  opened: boolean;
}

async function tripOf(client: pg.Client, system = 'guardian-consent'): Promise<Trip | undefined> {
  await become(client, { system });
  const { rows } = await client.query(
    'select given_name, village, opened from guardian_village($1)',
    [LINK],
  );
  return (rows as Trip[])[0];
}

async function villageOf(client: pg.Client): Promise<string> {
  await leave(client);
  const { rows } = await client.query(
    'select l.name from team t join location l on l.id = t.location_id where t.id = $1',
    [NORTH],
  );
  return (rows as { name: string }[])[0]?.name ?? '';
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('the place of a team among those of its season (own_team_places)', () => {
  test('is read of one’s own open team alone, and of none before it is open', () =>
    rolledBack(async (client) => {
      const places = async (person: string): Promise<unknown[]> => {
        await become(client, { person });
        const { rows } = await client.query('select team::text, place from own_team_places()');
        return rows as unknown[];
      };
      await opening(client, CAME);
      expect(await places(HELPER)).toEqual([]);
      await press(client, HELPER);
      expect(await places(HELPER)).toEqual([{ team: NORTH, place: 0 }]);
      expect(await places(TEAMLESS)).toEqual([]);
    }));
});

describe('the village for a parent who agreed (guardian_village)', () => {
  test('stands from the office’s hour on, whether or not the child has opened their team', () =>
    rolledBack(async (client) => {
      const village = await villageOf(client);
      await agreed(client, HELPER);
      await opening(client, AHEAD);
      expect(await tripOf(client)).toMatchObject({ village: null, opened: false });
      await opening(client, CAME);
      expect(await tripOf(client)).toMatchObject({ village, opened: false });
      await press(client, HELPER);
      expect(await tripOf(client)).toMatchObject({ village, opened: true });
    }));

  test('says of somebody without a team what it says before the hour', () =>
    rolledBack(async (client) => {
      await agreed(client, TEAMLESS);
      await opening(client, AHEAD);
      const before = await tripOf(client);
      await opening(client, CAME);
      expect(before).toBeDefined();
      expect(await tripOf(client)).toEqual(before);
    }));

  test('answers nothing for a refusal, a consent taken back, another context and a season that is over', () =>
    rolledBack(async (client) => {
      await agreed(client, HELPER);
      await opening(client, CAME);
      expect(await tripOf(client)).toBeDefined();
      expect(await tripOf(client, 'team-opening')).toBeUndefined();

      await client.query('savepoint before');
      await leave(client);
      await client.query('alter table consent disable trigger user');
      await client.query(
        `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by, created_at)
         select person_id, application_id, kind, text_ref, locale, false, given_by, now() + interval '1 second'
           from consent where person_id = $1 and kind = 'guardian_processing' order by created_at desc limit 1`,
        [HELPER],
      );
      await client.query('alter table consent enable trigger user');
      expect(await tripOf(client)).toBeUndefined();
      await client.query('rollback to savepoint before');

      await leave(client);
      await client.query('alter table season disable trigger user');
      await client.query(
        'update season set starts_on = current_date - 9, ends_on = current_date - 2 where id = $1',
        [SEASON],
      );
      await client.query('alter table season enable trigger user');
      expect(await tripOf(client)).toBeUndefined();
    }));

  test('a link used to refuse answers nothing', () =>
    rolledBack(async (client) => {
      await agreed(client, HELPER, 'declined');
      await opening(client, CAME);
      expect(await tripOf(client)).toBeUndefined();
    }));
});

describe('the day on the public site (season_team_day)', () => {
  const dayOf = async (client: pg.Client): Promise<unknown> => {
    await become(client, {}, 'web_ro');
    const { rows } = await client.query(
      `select secret, opens_on is not null as said, (select count(*)::integer from information_schema.columns
         where table_name = 'season_team_day') as columns from season_team_day where season_id = $1`,
      [SEASON],
    );
    return (rows as unknown[])[0];
  };

  test('is the hour’s where the office shows it, and is not there while it does not', () =>
    rolledBack(async (client) => {
      await opening(client, {});
      expect(await dayOf(client)).toMatchObject({ secret: true, said: false });
      await opening(client, AHEAD);
      expect(await dayOf(client)).toMatchObject({ secret: true, said: false });
      await opening(client, { ...AHEAD, countdown: 'true' });
      expect(await dayOf(client)).toMatchObject({ secret: true, said: true });
      await opening(client, { ...AHEAD, countdown: 'true', participants: `'placed'` });
      expect(await dayOf(client)).toMatchObject({ secret: false, said: false });
    }));
});
