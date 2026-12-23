/**
 * P4-09, the export pack's table (0060_money_export_pack.sql, with the guard and policies as 0071 and 0073
 * last define them): what the insert writes, the waiting refusal, the moves of state, who removes, who
 * reads and updates, and the list of askers. Each rule is asserted together with the control beside it.
 * Rows are written as the superuser; each statement under test is sent as the role that would send it,
 * in a transaction that is rolled back. Names and addresses are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;
const FILE = 'exports/money/5eed0409-0000-4000-8000-0000000000aa.zip';

interface Hand {
  person?: string;
  system?: string;
  purpose?: string;
  permissions?: string[];
  seasons?: string[];
}

type Url = 'admin' | 'app' | 'worker';

interface Refusal {
  code: string | undefined;
  constraint: string | undefined;
}

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('A value the test relies on is missing.');
  return value;
}

let database: MigratedDatabase;

/** `work` in a transaction of the role `url` under the context `hand`, always rolled back. */
async function inTx<T>(
  url: Url,
  hand: Hand | null,
  work: (client: pg.ClientBase) => Promise<T>,
): Promise<T> {
  return withClient(database.urls[url], async (client) => {
    await client.query('begin');
    try {
      if (hand !== null) {
        await client.query(
          `select set_config('platform.at', now()::text, true),
                  set_config('platform.person', $1, true), set_config('platform.system', $2, true),
                  set_config('platform.purpose', $3, true), set_config('platform.permissions', $4, true),
                  set_config('platform.regions', '', true), set_config('platform.seasons', $5, true),
                  set_config('platform.teams', '', true), set_config('platform.reason', '', true),
                  set_config('platform.conditions', '', true)`,
          [
            hand.person ?? '',
            hand.system ?? '',
            hand.purpose ?? '',
            (hand.permissions ?? []).join(','),
            (hand.seasons ?? []).join(','),
          ],
        );
      }
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

/** The refusal `work` ends in, or null when it went through. */
async function refusalOf(work: Promise<unknown>): Promise<Refusal | null> {
  try {
    await work;
    return null;
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ value: T }>(text, values);
    return must(rows[0]).value;
  });
}

async function addPerson(givenName: string): Promise<string> {
  return adminValue<string>(
    `insert into person (given_name, family_name, source, locale)
     values ($1, 'Example', 'staff', 'en') returning id::text as value`,
    [givenName],
  );
}

async function addSeason(slug: string): Promise<string> {
  return adminValue<string>(
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on)
     values ($1, jsonb_build_object('en', 'Example Season'), 'mission', 'Europe/Bucharest', 'preparation',
             current_date - 10, current_date + 10, current_date + 60, current_date + 70)
     returning id::text as value`,
    [slug],
  );
}

/** A Treasurer of `season`: the role holds money.view and exports.money for the whole season. */
async function addTreasurer(person: string, season: string, granter: string): Promise<void> {
  await adminValue<string>(
    `insert into role_assignment (person_id, role, scope_type, season_id, granted_by)
     values ($1, 'treasurer', 'season', $2, $3) returning id::text as value`,
    [person, season, granter],
  );
}

/** A pack written as the superuser outside every context, which keeps what it is given. */
async function addPack(
  season: string,
  askedBy: string,
  extra: { expired?: boolean; state?: string } = {},
): Promise<string> {
  const state = extra.state ?? 'asked';
  return adminValue<string>(
    `insert into money_export_pack (season_id, asked_by, expires_at, name, manifest, photos, state, started_at)
     values ($1, $2, now() + ($3 || ' days')::interval, 'money-example.zip', '{"entries": []}', 0, $4,
             case when $4 = 'asked' then null else now() end)
     returning id::text as value`,
    [season, askedBy, extra.expired === true ? '-1' : '7', state],
  );
}

function treasurerHand(person: string, season: string): Hand {
  return { person, purpose: 'exports.money', permissions: [], seasons: [season] };
}

const MANIFEST = '{"entries": []}';

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('the insert and the refusal of a second waiting pack', () => {
  test(
    'an insert sets who asked, when, the expiry and the state whatever it is given; a second waiting pack of the person and season is refused, one of another person or after the first ended is not',
    async () => {
      const season = await addSeason('example-p409-insert');
      const asker = await addPerson('Toma');
      const other = await addPerson('Dana');
      const insert = (client: pg.ClientBase, given: string) =>
        client.query(
          `insert into money_export_pack (season_id, asked_by, asked_at, expires_at, state, name, manifest,
                                          photos, started_at, file, size, missing)
           values ($1, $2, '2001-01-01', now() + interval '3000 days', 'making', 'money-example.zip', $3, 0,
                   now(), 'exports/money/5eed0409-0000-4000-8000-0000000000aa.zip', 99, 0)`,
          [season, given, MANIFEST],
        );
      const written = await inTx('admin', { person: asker }, async (client) => {
        await insert(client, other);
        const { rows } = await client.query<{
          by_asker: boolean;
          asked_now: boolean;
          expires_in_seven: boolean;
          state: string;
          cleared: boolean;
        }>(
          `select asked_by = $2 as by_asker, asked_at = now() as asked_now,
                  expires_at = now() + interval '7 days' as expires_in_seven, state,
                  started_at is null and file is null and size is null and missing is null as cleared
             from money_export_pack where season_id = $1`,
          [season, asker],
        );
        return rows;
      });
      expect(written).toEqual([
        { by_asker: true, asked_now: true, expires_in_seven: true, state: 'asked', cleared: true },
      ]);

      const waiting = await inTx('admin', { person: asker }, async (client) => {
        await insert(client, asker);
        const second = await refusalOf(
          client.query('savepoint again').then(() => insert(client, asker)),
        );
        await client.query('rollback to savepoint again');
        // The control: another person asks the same season while the first waits.
        await client.query("select set_config('platform.person', $1, true)", [other]);
        const another = await refusalOf(insert(client, other));
        return { second, another };
      });
      expect(waiting.second).toEqual({ code: '23514', constraint: 'money_pack_waiting' });
      expect(waiting.another).toBeNull();

      // The control: once the first pack is over, the same person asks again.
      const afterEnd = await inTx('admin', { person: asker }, async (client) => {
        await insert(client, asker);
        await client.query(
          `update money_export_pack set state = 'failed' where season_id = $1 and asked_by = $2`,
          [season, asker],
        );
        return refusalOf(insert(client, asker));
      });
      expect(afterEnd).toBeNull();
    },
    LONG_TIMEOUT,
  );
});

describe('the moves of state and what was asked', () => {
  test(
    'only the asker moves a pack, only asked to making or failed and making to making, ready or failed; the asked columns never change',
    async () => {
      const season = await addSeason('example-p409-moves');
      const asker = await addPerson('Toma');
      const other = await addPerson('Dana');
      const granter = await addPerson('Greta');
      await addTreasurer(asker, season, granter);
      const asked = await addPack(season, asker);
      const seasonB = await addSeason('example-p409-moves-b');
      const making = await addPack(seasonB, asker, { state: 'making' });
      const hand = { ...treasurerHand(asker, season), seasons: [season, seasonB] };
      const move = (url: Url, who: Hand, id: string, set: string) =>
        refusalOf(
          inTx(url, who, (client) =>
            client.query(`update money_export_pack set ${set} where id = $1`, [id]),
          ),
        );
      const stateRefused = { code: '23514', constraint: 'money_pack_state' };
      const guardRefused = { code: '23514', constraint: 'money_pack_guard' };
      const ready = `state = 'ready', file = '${FILE}', size = 99, missing = 0`;

      // asked goes to making and to failed, and no further.
      expect(await move('worker', hand, asked, `state = 'making'`)).toBeNull();
      expect(await move('worker', hand, asked, `state = 'failed'`)).toBeNull();
      expect(await move('admin', hand, asked, ready)).toEqual(stateRefused);
      // making goes to making, ready and failed.
      expect(await move('worker', hand, making, `state = 'making'`)).toBeNull();
      expect(await move('worker', hand, making, ready)).toBeNull();
      expect(await move('worker', hand, making, `state = 'failed'`)).toBeNull();
      // Nothing goes back to asked, and a pack made or failed does not move again.
      expect(await move('admin', hand, making, `state = 'asked'`)).toEqual(stateRefused);
      const ended = await inTx('admin', hand, async (client) => {
        await client.query(`update money_export_pack set state = 'failed' where id = $1`, [making]);
        return refusalOf(
          client.query(`update money_export_pack set state = 'making' where id = $1`, [making]),
        );
      });
      expect(ended).toEqual(stateRefused);
      // A person who did not ask it moves nothing, where the policy does not hide the row first.
      expect(await move('admin', { ...hand, person: other }, asked, `state = 'making'`)).toEqual(
        stateRefused,
      );
      // What was asked does not change, in any state.
      for (const set of [
        `name = 'other-example.zip'`,
        `photos = 1`,
        `manifest = '{}'`,
        `filter = '{"a": "b"}'`,
        `asked_by = '${other}'`,
        `expires_at = now() + interval '1 day'`,
      ]) {
        expect([set, await move('admin', hand, asked, `state = 'making', ${set}`)]).toEqual([
          set,
          guardRefused,
        ]);
      }
    },
    LONG_TIMEOUT,
  );
});

describe('who removes a pack', () => {
  test(
    'only the retention context removes, and only a pack past its day; a truncate is refused',
    async () => {
      const season = await addSeason('example-p409-remove');
      const asker = await addPerson('Toma');
      const past = await addPack(season, asker, { expired: true, state: 'failed' });
      const future = await addPack(season, asker);
      const remove = (url: Url, who: Hand | null, id: string) =>
        inTx(url, who, async (client) => {
          const result = await client.query('delete from money_export_pack where id = $1', [id]);
          return result.rowCount;
        });
      const retention: Hand = { system: 'retention' };

      // The job under retention removes the expired pack, and the one not yet expired stays.
      expect(await remove('worker', retention, past)).toBe(1);
      expect(await remove('worker', retention, future)).toBe(0);
      // Any other context of the worker finds the expired row hidden and removes nothing.
      expect(await remove('worker', treasurerHand(asker, season), past)).toBe(0);
      // A context other than retention that does reach the row is refused by the guard.
      expect(await refusalOf(remove('admin', treasurerHand(asker, season), past))).toEqual({
        code: '23514',
        constraint: 'money_pack_guard',
      });
      expect(await refusalOf(remove('admin', retention, past))).toBeNull();
      // The truncate is refused, outside a context and in one.
      for (const who of [null, retention]) {
        expect(
          await refusalOf(
            inTx('admin', who, (client) => client.query('truncate money_export_pack')),
          ),
        ).toEqual({ code: '23514', constraint: 'money_pack_guard' });
      }
    },
    LONG_TIMEOUT,
  );
});

describe('who reads and who moves a pack', () => {
  test(
    'app_rw reads a season’s packs under exports.money reaching it and never the manifest; a person with money.view for a team alone reads none',
    async () => {
      const season = await addSeason('example-p409-read');
      const otherSeason = await addSeason('example-p409-read-b');
      const asker = await addPerson('Toma');
      const nadia = await addPerson('Nadia');
      const granter = await addPerson('Greta');
      await addTreasurer(asker, season, granter);
      const location = await adminValue<string>(
        `insert into location (name) values ('Example place') returning id::text as value`,
      );
      const team = await adminValue<string>(
        `insert into team (season_id, location_id, name) values ($1, $2, 'Example Team')
         returning id::text as value`,
        [season, location],
      );
      await adminValue<string>(
        `insert into role_assignment (person_id, role, scope_type, team_id, granted_by)
         values ($1, 'team_leader', 'team', $2, $3) returning id::text as value`,
        [nadia, team, granter],
      );
      const pack = await addPack(season, asker);
      const read = (who: Hand) =>
        inTx('app', who, async (client) => {
          const { rows } = await client.query<{ id: string }>(
            'select id::text as id from money_export_pack where season_id = $1',
            [season],
          );
          return rows.map((row) => row.id);
        });

      expect(await read(treasurerHand(asker, season))).toEqual([pack]);
      // Without the purpose, or with the season out of reach, the pack is not read.
      expect(await read({ ...treasurerHand(asker, season), purpose: 'money.view' })).toEqual([]);
      expect(await read(treasurerHand(asker, otherSeason))).toEqual([]);
      // Nadia reaches the season for exports.money in her context, and her money.view is her team's.
      expect(await read(treasurerHand(nadia, season))).toEqual([]);
      // The manifest column is not granted to the role.
      const manifest = await refusalOf(
        inTx('app', treasurerHand(asker, season), (client) =>
          client.query('select manifest from money_export_pack'),
        ),
      );
      expect(manifest?.code).toBe('42501');
    },
    LONG_TIMEOUT,
  );

  test(
    'worker_rw reads and updates a pack only as its asker under exports.money',
    async () => {
      const season = await addSeason('example-p409-job');
      const asker = await addPerson('Toma');
      const other = await addPerson('Dana');
      const pack = await addPack(season, asker);
      const read = (who: Hand) =>
        inTx('worker', who, async (client) => {
          const { rows } = await client.query<{ id: string }>(
            'select id::text as id from money_export_pack where season_id = $1',
            [season],
          );
          return rows.map((row) => row.id);
        });
      const begin = (who: Hand) =>
        inTx('worker', who, async (client) => {
          const result = await client.query(
            `update money_export_pack set state = 'making' where id = $1`,
            [pack],
          );
          return result.rowCount;
        });

      expect(await read(treasurerHand(asker, season))).toEqual([pack]);
      expect(await begin(treasurerHand(asker, season))).toBe(1);
      // Another person under exports.money for the same season, and the asker without the purpose or the
      // season, see and move nothing.
      expect(await read(treasurerHand(other, season))).toEqual([]);
      expect(await begin(treasurerHand(other, season))).toBe(0);
      expect(await read({ ...treasurerHand(asker, season), purpose: 'money.view' })).toEqual([]);
      expect(await begin({ ...treasurerHand(asker, season), purpose: 'money.view' })).toBe(0);
      expect(await read({ ...treasurerHand(asker, season), seasons: [] })).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

describe('the askers of a season’s packs', () => {
  test(
    'money_export_pack_askers gives names only for packs within exports.money reach',
    async () => {
      const season = await addSeason('example-p409-askers');
      const otherSeason = await addSeason('example-p409-askers-b');
      const asker = await addPerson('Toma');
      const granter = await addPerson('Greta');
      await addTreasurer(asker, season, granter);
      await addTreasurer(asker, otherSeason, granter);
      await addPack(season, asker);
      await addPack(otherSeason, asker);
      const askers = (who: Hand, asked: string) =>
        inTx('app', who, async (client) => {
          const { rows } = await client.query<{ person_id: string; given_name: string }>(
            'select person_id::text as person_id, given_name from money_export_pack_askers($1)',
            [asked],
          );
          return rows;
        });

      expect(await askers(treasurerHand(asker, season), season)).toEqual([
        { person_id: asker, given_name: 'Toma' },
      ]);
      // Reach is of the season in the context, whatever season is asked about.
      expect(await askers(treasurerHand(asker, season), otherSeason)).toEqual([]);
      expect(
        await askers({ ...treasurerHand(asker, season), purpose: 'money.view' }, season),
      ).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});
