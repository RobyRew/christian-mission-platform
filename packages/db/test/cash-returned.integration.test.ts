/**
 * The cash that came back from a team (0097_cash_returned.sql; docs/slices/P1-22.md, "What the database has to learn",
 * item 7): who received it and on which day are written by the move that closes the team, by whoever hands cash out in
 * the season and never by its leader, and never change. Each refusal is asked beside the same call that goes through.
 *
 * A question runs in one transaction that is rolled back, as in rules-p3-04.integration.test.ts: the superuser writes
 * what it needs outside every context, then the transaction is `app_rw` in a context written by hand. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 90_000;
const BACK = [
  { currency: 'EUR', handed: 5000, advance: 5000, own: 0, other: 0, balance: 0 },
  { currency: 'MDL', handed: 100_000, advance: 19_500, own: 3000, other: 0, balance: 77_500 },
];
/** The team's own money passed its cash: nothing comes back. */
const OWED = [
  { currency: 'MDL', handed: 1000, advance: 1000, own: 3000, other: 0, balance: -3000 },
];

let database: MigratedDatabase;
let season: string;
let hill: string;
let leader: string;
let closer: string;
let receiver: string;
let stranger: string;
let suspended: string;

async function rows<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  const [found] = await rows<{ season: string; hill: string }>(
    `select s.id::text as season, t.id::text as hill
       from season s join team t on t.season_id = s.id and t.name = 'Example Hill'
      where s.slug = 'summer-camps-2027'`,
  );
  if (found === undefined) throw new Error('The seed gives no season or no Example Hill');
  ({ season, hill } = found);
  const free = await rows<{ id: string }>(
    `select a.person_id::text as id from application a
      where a.season_id = $1 and a.status = 'accepted'
        and not exists (select from team_member m where m.season_id = $1 and m.person_id = a.person_id)
        and not exists (select from role_assignment r join role_permission p on p.role = r.role
                         where r.person_id = a.person_id and p.permission = 'advances.record')
      order by a.person_id limit 5`,
    [season],
  );
  const [one, two, three, four, five] = free.map((row) => row.id);
  if (!one || !two || !three || !four || !five) {
    throw new Error('The seed gives fewer than five free accepted applicants');
  }
  [leader, closer, receiver, stranger, suspended] = [one, two, three, four, five];
  await rows(
    `insert into team_member (team_id, season_id, person_id, function, opened_at, opened_how)
     values ($1, $2, $3, 'leader', now(), 'pressed')`,
    [hill, season, leader],
  );
  // Whoever leads, receives and is suspended hold the role that hands cash out, so that only the rule in question refuses.
  await rows(
    `insert into role_assignment (person_id, role, scope_type, season_id)
     select unnest($1::uuid[]), 'treasurer', 'season', $2`,
    [[leader, receiver, suspended], season],
  );
  await rows(`update person set suspended_at = now(), suspended_by = $2 where id = $1`, [
    suspended,
    closer,
  ]);
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

/** Example Hill with cash handed over on 1 July and a reconciliation of `figures` in `state`, closed by nobody yet. */
async function held(client: pg.Client, figures: object[], state: string): Promise<void> {
  await client.query(
    `insert into cash_advance
       (season_id, team_id, leader_id, amount_minor, currency, handed_on, handed_by, confirmed_at)
     values ($1, $2, $3, 100000, 'MDL', '2026-07-01', $4, now())`,
    [season, hill, leader, receiver],
  );
  await client.query(
    `insert into team_reconciliation (team_id, season_id, state, figures, confirmed_by)
     values ($1, $2, $3, $4, $5)`,
    [hill, season, state, JSON.stringify(figures), leader],
  );
}

/**
 * Runs `work` as `app_rw` in the context of the closer, after `held` and `before`, in a transaction that is rolled back.
 */
async function asCloser<T>(
  figures: object[],
  work: (client: pg.Client) => Promise<T>,
  state = 'reviewed',
  permissions = 'reconciliation.close,expenses.review',
  before: (client: pg.Client) => Promise<unknown> = () => Promise.resolve(),
): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      await held(client, figures, state);
      await before(client);
      await client.query('set local role app_rw');
      await client.query(
        `select set_config('platform.at', now()::text, true), set_config('platform.person', $1, true),
                set_config('platform.system', '', true), set_config('platform.purpose', '', true),
                set_config('platform.permissions', $2, true), set_config('platform.regions', '', true),
                set_config('platform.seasons', '', true), set_config('platform.teams', '', true),
                set_config('platform.reason', '', true), set_config('platform.conditions', '', true)`,
        [closer, permissions],
      );
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

/** The constraint a move of the reconciliation is refused by, or null when it went through. */
async function moved(
  client: pg.Client,
  to: string,
  by: string | null,
  on: string | null,
): Promise<string | null> {
  await client.query('savepoint attempt');
  try {
    await client.query(
      `update team_reconciliation
          set state = $2, note = case when $2 = 'returned' then 'Example: count again' end,
              cash_received_by = $3, cash_received_on = $4
        where team_id = $1`,
      [hill, to, by, on],
    );
    return null;
  } catch (error) {
    await client.query('rollback to savepoint attempt');
    const { constraint } = error as { constraint?: string };
    if (constraint === undefined) throw error;
    return constraint;
  }
}

describe('a team that gives cash back is closed with who received it and on which day', () => {
  test('both are kept as they were written, beside who closed the team', async () => {
    const kept = await asCloser(BACK, async (client) => {
      expect(await moved(client, 'closed', receiver, '2026-07-20')).toBeNull();
      const found = await client.query(
        `select state, closed_by::text, cash_received_by::text, cash_received_on::text
           from team_reconciliation where team_id = $1`,
        [hill],
      );
      return found.rows as unknown[];
    });
    expect(kept).toEqual([
      {
        state: 'closed',
        closed_by: closer,
        cash_received_by: receiver,
        cash_received_on: '2026-07-20',
      },
    ]);
  });

  test('without either of them it is not closed', async () => {
    await asCloser(BACK, async (client) => {
      for (const [by, on] of [
        [null, null],
        [receiver, null],
        [null, '2026-07-20'],
      ] as const) {
        expect(await moved(client, 'closed', by, on)).toBe('reconciliation_cash');
      }
    });
  });

  test('a team that gives nothing back is closed with neither', async () => {
    await asCloser(OWED, async (client) => {
      expect(await moved(client, 'closed', receiver, '2026-07-20')).toBe('reconciliation_cash');
      expect(await moved(client, 'closed', null, null)).toBeNull();
    });
  });

  test('afterwards neither of them changes, nor does the state', async () => {
    await asCloser(BACK, async (client) => {
      expect(await moved(client, 'closed', receiver, '2026-07-20')).toBeNull();
      expect(await moved(client, 'closed', closer, '2026-07-21')).toBe('reconciliation_state');
      expect(await moved(client, 'returned', null, null)).toBe('reconciliation_state');
    });
  });

  test('a review and a send back say nothing of the cash', async () => {
    await asCloser(
      BACK,
      async (client) => {
        for (const to of ['reviewed', 'returned']) {
          expect(await moved(client, to, receiver, '2026-07-20')).toBe('team_reconciliation_guard');
        }
        expect(await moved(client, 'reviewed', null, null)).toBeNull();
      },
      'confirmed',
    );
  });
});

describe('who may receive it, and when', () => {
  test('somebody who hands cash out in the season: not a stranger to it, not a suspended person, not the leader', async () => {
    await asCloser(BACK, async (client) => {
      expect(await moved(client, 'closed', stranger, '2026-07-20')).toBe('reconciliation_cash_by');
      expect(await moved(client, 'closed', suspended, '2026-07-20')).toBe('reconciliation_cash_by');
      expect(await moved(client, 'closed', leader, '2026-07-20')).toBe('reconciliation_cash_self');
    });
  });

  /** What the receiver is refused by once `steps` were written about them and the team. */
  const refusedAfter = (...steps: string[]): Promise<string | null> =>
    asCloser(
      BACK,
      (client) => moved(client, 'closed', receiver, '2026-07-20'),
      'reviewed',
      'reconciliation.close,expenses.review',
      async (client) => {
        for (const step of steps) await client.query(step, [hill, receiver]);
      },
    );

  test('nobody the team’s cash was handed to, who leads it no more, nor whoever confirmed its sum', async () => {
    const led = `insert into team_member (team_id, season_id, person_id, function, opened_at, opened_how)
                 select t.id, t.season_id, $2, 'leader', now(), 'pressed' from team t where t.id = $1`;
    const left = `delete from team_member where team_id = $1 and person_id = $2`;
    const handed = (confirmed: string) => `insert into cash_advance
                      (season_id, team_id, leader_id, amount_minor, currency, handed_on, handed_by, confirmed_at)
                    select m.season_id, m.team_id, $2, 1000, 'MDL', '2026-07-02', m.person_id, ${confirmed} from team_member m
                     where m.team_id = $1 and m.person_id <> $2 and m.function = 'leader' limit 1`;
    const undone = `update cash_advance set voided_at = now(), voided_by = $2 where team_id = $1 and leader_id = $2`;
    expect(await refusedAfter(led, left)).toBeNull();
    expect(await refusedAfter(led, handed('now()'), left)).toBe('reconciliation_cash_self');
    // A line recorded by mistake handed them nothing.
    expect(await refusedAfter(led, handed('null'), undone, left)).toBeNull();
    expect(
      await refusedAfter(`update team_reconciliation set confirmed_by = $2 where team_id = $1`),
    ).toBe('reconciliation_cash_self');
  });

  test('on a day between the first cash handed over and today', async () => {
    await asCloser(BACK, async (client) => {
      const { rows: days } = await client.query<{ later: string }>(
        `select (current_date + 2)::text as later`,
      );
      expect(await moved(client, 'closed', receiver, '2026-06-30')).toBe('reconciliation_cash_on');
      expect(await moved(client, 'closed', receiver, days[0]?.later ?? '')).toBe(
        'reconciliation_cash_on',
      );
      expect(await moved(client, 'closed', receiver, '2026-07-01')).toBeNull();
    });
  });

  test('money_receivers names them to whoever closes, and to nobody else', async () => {
    const list = async (client: pg.Client): Promise<string[]> =>
      (
        await client.query<{ person: string }>(
          `select person::text as person from money_receivers($1)`,
          [season],
        )
      ).rows.map((row) => row.person);
    const named = await asCloser(BACK, list);
    expect(named).toContain(receiver);
    expect(named).not.toContain(stranger);
    expect(named).not.toContain(suspended);
    expect(await asCloser(BACK, list, 'reviewed', 'expenses.review,money.view')).toEqual([]);
  });
});

test('money_names has whoever closed the team and received its cash, for a reader of the season’s money', async () => {
  const names = await asCloser(
    BACK,
    async (client) => {
      expect(await moved(client, 'closed', receiver, '2026-07-20')).toBeNull();
      return (
        await client.query<{ person: string }>(
          `select person::text as person from money_names($1)`,
          [season],
        )
      ).rows.map((row) => row.person);
    },
    'reviewed',
    'reconciliation.close,money.view',
  );
  expect(names).toEqual(expect.arrayContaining([closer, receiver, leader]));
});
