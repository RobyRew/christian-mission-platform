/**
 * The hardening reviews H2 and H3 on the money (docs/hardening.md, "Hardening review H2 and H3": P3-01.1,
 * P3-01.2, P3-01.3 and P3-04.1), each as a test of 0068_money_guards.sql and of the season package's money.
 * The seed gives the featured season's money: an advance handed by the season's Coordinator to the leader of
 * Example Village North and waiting for her, that leader's expenses (one submitted), and Example Hill with no
 * money and no leader. A question on one connection runs as the superuser, which writes what the question
 * needs outside any context, then becomes `app_rw` with a context written by hand as `withContext` writes it,
 * and is rolled back. A question of two transactions at once opens two connections, each its own context, and
 * a third that watches whether one waits for the other. Names are invented.
 */
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { readBudget } from '../../season/src/finance/budget.ts';
import { reviewExpense } from '../../season/src/finance/expenses.ts';
import { withClient } from '../src/client.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 90_000;

let database: MigratedDatabase;

interface Hand {
  person?: string;
  purpose?: string;
  permissions?: string[];
  seasons?: string[];
  teams?: string[];
}

/** A refusal, as the driver or the season package gives it. */
interface Refusal {
  code: string | undefined;
  constraint: string | undefined;
}

async function adminRows<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  const [row] = await adminRows<{ value: T }>(text, values);
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row.value;
}

/** Writes the context `hand` into the transaction open on `client`, as `withContext` writes one. */
async function writeContext(client: pg.Client, hand: Hand): Promise<void> {
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', '', true),
            set_config('platform.purpose', $2, true), set_config('platform.permissions', $3, true),
            set_config('platform.regions', '', true), set_config('platform.seasons', $4, true),
            set_config('platform.teams', $5, true), set_config('platform.reason', '', true),
            set_config('platform.conditions', '', true)`,
    [
      hand.person ?? '',
      hand.purpose ?? '',
      (hand.permissions ?? []).join(','),
      (hand.seasons ?? []).join(','),
      (hand.teams ?? []).join(','),
    ],
  );
}

/**
 * Runs `work` as `app_rw` (or as the superuser, when `role` is null) in the context `hand`, in one
 * transaction that is rolled back.
 */
async function inContext<T>(
  hand: Hand,
  work: (client: pg.Client) => Promise<T>,
  role: string | null = 'app_rw',
): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      if (role !== null) await client.query(`set local role ${role}`);
      await writeContext(client, hand);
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

/** A connection of its own with a transaction open as `app_rw` in the context `hand`. */
interface Open {
  client: pg.Client;
  pid: number;
  end(outcome: 'commit' | 'rollback'): Promise<void>;
}

async function openAs(hand: Hand): Promise<Open> {
  const client = new pg.Client({ connectionString: database.urls.admin });
  await client.connect();
  const { rows } = await client.query<{ pid: number }>('select pg_backend_pid() as pid');
  const pid = rows[0]?.pid;
  if (pid === undefined) throw new Error('No backend');
  await client.query('begin');
  await client.query('set local role app_rw');
  await writeContext(client, hand);
  return {
    client,
    pid,
    async end(outcome) {
      try {
        await client.query(outcome);
      } finally {
        await client.end();
      }
    },
  };
}

/**
 * Waits until `work` has ended or the backend `pid` waits for a lock, whichever comes first: the second
 * transaction of a race either waits for the first or, when nothing holds it, goes through at once.
 */
async function waitingOrDone(pid: number, done: () => boolean): Promise<'waiting' | 'done'> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (done()) return 'done';
    const [row] = await adminRows<{ waiting: boolean }>(
      `select coalesce(wait_event_type = 'Lock', false) as waiting from pg_stat_activity where pid = $1`,
      [pid],
    );
    if (row?.waiting === true) return 'waiting';
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('The second transaction neither waited nor ended');
}

/** Starts `work` and gives what it ends in, and whether it has ended yet. */
function started(work: Promise<unknown>): {
  outcome: Promise<Refusal | null>;
  done: () => boolean;
} {
  let ended = false;
  const outcome = refusalOf(work).finally(() => {
    ended = true;
  });
  return { outcome, done: () => ended };
}

let season: string;
let north: string;
let hill: string;
// The advance waiting for North's leader, its leader, and the Coordinator who handed it.
let advance: string;
let leader: string;
let coordinator: string;
// A submitted expense of North's leader.
let submitted: string;
// An accepted applicant of the season, placed here as Hill's leader.
let hillLeader: string;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });

  season = await adminValue<string>(
    `select id::text as value from season where slug = 'summer-camps-2027'`,
  );
  const teamNamed = (name: string): Promise<string> =>
    adminValue<string>(`select id::text as value from team where season_id = $1 and name = $2`, [
      season,
      name,
    ]);
  north = await teamNamed('Example Village North');
  hill = await teamNamed('Example Hill');
  [advance, leader, coordinator] = await adminRows<{ id: string; leader: string; by: string }>(
    `select id::text as id, leader_id::text as leader, handed_by::text as by from cash_advance
      where team_id = $1 and confirmed_at is null and voided_at is null order by recorded_at limit 1`,
    [north],
  ).then(([row]) => {
    if (row === undefined) throw new Error('The seed gives no waiting advance');
    return [row.id, row.leader, row.by];
  });
  submitted = await adminValue<string>(
    `select id::text as value from expense
      where team_id = $1 and author_id = $2 and state = 'submitted' and corrects is null
      order by created_at limit 1`,
    [north, leader],
  );
  hillLeader = await adminValue<string>(
    `select a.person_id::text as value from application a
      where a.season_id = $1 and a.status = 'accepted'
        and not exists (select from team_member m where m.season_id = $1 and m.person_id = a.person_id)
      order by a.person_id limit 1`,
    [season],
  );
  await adminRows(
    // Their team is open to them: a leader for whom it is a secret does nothing of its money.
    `insert into team_member (team_id, season_id, person_id, function, opened_at, opened_how)
     values ($1, $2, $3, 'leader', now(), 'pressed')`,
    [hill, season, hillLeader],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('P3-01.1: the leader confirms an advance handed to them, and nothing else', () => {
  test('the leader, in their own context, does not void it', async () => {
    const refusal = await inContext({ person: leader }, (client) =>
      refusalOf(
        client.query(
          `update cash_advance set voided_at = now(), version = version + 1 where id = $1 returning id`,
          [advance],
        ),
      ),
    );
    expect(refusal).toEqual({ code: '23514', constraint: 'cash_advance_self' });
  });

  test('the leader, in their own context, changes no other column of it', async () => {
    const refusal = await inContext({ person: leader }, (client) =>
      refusalOf(
        client.query(`update cash_advance set version = version + 7 where id = $1 returning id`, [
          advance,
        ]),
      ),
    );
    expect(refusal).toEqual({ code: '23514', constraint: 'cash_advance_guard' });
  });

  test('a void outside the reach of advances.record is refused, whoever wrote the statement', async () => {
    // The superuser passes every policy: the guard alone decides.
    const refusal = await inContext(
      { person: coordinator, purpose: 'money.view', seasons: [season] },
      (client) =>
        refusalOf(
          client.query(
            `update cash_advance set voided_at = now(), version = version + 1 where id = $1`,
            [advance],
          ),
        ),
      null,
    );
    expect(refusal).toEqual({ code: '23514', constraint: 'cash_advance_void_reach' });
  });

  test('the leader confirms it, and someone else who records advances voids it', async () => {
    const confirmed = await inContext({ person: leader }, async (client) => {
      const { rows } = await client.query<{ confirmed: boolean; version: number }>(
        `update cash_advance set confirmed_at = now(), version = version + 1 where id = $1
         returning confirmed_at is not null as confirmed, version`,
        [advance],
      );
      return rows;
    });
    expect(confirmed).toEqual([{ confirmed: true, version: 2 }]);

    const voided = await inContext(
      { person: coordinator, purpose: 'advances.record', seasons: [season] },
      async (client) => {
        const { rows } = await client.query<{ by: string; version: number }>(
          `update cash_advance set voided_at = now(), version = version + 1 where id = $1
           returning voided_by::text as by, version`,
          [advance],
        );
        return rows;
      },
    );
    expect(voided).toEqual([{ by: coordinator, version: 2 }]);
  });
});

describe('P3-01.2: a step of an expense compares its version under the row lock', () => {
  test(
    "a review against the version read is stale when the author's revision lands during it",
    async () => {
      const version = await adminValue<number>(
        `select version as value from expense where id = $1`,
        [submitted],
      );
      const author = await openAs({ person: leader, purpose: 'expenses.enter', teams: [north] });
      const reviewer = await openAs({
        person: coordinator,
        purpose: 'expenses.review',
        seasons: [season],
      });
      try {
        // The author's revision holds the expense's row until the author's transaction ends.
        await author.client.query(
          `insert into expense_revision (expense_id, number, amount_minor, currency, spent_on, category_id,
                                         merchant, document, paid_from, note)
           select expense_id, number + 1, amount_minor + 100, currency, spent_on, category_id, merchant,
                  document, paid_from, note
             from expense_revision where expense_id = $1 order by number desc limit 1`,
          [submitted],
        );
        const review = started(
          reviewExpense(reviewer.client, {
            expense: submitted,
            expected: version,
            decision: 'accepted',
            note: null,
          }),
        );
        await waitingOrDone(reviewer.pid, review.done);
        await author.end('commit');
        expect(await review.outcome).toEqual({ code: 'stale', constraint: undefined });
      } finally {
        await reviewer.end('rollback');
        await author.end('rollback').catch(() => undefined);
      }
      const state = await adminValue<string>(`select state as value from expense where id = $1`, [
        submitted,
      ]);
      expect(state).toBe('submitted');
    },
    LONG_TIMEOUT,
  );
});

describe('P3-01.3: a read of a budget is recorded', () => {
  test('readBudget writes a data_access_event for the season it read', async () => {
    const recorded = await inContext(
      { person: coordinator, purpose: 'money.view', seasons: [season] },
      async (client) => {
        const view = await readBudget(client, season);
        await client.query('reset role');
        const { rows } = await client.query<{ filter: unknown; rows: number }>(
          `select filter, row_count as rows from data_access_event
            where subject = 'budget' and kind = 'read' and actor_person = $1`,
          [coordinator],
        );
        return {
          rows,
          read: (view.budget === null ? 0 : 1) + view.lines.length + view.allocations.length,
        };
      },
    );
    expect(recorded.read).toBeGreaterThan(0);
    expect(recorded.rows).toEqual([{ filter: { season_id: season }, rows: recorded.read }]);
  });
});

describe("P3-04.1: a leader's confirmation and a write of the team's money take one lock of the team", () => {
  const confirmer = (): Hand => ({ person: hillLeader });
  const enterer = (): Hand => ({ person: hillLeader, purpose: 'expenses.enter', teams: [hill] });

  test(
    'an expense entered while the confirmation is under way waits for it, and is then refused',
    async () => {
      const confirming = await openAs(confirmer());
      const entering = await openAs(enterer());
      try {
        await confirming.client.query(`insert into team_reconciliation (team_id) values ($1)`, [
          hill,
        ]);
        const entry = started(
          entering.client.query(`insert into expense (season_id, team_id) values ($1, $2)`, [
            season,
            hill,
          ]),
        );
        await waitingOrDone(entering.pid, entry.done);
        await confirming.end('commit');
        expect(await entry.outcome).toEqual({ code: '23514', constraint: 'ledger_locked' });
      } finally {
        await entering.end('rollback');
        await confirming.end('rollback').catch(() => undefined);
      }
      const [held] = await adminRows<{ state: string; drafts: number }>(
        `select r.state, (select count(*)::int from expense e where e.team_id = r.team_id) as drafts
           from team_reconciliation r where r.team_id = $1`,
        [hill],
      );
      expect(held).toEqual({ state: 'confirmed', drafts: 0 });
    },
    LONG_TIMEOUT,
  );

  test(
    'a confirmation made while an expense is being entered waits for it, and is then refused',
    async () => {
      // The reconciliation of the test before is sent back, which opens the ledger again.
      await adminRows(
        `update team_reconciliation set state = 'returned', note = 'Example: count again' where team_id = $1`,
        [hill],
      );
      const entering = await openAs(enterer());
      const confirming = await openAs(confirmer());
      try {
        await entering.client.query(`insert into expense (season_id, team_id) values ($1, $2)`, [
          season,
          hill,
        ]);
        const confirmation = started(
          confirming.client.query(
            `update team_reconciliation set state = 'confirmed' where team_id = $1`,
            [hill],
          ),
        );
        await waitingOrDone(confirming.pid, confirmation.done);
        await entering.end('commit');
        expect(await confirmation.outcome).toEqual({
          code: '23514',
          constraint: 'reconciliation_pending',
        });
      } finally {
        await confirming.end('rollback');
        await entering.end('rollback').catch(() => undefined);
      }
      const [open] = await adminRows<{ state: string; drafts: number }>(
        `select r.state, (select count(*)::int from expense e where e.team_id = r.team_id) as drafts
           from team_reconciliation r where r.team_id = $1`,
        [hill],
      );
      expect(open).toEqual({ state: 'returned', drafts: 1 });
    },
    LONG_TIMEOUT,
  );
});
