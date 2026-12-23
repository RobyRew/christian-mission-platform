/**
 * The rules of P3-01 that live in the database (docs/hardening.md, "The rules their builders named", P3-01):
 * the guards, policies and functions of 0048_finance.sql as the later migrations leave them, each written from
 * its sentence. A question runs on one connection as `app_rw` (or as the superuser, where the sentence is about
 * what the database holds whoever wrote the statement) in a context written by hand as `withContext` writes it,
 * inside a transaction that is rolled back. The seed gives the featured season with its budget, the allocations
 * of three teams and of the pot, the expenses of Example Village North and Example Riverside, and the advances
 * of both leaders. Each refusal is read beside the same call by someone allowed, which goes through. Names are
 * invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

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
  conditions?: string[];
  system?: string;
}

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

async function writeContext(client: pg.Client, hand: Hand): Promise<void> {
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', $6, true),
            set_config('platform.purpose', $2, true), set_config('platform.permissions', $3, true),
            set_config('platform.regions', '', true), set_config('platform.seasons', $4, true),
            set_config('platform.teams', $5, true), set_config('platform.reason', '', true),
            set_config('platform.conditions', $7, true)`,
    [
      hand.person ?? '',
      hand.purpose ?? '',
      (hand.permissions ?? []).join(','),
      (hand.seasons ?? []).join(','),
      (hand.teams ?? []).join(','),
      hand.system ?? '',
      (hand.conditions ?? []).join(','),
    ],
  );
}

/** Runs `work` as `app_rw` (the superuser when `role` is null) in the context `hand`, rolled back at the end. */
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

/** Like `inContext`, on a connection that logs in as `app_rw` itself, as the app's pool does. */
async function inAppSession<T>(hand: Hand, work: (client: pg.Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, async (client) => {
    await client.query('begin');
    try {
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

/** Like `refusalOf`, for a transaction that goes on after a refusal: the attempt runs under a savepoint. */
async function attempt(client: pg.Client, work: () => Promise<unknown>): Promise<Refusal | null> {
  await client.query('savepoint attempt');
  const refusal = await refusalOf(work());
  await client.query(
    refusal === null ? 'release savepoint attempt' : 'rollback to savepoint attempt',
  );
  return refusal;
}

async function rowsOf<T extends object>(
  client: pg.Client,
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  return (await client.query(text, values)).rows as T[];
}

const FOOD = 'ca7e0000-0000-4000-8000-000000000001';
const TRANSPORT = 'ca7e0000-0000-4000-8000-000000000002';
// Hidden by the seed for the featured season.
const HEALTH = 'ca7e0000-0000-4000-8000-000000000008';

let season: string;
let archived: string;
let north: string;
let riverside: string;
let hill: string;
let leader: string;
let riversideLeader: string;
let coordinator: string;
let director: string;
let treasurer: string;
let bystander: string;
// Expenses of Example Village North by state, the author of all of them being its leader.
let draft: string;
let submitted: string;
let queried: string;
let accepted: string;
let riversideAccepted: string;
let advance: string;
// An accepted applicant of the season placed in no team.
let unplaced: string;
// Who handed the waiting advance.
let hander: string;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  season = await adminValue<string>(
    `select id::text as value from season where slug = 'summer-camps-2027'`,
  );
  archived = await adminValue<string>(
    `select id::text as value from season where state = 'archived' limit 1`,
  );
  const teamNamed = (name: string): Promise<string> =>
    adminValue<string>(`select id::text as value from team where season_id = $1 and name = $2`, [
      season,
      name,
    ]);
  north = await teamNamed('Example Village North');
  riverside = await teamNamed('Example Riverside');
  hill = await teamNamed('Example Hill');
  const leaderOf = (team: string): Promise<string> =>
    adminValue<string>(
      `select person_id::text as value from team_member where team_id = $1 and function = 'leader'`,
      [team],
    );
  leader = await leaderOf(north);
  riversideLeader = await leaderOf(riverside);
  const holderOf = (role: string): Promise<string> =>
    adminValue<string>(
      `select person_id::text as value from role_assignment
        where role = $1 and active and revoked_at is null order by person_id limit 1`,
      [role],
    );
  coordinator = await holderOf('coordinator');
  director = await holderOf('director');
  treasurer = await holderOf('treasurer');
  // An applicant: a person of the season who leads no team and holds no money role.
  bystander = await holderOf('applicant');
  const expenseIn = (state: string): Promise<string> =>
    adminValue<string>(
      `select id::text as value from expense
        where team_id = $1 and state = $2 and corrects is null order by created_at, id limit 1`,
      [north, state],
    );
  draft = await expenseIn('draft');
  submitted = await expenseIn('submitted');
  queried = await expenseIn('queried');
  accepted = await expenseIn('accepted');
  riversideAccepted = await adminValue<string>(
    `select id::text as value from expense where team_id = $1 and state = 'accepted' limit 1`,
    [riverside],
  );
  advance = await adminValue<string>(
    `select id::text as value from cash_advance
      where team_id = $1 and confirmed_at is null and voided_at is null limit 1`,
    [north],
  );
  unplaced = await adminValue<string>(
    `select a.person_id::text as value from application a
      where a.season_id = $1 and a.status = 'accepted'
        and not exists (select from team_member m where m.season_id = $1 and m.person_id = a.person_id)
      order by a.person_id limit 1`,
    [season],
  );
  hander = await adminValue<string>(
    `select handed_by::text as value from cash_advance where id = $1`,
    [advance],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

/** The context of the organisation's budget setter. */
function budgetSetter(): Hand {
  return { person: director, permissions: ['budgets.set'] };
}

/** The context of North's leader entering expenses. */
function leaderEnters(): Hand {
  return { person: leader, purpose: 'expenses.enter', teams: [north] };
}

const REVISION = `insert into expense_revision (expense_id, number, amount_minor, currency, spent_on,
                    category_id, merchant, document, paid_from, note)
                  values ($1, $2, $3, $4, current_date, $5, 'Example Shop', 'invoice', 'own', null)`;

async function lastNumber(client: pg.Client, expense: string): Promise<number> {
  const [row] = await rowsOf<{ last: number }>(
    client,
    `select max(number)::integer as last from expense_revision where expense_id = $1`,
    [expense],
  );
  if (row === undefined) throw new Error('No revision');
  return row.last;
}

describe('P3-01: allocations and the budget', () => {
  test('allocations passing the budget are refused without a reason, and the reason is cleared when within', async () => {
    const over = await inContext(budgetSetter(), (client) =>
      refusalOf(
        client.query(
          `update allocation set amount_minor = 350001 where season_id = $1 and team_id = $2`,
          [season, hill],
        ),
      ),
    );
    expect(over).toEqual({ code: '23514', constraint: 'allocation_over' });

    await inContext(budgetSetter(), async (client) => {
      // The control: the same allocation up to the total goes through, and with a reason it may pass it.
      const exact = await client.query(
        `update allocation set amount_minor = 350000 where season_id = $1 and team_id = $2`,
        [season, hill],
      );
      expect(exact.rowCount).toBe(1);
      const [passed] = await rowsOf<{ reason: string | null }>(
        client,
        `update allocation set amount_minor = 400000, reason = 'Example reason'
          where season_id = $1 and team_id = $2 returning reason`,
        [season, hill],
      );
      expect(passed?.reason).toBe('Example reason');
      const [within] = await rowsOf<{ reason: string | null }>(
        client,
        `update allocation set amount_minor = 100000, reason = 'Kept by mistake'
          where season_id = $1 and team_id = $2 returning reason`,
        [season, hill],
      );
      expect(within?.reason).toBeNull();
    });
  });

  test('a total below the allocations needs a reason, and a currency changes only with no allocations or lines', async () => {
    const under = await inContext(budgetSetter(), (client) =>
      refusalOf(
        client.query(`update budget set total_minor = 1099999 where season_id = $1`, [season]),
      ),
    );
    expect(under).toEqual({ code: '23514', constraint: 'budget_under' });

    await inContext(budgetSetter(), async (client) => {
      const equal = await client.query(
        `update budget set total_minor = 1100000 where season_id = $1`,
        [season],
      );
      expect(equal.rowCount).toBe(1);
      const [reasoned] = await rowsOf<{ reason: string | null }>(
        client,
        `update budget set total_minor = 1000000, reason = 'Example reason' where season_id = $1
          returning reason`,
        [season],
      );
      expect(reasoned?.reason).toBe('Example reason');
      const [cleared] = await rowsOf<{ reason: string | null }>(
        client,
        `update budget set total_minor = 1300000, reason = 'Kept by mistake' where season_id = $1
          returning reason`,
        [season],
      );
      expect(cleared?.reason).toBeNull();
    });

    const currency = await inContext(budgetSetter(), (client) =>
      refusalOf(client.query(`update budget set currency = 'EUR' where season_id = $1`, [season])),
    );
    expect(currency).toEqual({ code: '23514', constraint: 'budget_currency' });

    // A line alone holds the currency too.
    await inContext(
      budgetSetter(),
      async (client) => {
        await client.query(`delete from budget_line where season_id = $1`, [season]);
        await client.query(`delete from allocation where season_id = $1`, [season]);
        await client.query(
          `insert into budget_line (season_id, category_id, amount_minor, set_by) values ($1, $2, 1000, $3)`,
          [season, FOOD, director],
        );
        const refusal = await refusalOf(
          client.query(`update budget set currency = 'EUR' where season_id = $1`, [season]),
        );
        expect(refusal).toEqual({ code: '23514', constraint: 'budget_currency' });
      },
      null,
    );

    // The control: with the allocations and the lines taken away, the currency changes.
    await inContext(
      budgetSetter(),
      async (client) => {
        await client.query(`delete from budget_line where season_id = $1`, [season]);
        await client.query(`delete from allocation where season_id = $1`, [season]);
        const changed = await client.query(
          `update budget set currency = 'EUR' where season_id = $1 returning currency`,
          [season],
        );
        expect(changed.rows).toEqual([{ currency: 'EUR' }]);
      },
      null,
    );
  });

  test("an allocation takes the budget's currency, whatever the statement says", async () => {
    await inContext(
      budgetSetter(),
      async (client) => {
        await client.query(`delete from allocation where season_id = $1 and team_id = $2`, [
          season,
          hill,
        ]);
        const [row] = await rowsOf<{ currency: string }>(
          client,
          `insert into allocation (season_id, team_id, amount_minor, currency, set_by)
           values ($1, $2, 1000, 'EUR', $3) returning currency`,
          [season, hill, director],
        );
        expect(row?.currency).toBe('USD');
      },
      null,
    );
  });
});

describe('P3-01: advances', () => {
  const record = (client: pg.Client, to: string, team = north): Promise<unknown> =>
    client.query(
      `insert into cash_advance (season_id, team_id, leader_id, amount_minor, currency, handed_on)
       values (team_season($1), $1, $2, 5000, 'USD', current_date)`,
      [team, to],
    );

  test("an advance goes only to a team member whose function is 'leader'", async () => {
    const recorder = { person: coordinator, purpose: 'advances.record', seasons: [season] };
    const toNobody = await inContext(recorder, (client) => refusalOf(record(client, bystander)));
    expect(toNobody).toEqual({ code: '23514', constraint: 'cash_advance_leader' });
    // A leader of another team is not a leader of this one.
    const toOther = await inContext(recorder, (client) =>
      refusalOf(record(client, riversideLeader)),
    );
    expect(toOther).toEqual({ code: '23514', constraint: 'cash_advance_leader' });
    // A member of the team whose function is another one is no leader either.
    const toHelper = await inContext(recorder, async (client) => {
      await client.query('reset role');
      await client.query(
        `insert into team_member (team_id, season_id, person_id, function) values ($1, $2, $3, 'helper')`,
        [north, season, unplaced],
      );
      await client.query('set local role app_rw');
      return refusalOf(record(client, unplaced));
    });
    expect(toHelper).toEqual({ code: '23514', constraint: 'cash_advance_leader' });
    const toLeader = await inContext(recorder, (client) => refusalOf(record(client, leader)));
    expect(toLeader).toBeNull();
  });

  test('an advance is never recorded by the person it goes to', async () => {
    const own = await inContext(
      { person: leader, purpose: 'advances.record', seasons: [season] },
      (client) => refusalOf(record(client, leader)),
    );
    expect(own).toEqual({ code: '23514', constraint: 'cash_advance_self' });
  });

  test('only the leader confirms an advance, in their own context, once, and a confirmed or voided one never changes', async () => {
    const confirm = `update cash_advance set confirmed_at = now(), version = version + 1 where id = $1`;
    // The coordinator who records advances is not the leader.
    const other = await inContext(
      { person: coordinator, purpose: 'advances.record', seasons: [season] },
      (client) => refusalOf(client.query(confirm, [advance])),
    );
    expect(other).toEqual({ code: '23514', constraint: 'cash_advance_confirm' });
    // The leader in a context made for another permission has no policy to update with.
    const wrongContext = await inContext(
      { person: leader, purpose: 'money.view', teams: [north] },
      async (client) => (await client.query(confirm, [advance])).rowCount,
    );
    expect(wrongContext).toBe(0);

    await inContext({ person: leader }, async (client) => {
      const first = await client.query(confirm, [advance]);
      expect(first.rowCount).toBe(1);
      const again = await refusalOf(
        client.query(`update cash_advance set confirmed_at = null where id = $1`, [advance]),
      );
      expect(again).toEqual({ code: '23514', constraint: 'cash_advance_done' });
    });

    // A voided advance does not take a confirmation either.
    const voided = await adminValue<string>(
      `select id::text as value from cash_advance where team_id = $1 and voided_at is not null limit 1`,
      [north],
    );
    const afterVoid = await inContext({ person: leader }, (client) =>
      refusalOf(client.query(confirm, [voided])),
    );
    expect(afterVoid).toEqual({ code: '23514', constraint: 'cash_advance_done' });
  });
});

describe("P3-01: a leader's money.view context", () => {
  test("reads only the team's expenses, advances and allocation, never the budget or the pot", async () => {
    const hand = { person: leader, purpose: 'money.view', teams: [north] };
    await inContext(hand, async (client) => {
      const expenses = await rowsOf<{ team: string | null }>(
        client,
        `select team_id::text as team from expense`,
      );
      expect(expenses.length).toBeGreaterThan(0);
      expect(new Set(expenses.map((row) => row.team))).toEqual(new Set([north]));
      const advances = await rowsOf<{ team: string }>(
        client,
        `select team_id::text as team from cash_advance`,
      );
      expect(advances.length).toBeGreaterThan(0);
      expect(new Set(advances.map((row) => row.team))).toEqual(new Set([north]));
      const allocations = await rowsOf<{ team: string | null }>(
        client,
        `select team_id::text as team from allocation`,
      );
      expect(allocations).toEqual([{ team: north }]);
      expect(await rowsOf(client, `select season_id from budget`)).toEqual([]);
    });

    // The control: the same reads in a context that holds money.view for the organisation reach all of it.
    await inContext({ person: director, permissions: ['money.view'] }, async (client) => {
      const expenses = await rowsOf<{ team: string | null }>(
        client,
        `select distinct team_id::text as team from expense`,
      );
      expect(expenses.map((row) => row.team).sort()).toEqual([north, riverside, null].sort());
      const allocations = await rowsOf(client, `select team_id from allocation`);
      expect(allocations).toHaveLength(4);
      expect(await rowsOf(client, `select season_id from budget`)).toHaveLength(1);
    });
  });
});

describe('P3-01: entering an expense', () => {
  const enter = (client: pg.Client, team: string | null): Promise<unknown> =>
    client.query(
      `insert into expense (season_id, team_id) values (coalesce(team_season($1::uuid), $2::uuid), $1)`,
      [team, season],
    );

  test('an expense is entered only for a team or season in reach of expenses.enter', async () => {
    const own = await inContext(leaderEnters(), (client) => refusalOf(enter(client, north)));
    expect(own).toBeNull();
    const otherTeam = await inContext(leaderEnters(), (client) => refusalOf(enter(client, hill)));
    expect(otherTeam?.code).toBe('42501');
    const pot = await inContext(leaderEnters(), (client) => refusalOf(enter(client, null)));
    expect(pot?.code).toBe('42501');
    const seasonReach = await inContext(
      { person: coordinator, purpose: 'expenses.enter', seasons: [season] },
      (client) => refusalOf(enter(client, null)),
    );
    expect(seasonReach).toBeNull();
    const nobody = await inContext({ person: bystander }, (client) =>
      refusalOf(enter(client, north)),
    );
    expect(nobody?.code).toBe('42501');
  });

  test('the author, the draft state and entered_by_treasurer come from the database', async () => {
    const insert = `insert into expense (season_id, team_id, author_id, state, entered_by_treasurer, version)
                    values (team_season($1), $1, $2, 'accepted', true, 9)
                    returning author_id::text as author, state, entered_by_treasurer as treasurer, version`;
    // As the superuser, whose statement says otherwise on every column the guard owns.
    const byLeader = await inContext(
      leaderEnters(),
      (client) => rowsOf(client, insert, [north, bystander]),
      null,
    );
    expect(byLeader).toEqual([{ author: leader, state: 'draft', treasurer: false, version: 1 }]);
    const byTreasurer = await inContext(
      { person: treasurer, purpose: 'expenses.enter', teams: [north] },
      (client) => rowsOf(client, insert, [north, bystander]),
      null,
    );
    expect(byTreasurer).toEqual([
      { author: treasurer, state: 'draft', treasurer: true, version: 1 },
    ]);
  });
});

describe('P3-01: revisions of an expense', () => {
  test('only the author revises, in draft, submitted or queried, with the number after the last', async () => {
    for (const expense of [draft, submitted, queried]) {
      await inContext(leaderEnters(), async (client) => {
        const last = await lastNumber(client, expense);
        const stale = await attempt(client, () =>
          client.query(REVISION, [expense, last + 2, 1000, 'MDL', FOOD]),
        );
        expect(stale).toEqual({ code: '23514', constraint: 'expense_stale' });
        const repeated = await attempt(client, () =>
          client.query(REVISION, [expense, last, 1000, 'MDL', FOOD]),
        );
        expect(repeated).toEqual({ code: '23514', constraint: 'expense_stale' });
        const next = await attempt(client, () =>
          client.query(REVISION, [expense, last + 1, 1000, 'MDL', FOOD]),
        );
        expect(next).toBeNull();
      });
    }
    // Someone else who enters expenses for the season is not its author.
    const stranger = await inContext(
      { person: coordinator, purpose: 'expenses.enter', seasons: [season] },
      async (client) => {
        const last = await lastNumber(client, draft);
        return attempt(client, () => client.query(REVISION, [draft, last + 1, 1000, 'MDL', FOOD]));
      },
    );
    expect(stranger).toEqual({ code: '23514', constraint: 'expense_author' });
    // An accepted expense is not revised, by its author either.
    const done = await inContext(leaderEnters(), async (client) => {
      const last = await lastNumber(client, accepted);
      return attempt(client, () => client.query(REVISION, [accepted, last + 1, 1000, 'MDL', FOOD]));
    });
    expect(done).toEqual({ code: '23514', constraint: 'expense_state' });
  });

  test('a negative amount only on a correcting entry, which names an accepted original of its own team, in its currency', async () => {
    const correct = async (
      client: pg.Client,
      team: string | null,
      original: string,
      currency: string,
      amount: number,
    ): Promise<Refusal | null> =>
      attempt(client, () =>
        (async () => {
          const { rows } = await client.query<{ id: string }>(
            `insert into expense (season_id, team_id, corrects)
             values (coalesce(team_season($1::uuid), $3::uuid), $1, $2) returning id::text as id`,
            [team, original, season],
          );
          const [row] = rows;
          if (row === undefined) throw new Error('No expense');
          await client.query(REVISION, [row.id, 1, amount, currency, FOOD]);
        })(),
      );
    const negative = await inContext(leaderEnters(), (client) =>
      attempt(client, () =>
        (async () => {
          const { rows } = await client.query<{ id: string }>(
            `insert into expense (season_id, team_id) values (team_season($1), $1) returning id::text as id`,
            [north],
          );
          await client.query(REVISION, [rows[0]?.id, 1, -500, 'MDL', FOOD]);
        })(),
      ),
    );
    expect(negative).toEqual({ code: '23514', constraint: 'expense_amount' });

    expect(
      await inContext(leaderEnters(), (client) => correct(client, north, accepted, 'MDL', -500)),
    ).toBeNull();
    expect(
      await inContext(leaderEnters(), (client) => correct(client, north, accepted, 'EUR', -500)),
    ).toEqual({
      code: '23514',
      constraint: 'expense_currency',
    });
    // An original that is not accepted, one of another team, and the season's pot for a team's original.
    expect(
      await inContext(leaderEnters(), (client) => correct(client, north, submitted, 'MDL', -500)),
    ).toEqual({
      code: '23514',
      constraint: 'expense_corrects',
    });
    expect(
      await inContext(leaderEnters(), (client) =>
        correct(client, north, riversideAccepted, 'MDL', -500),
      ),
    ).toEqual({ code: '23514', constraint: 'expense_corrects' });
    expect(
      await inContext(
        { person: coordinator, purpose: 'expenses.enter', seasons: [season] },
        (client) => correct(client, null, accepted, 'MDL', -500),
      ),
    ).toEqual({ code: '23514', constraint: 'expense_corrects' });
    // A correction is not itself corrected, even once accepted.
    const ofCorrection = await inContext(
      leaderEnters(),
      async (client) => {
        const { rows } = await client.query<{ id: string }>(
          `insert into expense (season_id, team_id, corrects)
           values (team_season($1), $1, $2) returning id::text as id`,
          [north, accepted],
        );
        await client.query(`update expense set state = 'accepted' where id = $1`, [rows[0]?.id]);
        return correct(client, north, rows[0]?.id ?? '', 'MDL', -100);
      },
      null,
    );
    expect(ofCorrection).toEqual({ code: '23514', constraint: 'expense_corrects' });
  });

  test('a hidden or archived category is refused for a new choice and kept on revision', async () => {
    const fresh = (client: pg.Client, category: string): Promise<Refusal | null> =>
      attempt(client, () =>
        (async () => {
          const { rows } = await client.query<{ id: string }>(
            `insert into expense (season_id, team_id) values (team_season($1), $1) returning id::text as id`,
            [north],
          );
          await client.query(REVISION, [rows[0]?.id, 1, 1000, 'MDL', category]);
        })(),
      );
    expect(await inContext(leaderEnters(), (client) => fresh(client, HEALTH))).toEqual({
      code: '23514',
      constraint: 'expense_category',
    });
    expect(await inContext(leaderEnters(), (client) => fresh(client, FOOD))).toBeNull();
    // Archived for everyone.
    const archivedChoice = await inContext(leaderEnters(), async (client) => {
      await client.query('reset role');
      await client.query(`update expense_category set archived = true where id = $1`, [TRANSPORT]);
      await client.query('set local role app_rw');
      return fresh(client, TRANSPORT);
    });
    expect(archivedChoice).toEqual({ code: '23514', constraint: 'expense_category' });

    // The category an expense already has stays usable once hidden; another hidden one does not.
    await inContext(leaderEnters(), async (client) => {
      const [row] = await rowsOf<{ category: string }>(
        client,
        `select category_id::text as category from expense_revision where expense_id = $1
          order by number desc limit 1`,
        [draft],
      );
      const kept = row?.category ?? '';
      await client.query('reset role');
      await client.query(
        `insert into expense_category_hidden (season_id, category_id) values ($1, $2)
         on conflict do nothing`,
        [season, kept],
      );
      await client.query('set local role app_rw');
      const last = await lastNumber(client, draft);
      expect(
        await attempt(client, () => client.query(REVISION, [draft, last + 1, 1000, 'MDL', kept])),
      ).toBeNull();
      expect(
        await attempt(client, () => client.query(REVISION, [draft, last + 2, 1000, 'MDL', HEALTH])),
      ).toEqual({
        code: '23514',
        constraint: 'expense_category',
      });
    });
  });
});

describe('P3-01: the moves of an expense', () => {
  const event = (
    client: pg.Client,
    expense: string,
    kind: string,
    note: string | null,
  ): Promise<unknown> =>
    client.query(`insert into expense_event (expense_id, kind, note) values ($1, $2, $3)`, [
      expense,
      kind,
      note,
    ]);
  const reviewerHand = (): Hand => ({ person: director, permissions: ['expenses.review'] });

  test('submitted from draft and answered from queried, by the author only', async () => {
    await inContext(leaderEnters(), async (client) => {
      expect(await attempt(client, () => event(client, submitted, 'submitted', null))).toEqual({
        code: '23514',
        constraint: 'expense_state',
      });
      expect(
        await attempt(client, () => event(client, draft, 'answered', 'Example answer')),
      ).toEqual({
        code: '23514',
        constraint: 'expense_state',
      });
    });
    await inContext(leaderEnters(), async (client) => {
      expect(await attempt(client, () => event(client, draft, 'submitted', null))).toBeNull();
    });
    await inContext(leaderEnters(), async (client) => {
      expect(
        await attempt(client, () => event(client, queried, 'answered', 'Example answer')),
      ).toBeNull();
    });
    const notAuthor = await inContext(
      { person: coordinator, purpose: 'expenses.enter', seasons: [season] },
      (client) => attempt(client, () => event(client, draft, 'submitted', null)),
    );
    expect(notAuthor).toEqual({ code: '23514', constraint: 'expense_author' });
  });

  test('accepted, queried or rejected only from a submitted expense and never by its author', async () => {
    await inContext(reviewerHand(), async (client) => {
      expect(await attempt(client, () => event(client, submitted, 'accepted', null))).toBeNull();
    });
    for (const [expense, kind] of [
      [draft, 'accepted'],
      [queried, 'rejected'],
      [accepted, 'queried'],
    ] as const) {
      const refusal = await inContext(reviewerHand(), (client) =>
        attempt(client, () => event(client, expense, kind, 'Example note')),
      );
      expect(refusal, `${kind} from another state`).toEqual({
        code: '23514',
        constraint: 'expense_state',
      });
    }
    const own = await inContext({ person: leader, permissions: ['expenses.review'] }, (client) =>
      attempt(client, () => event(client, submitted, 'accepted', null)),
    );
    expect(own).toEqual({ code: '23514', constraint: 'expense_self' });
  });

  test('a note is needed for queried, answered and rejected', async () => {
    const noted = async (
      hand: Hand,
      expense: string,
      kind: string,
    ): Promise<[Refusal | null, Refusal | null]> => [
      await inContext(hand, (client) => attempt(client, () => event(client, expense, kind, null))),
      await inContext(hand, (client) =>
        attempt(client, () => event(client, expense, kind, 'Example note')),
      ),
    ];
    for (const kind of ['queried', 'rejected']) {
      const [without, withNote] = await noted(reviewerHand(), submitted, kind);
      expect(without, kind).toEqual({ code: '23514', constraint: 'expense_event_note' });
      expect(withNote, kind).toBeNull();
    }
    const [without, withNote] = await noted(leaderEnters(), queried, 'answered');
    expect(without).toEqual({ code: '23514', constraint: 'expense_event_note' });
    expect(withNote).toBeNull();
    const [accepts] = await noted(reviewerHand(), submitted, 'accepted');
    expect(accepts).toBeNull();
  });
});

describe('P3-01: who reviews', () => {
  async function reaches(hand: Hand, byTreasurer: boolean): Promise<boolean> {
    return inContext(hand, async (client) => {
      const [row] = await rowsOf<{ reach: boolean }>(
        client,
        `select expense_review_reach($1, $2) as reach`,
        [season, byTreasurer],
      );
      return row?.reach === true;
    });
  }

  test('a plain way reaches every expense, the entered_by_treasurer way only those a Treasurer entered', async () => {
    const plainOrg: Hand = { person: director, permissions: ['expenses.review'] };
    const plainSeason: Hand = {
      person: coordinator,
      purpose: 'expenses.review',
      seasons: [season],
    };
    const treasurerWay: Hand = {
      person: coordinator,
      permissions: ['expenses.review'],
      conditions: ['entered_by_treasurer'],
    };
    for (const hand of [plainOrg, plainSeason]) {
      expect(await reaches(hand, false)).toBe(true);
      expect(await reaches(hand, true)).toBe(true);
    }
    expect(await reaches(treasurerWay, true)).toBe(true);
    expect(await reaches(treasurerWay, false)).toBe(false);
    expect(await reaches({ person: bystander }, true)).toBe(false);

    // The same through the event's policy: an expense a Treasurer entered, and one a leader entered.
    const treasurerExpense = await inContext(
      { person: treasurer, purpose: 'expenses.enter', teams: [north] },
      async (client) => {
        const [row] = await rowsOf<{ id: string }>(
          client,
          `insert into expense (season_id, team_id, author_id) values (team_season($1), $1, $2)
           returning id::text as id`,
          [north, treasurer],
        );
        const id = row?.id ?? '';
        await client.query(REVISION, [id, 1, 1000, 'MDL', FOOD]);
        await client.query(
          `insert into expense_event (expense_id, kind) values ($1, 'submitted')`,
          [id],
        );
        const hand = treasurerWay;
        await client.query('reset role');
        await writeContext(client, hand);
        await client.query('set local role app_rw');
        const entered = await refusalOf(
          client.query(`insert into expense_event (expense_id, kind) values ($1, 'accepted')`, [
            id,
          ]),
        );
        const plain = await refusalOf(
          client.query(`insert into expense_event (expense_id, kind) values ($1, 'accepted')`, [
            submitted,
          ]),
        );
        return { entered, plain };
      },
      null,
    );
    expect(treasurerExpense.entered).toBeNull();
    expect(treasurerExpense.plain?.code).toBe('42501');
  });
});

describe('P3-01: what is kept, and what is closed', () => {
  test('revisions and events refuse update, delete and truncate, and retention may delete', async () => {
    await inContext(
      leaderEnters(),
      async (client) => {
        for (const text of [
          `update expense_revision set note = 'Changed'`,
          `delete from expense_revision`,
          `truncate expense_revision cascade`,
          `update expense_event set note = 'Changed'`,
          `delete from expense_event`,
          `truncate expense_event cascade`,
        ]) {
          await client.query('savepoint attempt');
          const refusal = await refusalOf(client.query(text));
          await client.query('rollback to savepoint attempt');
          expect(refusal?.code, text).toBe('23514');
          expect(refusal?.constraint, text).toMatch(/^expense_(revision|event)_guard$/);
        }
        // The control: an insert still goes through, and a deletion under retention does.
        const last = await lastNumber(client, draft);
        expect(
          await refusalOf(client.query(REVISION, [draft, last + 1, 1000, 'MDL', FOOD])),
        ).toBeNull();
      },
      null,
    );
    await inContext(
      { system: 'retention' },
      async (client) => {
        const removed = await client.query(`delete from expense_event`);
        expect(removed.rowCount).toBeGreaterThan(0);
      },
      null,
    );
  });

  test("an archived season's money refuses every write", async () => {
    const budgetIn = (client: pg.Client, target: string): Promise<unknown> =>
      client.query(
        `insert into budget (season_id, currency, total_minor, set_by) values ($1, 'USD', 1000, $2)`,
        [target, director],
      );
    const expenseIn = (client: pg.Client, target: string): Promise<unknown> =>
      client.query(`insert into expense (season_id, team_id, author_id) values ($1, null, $2)`, [
        target,
        director,
      ]);
    const hand: Hand = { person: director };
    expect(await inContext(hand, (client) => refusalOf(budgetIn(client, archived)), null)).toEqual({
      code: '23514',
      constraint: 'money_archived',
    });
    expect(await inContext(hand, (client) => refusalOf(expenseIn(client, archived)), null)).toEqual(
      {
        code: '23514',
        constraint: 'money_archived',
      },
    );
    expect(
      await inContext(hand, (client) => refusalOf(expenseIn(client, season)), null),
    ).toBeNull();
  });
});

describe('P3-01: the catalogue and what the screens name', () => {
  const NAME = JSON.stringify({
    en: 'Example Tools',
    ro: 'Unelte Example',
    es: 'Herramientas Example',
  });

  test('catalogue writes need budgets.set held for the organisation', async () => {
    const add = (client: pg.Client): Promise<unknown> =>
      client.query(`insert into expense_category (name, position) values ($1::jsonb, 110)`, [NAME]);
    expect(await inContext(budgetSetter(), (client) => refusalOf(add(client)))).toBeNull();
    const seasonOnly = await inContext(
      { person: coordinator, purpose: 'budgets.set', seasons: [season] },
      (client) => refusalOf(add(client)),
    );
    expect(seasonOnly?.code).toBe('42501');
    expect((await inContext({ person: bystander }, (client) => refusalOf(add(client))))?.code).toBe(
      '42501',
    );
  });

  test('hiding needs budgets.set reaching the season', async () => {
    const hide = (client: pg.Client): Promise<unknown> =>
      client.query(`insert into expense_category_hidden (season_id, category_id) values ($1, $2)`, [
        season,
        FOOD,
      ]);
    expect(
      await inAppSession(
        { person: coordinator, purpose: 'budgets.set', seasons: [season] },
        (client) => refusalOf(hide(client)),
      ),
    ).toBeNull();
    expect(await inAppSession(budgetSetter(), (client) => refusalOf(hide(client)))).toBeNull();
    const elsewhere = await inAppSession(
      { person: coordinator, purpose: 'budgets.set', seasons: [archived] },
      (client) => refusalOf(hide(client)),
    );
    expect(elsewhere?.code).toBe('42501');
    expect(
      (await inAppSession({ person: bystander }, (client) => refusalOf(hide(client))))?.code,
    ).toBe('42501');
  });

  test("money_names gives only the people the reader's rows name, plus the leaders of teams in reach", async () => {
    const names = (hand: Hand): Promise<{ person: string; leader: boolean }[]> =>
      inContext(hand, (client) =>
        rowsOf<{ person: string; leader: boolean }>(
          client,
          `select person::text as person, leader from money_names($1)`,
          [season],
        ),
      );
    const own = await names({ person: leader, purpose: 'money.view', teams: [north] });
    const people = own.map((row) => row.person);
    expect(people).toContain(leader);
    expect(people).toContain(hander);
    expect(people).not.toContain(riversideLeader);
    expect(people).not.toContain(bystander);
    expect(own.find((row) => row.person === leader)?.leader).toBe(true);
    // The control: the reader of the organisation's money sees the other team's leader too.
    const all = (
      await names({ person: director, permissions: ['money.view', 'advances.record'] })
    ).map((row) => row.person);
    expect(all).toContain(riversideLeader);
    expect(all).not.toContain(bystander);
    expect(await names({ person: bystander })).toEqual([]);
  });
});
