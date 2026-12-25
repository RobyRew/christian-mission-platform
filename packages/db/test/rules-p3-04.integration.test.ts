/**
 * The rules of P3-04 that the database holds (docs/hardening.md, "The rules their builders named", P3-04):
 * the reconciliation of a team's cash, the ledger held from its confirmation, the close of a season's money
 * and the income of the contributions (0053_money_closing.sql, with the definitions 0068 and 0071 give a
 * second time). Each is written from its sentence, beside the same call by someone allowed.
 *
 * A question runs in one transaction that is rolled back: the superuser writes what it needs outside every
 * context, then the transaction becomes `app_rw` (or stays the superuser, where a column or a policy would
 * stand between the statement and the guard) in a context written by hand as `withContext` writes it. The
 * seed gives the featured season, Example Hill with no money and no leader, and the two other teams; Example
 * Hill is given a leader here. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 90_000;
const NOTE = 'Example: count again';

let database: MigratedDatabase;

interface Hand {
  person?: string;
  purpose?: string;
  permissions?: string[];
  seasons?: string[];
  teams?: string[];
  conditions?: string[];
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

/** Writes the context `hand` into the transaction open on `client`, as `withContext` writes one. */
async function writeContext(client: pg.Client, hand: Hand): Promise<void> {
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', '', true),
            set_config('platform.purpose', $2, true), set_config('platform.permissions', $3, true),
            set_config('platform.regions', '', true), set_config('platform.seasons', $4, true),
            set_config('platform.teams', $5, true), set_config('platform.reason', '', true),
            set_config('platform.conditions', $6, true)`,
    [
      hand.person ?? '',
      hand.purpose ?? '',
      (hand.permissions ?? []).join(','),
      (hand.seasons ?? []).join(','),
      (hand.teams ?? []).join(','),
      (hand.conditions ?? []).join(','),
    ],
  );
}

/**
 * Runs `prepare` as the superuser outside every context, then `work` as `role` (the superuser when null) in
 * the context `hand`, in one transaction that is rolled back.
 */
async function inContext<T, P = undefined>(
  hand: Hand,
  work: (client: pg.Client, prepared: P) => Promise<T>,
  options: { prepare?: (client: pg.Client) => Promise<P>; role?: string | null } = {},
): Promise<T> {
  const role = options.role === undefined ? 'app_rw' : options.role;
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      const prepared = (await options.prepare?.(client)) as P;
      if (role !== null) await client.query(`set local role ${role}`);
      await writeContext(client, hand);
      return await work(client, prepared);
    } finally {
      await client.query('rollback');
    }
  });
}

/** The refusal `work` ends in, or null when it went through. Each statement runs in a savepoint of its own. */
async function refusalOf(client: pg.Client, work: () => Promise<unknown>): Promise<Refusal | null> {
  await client.query('savepoint attempt');
  try {
    await work();
    await client.query('release savepoint attempt');
    return null;
  } catch (error) {
    await client.query('rollback to savepoint attempt');
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

let season: string;
let hill: string;
let north: string;
let leader: string; // Example Hill's leader
let assistant: string; // an assistant leader of Example Hill
let other: string; // a person of no team
let reviewer: string;
let closer: string;
let category: string;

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
  hill = await teamNamed('Example Hill');
  north = await teamNamed('Example Village North');
  const free = await adminRows<{ id: string }>(
    `select a.person_id::text as id from application a
      where a.season_id = $1 and a.status = 'accepted'
        and not exists (select from team_member m where m.season_id = $1 and m.person_id = a.person_id)
      order by a.person_id limit 4`,
    [season],
  );
  const [first, second, third, fourth] = free.map((row) => row.id);
  if (first === undefined || second === undefined || third === undefined || fourth === undefined) {
    throw new Error('The seed gives fewer than four free accepted applicants');
  }
  [leader, assistant, reviewer, closer] = [first, second, third, fourth];
  other = await adminValue<string>(
    `select person_id::text as value from team_member where team_id = $1 and function = 'leader'`,
    [north],
  );
  await adminRows(
    // Their team is open to them: a leader for whom it is a secret does nothing of its money.
    `insert into team_member (team_id, season_id, person_id, function, opened_at, opened_how)
     values ($1, $2, $3, 'leader', now(), 'pressed'), ($1, $2, $4, 'assistant_leader', now(), 'pressed')`,
    [hill, season, leader, assistant],
  );
  category = await adminValue<string>(`select id::text as value from expense_category limit 1`);
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// Rows the tests write as the superuser
// ---------------------------------------------------------------------------------------------------------

interface ExpenseSeed {
  state: string;
  amount: number;
  currency: string;
  paidFrom: 'advance' | 'own' | 'other';
  corrects?: string;
  team?: string;
}

/** An expense of Example Hill (or of `team`) with one revision; gives its id. */
async function addExpense(client: pg.Client, given: ExpenseSeed): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into expense (season_id, team_id, author_id, state, corrects)
     values ($1, $2, $3, $4, $5) returning id::text as id`,
    [season, given.team ?? hill, leader, given.state, given.corrects ?? null],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('No expense written');
  await client.query(
    `insert into expense_revision
       (expense_id, number, amount_minor, currency, spent_on, category_id, merchant, document, paid_from, written_by)
     values ($1, 1, $2, $3, '2026-07-10', $4, 'Example Shop', 'invoice', $5, $6)`,
    [id, given.amount, given.currency, category, given.paidFrom, leader],
  );
  return id;
}

interface AdvanceSeed {
  amount: number;
  currency: string;
  confirmed: boolean;
  voided?: boolean;
}

async function addAdvance(client: pg.Client, given: AdvanceSeed): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into cash_advance
       (season_id, team_id, leader_id, amount_minor, currency, handed_on, handed_by, confirmed_at, voided_at, voided_by)
     values ($1, $2, $3, $4, $5, '2026-07-01', $6, case when $7 then now() end,
             case when $8 then now() end, case when $8 then $6::uuid end)
     returning id::text as id`,
    [
      season,
      hill,
      leader,
      given.amount,
      given.currency,
      reviewer,
      given.confirmed,
      given.voided === true,
    ],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('No advance written');
  return id;
}

/** Example Hill's ledger once decided: money handed in two currencies, accepted expenses of each kind. */
async function addDecidedLedger(client: pg.Client): Promise<void> {
  await addAdvance(client, { amount: 100_000, currency: 'MDL', confirmed: true });
  await addAdvance(client, { amount: 5000, currency: 'EUR', confirmed: true });
  await addAdvance(client, { amount: 7000, currency: 'MDL', confirmed: false, voided: true });
  const original = await addExpense(client, {
    state: 'accepted',
    amount: 20_000,
    currency: 'MDL',
    paidFrom: 'advance',
  });
  await addExpense(client, { state: 'accepted', amount: 3000, currency: 'MDL', paidFrom: 'own' });
  await addExpense(client, { state: 'accepted', amount: 4000, currency: 'MDL', paidFrom: 'other' });
  await addExpense(client, {
    state: 'accepted',
    amount: 1000,
    currency: 'EUR',
    paidFrom: 'advance',
  });
  await addExpense(client, {
    state: 'rejected',
    amount: 99_999,
    currency: 'MDL',
    paidFrom: 'advance',
  });
  await addExpense(client, {
    state: 'accepted',
    amount: -500,
    currency: 'MDL',
    paidFrom: 'advance',
    corrects: original,
  });
}

/** The figures `addDecidedLedger` gives, counted by hand. */
const DECIDED_FIGURES = [
  { currency: 'EUR', handed: 5000, advance: 1000, own: 0, other: 0, balance: 4000 },
  { currency: 'MDL', handed: 100_000, advance: 19_500, own: 3000, other: 4000, balance: 77_500 },
];

type Held = 'confirmed' | 'reviewed' | 'returned' | 'closed';

/** A reconciliation of Example Hill in `state`, confirmed by `by`, written outside every context. */
async function holdHill(client: pg.Client, state: Held, by: string = leader): Promise<void> {
  await client.query(
    `insert into team_reconciliation (team_id, season_id, state, figures, confirmed_by, note)
     values ($1, $2, $3, '[]', $4, case when $3 = 'returned' then $5 end)`,
    [hill, season, state, by, NOTE],
  );
}

const own = (): Hand => ({ person: leader });

// ---------------------------------------------------------------------------------------------------------
// The confirmation
// ---------------------------------------------------------------------------------------------------------

describe('a leader of the team, in their own context, confirms; anyone else is refused reconciliation_leader', () => {
  const confirm = (client: pg.Client): Promise<unknown> =>
    client.query(`insert into team_reconciliation (team_id) values ($1)`, [hill]);

  test('the leader confirms, in a context made for no permission', async () => {
    const state = await inContext(own(), async (client) => {
      await confirm(client);
      const { rows } = await client.query<{ state: string; confirmed_by: string }>(
        `select state, confirmed_by::text from team_reconciliation where team_id = $1`,
        [hill],
      );
      return rows[0];
    });
    expect(state).toEqual({ state: 'confirmed', confirmed_by: leader });
  });

  test.each([
    ['a person of no team', (): Hand => ({ person: other })],
    ['an assistant leader of the team', (): Hand => ({ person: assistant })],
    ['a leader of another team', (): Hand => ({ person: other, teams: [north] })],
    [
      'the leader in a context made for a permission',
      (): Hand => ({
        person: leader,
        purpose: 'reconciliation.close',
        permissions: ['reconciliation.close'],
      }),
    ],
  ] as const)('refuses %s', async (_, hand) => {
    const refusal = await inContext(hand(), (client) => refusalOf(client, () => confirm(client)));
    expect(refusal?.constraint).toBe('reconciliation_leader');
  });
});

describe('a confirmation is refused reconciliation_pending while something of the team waits', () => {
  const confirm = (client: pg.Client): Promise<unknown> =>
    client.query(`insert into team_reconciliation (team_id) values ($1)`, [hill]);

  test.each(['draft', 'submitted', 'queried'])('an expense that is %s', async (state) => {
    const refusal = await inContext(own(), (client) => refusalOf(client, () => confirm(client)), {
      prepare: async (client) => {
        await addExpense(client, { state, amount: 100, currency: 'MDL', paidFrom: 'advance' });
      },
    });
    expect(refusal?.constraint).toBe('reconciliation_pending');
  });

  test('an advance neither confirmed nor voided', async () => {
    const refusal = await inContext(own(), (client) => refusalOf(client, () => confirm(client)), {
      prepare: async (client) => {
        await addAdvance(client, { amount: 100, currency: 'MDL', confirmed: false });
      },
    });
    expect(refusal?.constraint).toBe('reconciliation_pending');
  });

  test('a team whose expenses are decided and whose advances are confirmed or voided is confirmed', async () => {
    const refusal = await inContext(own(), (client) => refusalOf(client, () => confirm(client)), {
      prepare: async (client) => {
        await addExpense(client, {
          state: 'accepted',
          amount: 100,
          currency: 'MDL',
          paidFrom: 'own',
        });
        await addExpense(client, {
          state: 'rejected',
          amount: 100,
          currency: 'MDL',
          paidFrom: 'own',
        });
        await addAdvance(client, { amount: 100, currency: 'MDL', confirmed: true });
        await addAdvance(client, { amount: 100, currency: 'MDL', confirmed: false, voided: true });
      },
    });
    expect(refusal).toBeNull();
  });
});

describe('at confirmation the database writes figures = team_ledger(team), whatever the client sends', () => {
  test('the figures sent are replaced by the ledger counted', async () => {
    const [row] = await inContext(
      own(),
      async (client) => {
        await client.query(
          `insert into team_reconciliation (team_id, figures, confirmed_by) values ($1, $2, $3)`,
          [hill, JSON.stringify([{ currency: 'MDL', handed: 1, balance: 1 }]), other],
        );
        const { rows } = await client.query<{
          figures: unknown;
          counted: unknown;
          confirmed_by: string;
        }>(
          `select figures, team_ledger(team_id) as counted, confirmed_by::text
             from team_reconciliation where team_id = $1`,
          [hill],
        );
        return rows;
      },
      { prepare: addDecidedLedger, role: null },
    );
    expect(row?.figures).toEqual(DECIDED_FIGURES);
    expect(row?.counted).toEqual(row?.figures);
    expect(row?.confirmed_by).toBe(leader);
  });
});

describe('team_ledger: confirmed non-voided advances minus accepted expenses paid from the advance or own money, per currency', () => {
  test('counts per currency; leaves out other-paid, rejected and unconfirmed rows; counts a correcting entry', async () => {
    const ledger = await inContext(
      own(),
      async (client) => {
        const { rows } = await client.query<{ ledger: unknown }>(
          `select team_ledger($1) as ledger`,
          [hill],
        );
        return rows[0]?.ledger;
      },
      {
        prepare: async (client) => {
          await addDecidedLedger(client);
          // Rows that stay out of the figures: a submitted expense and an advance not yet confirmed.
          await addExpense(client, {
            state: 'submitted',
            amount: 888,
            currency: 'EUR',
            paidFrom: 'own',
          });
          await addAdvance(client, { amount: 777, currency: 'EUR', confirmed: false });
        },
        role: null,
      },
    );
    expect(ledger).toEqual(DECIDED_FIGURES);
  });

  test('a team with no money has no line', async () => {
    const ledger = await inContext(own(), async (client) => {
      const { rows } = await client.query<{ ledger: unknown }>(`select team_ledger($1) as ledger`, [
        hill,
      ]);
      return rows[0]?.ledger;
    });
    expect(ledger).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Review, close and send back
// ---------------------------------------------------------------------------------------------------------

/** What a statement of a reviewer or a closer moves a reconciliation of Example Hill to. */
function moveTo(
  client: pg.Client,
  state: string,
  note: string | null = null,
): Promise<pg.QueryResult> {
  return client.query(`update team_reconciliation set state = $2, note = $3 where team_id = $1`, [
    hill,
    state,
    note,
  ]);
}

const reviewing = (person: string): Hand => ({ person, permissions: ['expenses.review'] });
const closing = (person: string): Hand => ({ person, permissions: ['reconciliation.close'] });

describe('review is by expenses.review held plainly or made for the season, never by a way under entered_by_treasurer', () => {
  const held = { prepare: (client: pg.Client) => holdHill(client, 'confirmed') };

  test('held plainly, it reviews', async () => {
    const result = await inContext(
      reviewing(reviewer),
      (client) => moveTo(client, 'reviewed'),
      held,
    );
    expect(result.rowCount).toBe(1);
  });

  test('made for the season, it reviews', async () => {
    const hand: Hand = { person: reviewer, purpose: 'expenses.review', seasons: [season] };
    const result = await inContext(hand, (client) => moveTo(client, 'reviewed'), held);
    expect(result.rowCount).toBe(1);
  });

  test('held under entered_by_treasurer, it does not reach the reconciliation', async () => {
    const plain: Hand = { person: reviewer, permissions: ['expenses.review'] };
    for (const hand of [
      { ...plain, conditions: ['entered_by_treasurer'] },
      {
        ...plain,
        permissions: [],
        purpose: 'expenses.review',
        seasons: [season],
        conditions: ['entered_by_treasurer'],
      },
    ] satisfies Hand[]) {
      const result = await inContext(hand, (client) => moveTo(client, 'reviewed'), held);
      expect(result.rowCount).toBe(0);
    }
  });

  test('a person who holds neither way does not review it', async () => {
    const result = await inContext(
      { person: reviewer },
      (client) => moveTo(client, 'reviewed'),
      held,
    );
    expect(result.rowCount).toBe(0);
  });
});

describe('nobody reviews, closes or sends back a reconciliation they confirmed (reconciliation_self)', () => {
  const both = (person: string): Hand => ({
    person,
    permissions: ['expenses.review', 'reconciliation.close'],
  });

  test.each([
    ['review', 'confirmed', 'reviewed', null],
    ['close', 'reviewed', 'closed', null],
    ['send back', 'confirmed', 'returned', NOTE],
  ] as const)('the confirmer cannot %s; someone else can', async (_, from, to, note) => {
    const prepare = (client: pg.Client): Promise<void> => holdHill(client, from, reviewer);
    const own = await inContext(
      both(reviewer),
      (client) => refusalOf(client, () => moveTo(client, to, note)),
      { prepare },
    );
    expect(own?.constraint).toBe('reconciliation_self');
    const another = await inContext(
      both(closer),
      (client) => refusalOf(client, () => moveTo(client, to, note)),
      { prepare },
    );
    expect(another).toBeNull();
  });
});

describe('close only from reviewed, under reconciliation.close; a closed reconciliation never changes (reconciliation_state)', () => {
  test('a reviewed reconciliation is closed by someone who holds reconciliation.close', async () => {
    const result = await inContext(closing(closer), (client) => moveTo(client, 'closed'), {
      prepare: (client) => holdHill(client, 'reviewed'),
    });
    expect(result.rowCount).toBe(1);
  });

  test.each([
    ['a confirmed one is not closed', 'confirmed'],
    ['a returned one is not closed', 'returned'],
  ] as const)('%s', async (_, from) => {
    const refusal = await inContext(
      closing(closer),
      (client) => refusalOf(client, () => moveTo(client, 'closed')),
      { prepare: (client) => holdHill(client, from) },
    );
    expect(refusal?.constraint).toBe('reconciliation_state');
  });

  test('a reviewed one is not closed by someone who only reviews', async () => {
    const refusal = await inContext(
      reviewing(reviewer),
      (client) => refusalOf(client, () => moveTo(client, 'closed')),
      { prepare: (client) => holdHill(client, 'reviewed') },
    );
    expect(refusal?.constraint).toBe('reconciliation_state');
  });

  test.each(['reviewed', 'returned', 'confirmed', 'closed'])(
    'a closed one is not moved to %s, by someone who reviews and closes',
    async (to) => {
      const refusal = await inContext(
        { person: closer, permissions: ['expenses.review', 'reconciliation.close'] },
        (client) => refusalOf(client, () => moveTo(client, to, to === 'returned' ? NOTE : null)),
        { prepare: (client) => holdHill(client, 'closed') },
      );
      expect(refusal?.constraint).toBe('reconciliation_state');
    },
  );
});

describe('send back needs a note and reopens the ledger; the leader then confirms again', () => {
  test('a return without a note is refused team_reconciliation_note, with one it goes through', async () => {
    const hand = reviewing(reviewer);
    const prepare = (client: pg.Client): Promise<void> => holdHill(client, 'confirmed');
    const bare = await inContext(
      hand,
      (client) => refusalOf(client, () => moveTo(client, 'returned')),
      {
        prepare,
      },
    );
    expect(bare?.constraint).toBe('team_reconciliation_note');
    const noted = await inContext(
      hand,
      (client) => refusalOf(client, () => moveTo(client, 'returned', NOTE)),
      { prepare },
    );
    expect(noted).toBeNull();
  });

  test('after it, the team writes money again, and the leader confirms again with a new version', async () => {
    const outcome = await inContext(
      { person: leader, purpose: 'expenses.enter', teams: [hill], permissions: [] },
      async (client) => {
        const entered = await refusalOf(client, () =>
          client.query(`insert into expense (season_id, team_id) values ($1, $2)`, [season, hill]),
        );
        return { entered };
      },
      { prepare: (client) => holdHill(client, 'returned', reviewer) },
    );
    expect(outcome.entered).toBeNull();

    const again = await inContext(
      own(),
      async (client) => {
        await client.query(
          `update team_reconciliation set state = 'confirmed' where team_id = $1`,
          [hill],
        );
        const { rows } = await client.query<{
          state: string;
          version: number;
          note: string | null;
          confirmed_by: string;
          returned_at: Date | null;
        }>(
          `select state, version, note, confirmed_by::text, returned_at from team_reconciliation where team_id = $1`,
          [hill],
        );
        return rows[0];
      },
      { prepare: (client) => holdHill(client, 'returned', reviewer) },
    );
    expect(again).toEqual({
      state: 'confirmed',
      version: 2,
      note: null,
      confirmed_by: leader,
      returned_at: null,
    });
  });
});

// ---------------------------------------------------------------------------------------------------------
// The ledger held
// ---------------------------------------------------------------------------------------------------------

describe('while confirmed, reviewed or closed, the money of the team is refused ledger_locked; a returned one is not', () => {
  /** A draft expense of Example Hill, an advance waiting for its leader and a photograph's asset. */
  async function rows(
    client: pg.Client,
  ): Promise<{ expense: string; advance: string; asset: string }> {
    const expense = await addExpense(client, {
      state: 'draft',
      amount: 100,
      currency: 'MDL',
      paidFrom: 'own',
    });
    const advance = await addAdvance(client, { amount: 100, currency: 'MDL', confirmed: false });
    const asset = await client.query<{ id: string }>(
      `insert into media_asset (kind, content_type, hash, byte_size, uploaded_by)
       values ('image', 'image/webp', $1, 10, $2) returning id::text as id`,
      ['a'.repeat(64), leader],
    );
    return { expense, advance, asset: asset.rows[0]?.id ?? '' };
  }

  const hand = (): Hand => ({ person: leader, purpose: 'expenses.enter', teams: [hill] });

  function constraintsOf(
    refused: Record<string, Refusal | null>,
  ): Record<string, string | undefined> {
    return Object.fromEntries(
      Object.entries(refused).map(([key, value]) => [key, value?.constraint]),
    );
  }

  async function writes(
    client: pg.Client,
    ids: { expense: string; advance: string; asset: string },
  ): Promise<Record<string, Refusal | null>> {
    const attempt = (work: () => Promise<unknown>): Promise<Refusal | null> =>
      refusalOf(client, work);
    return {
      expense: await attempt(() =>
        client.query(`insert into expense (season_id, team_id) values ($1, $2)`, [season, hill]),
      ),
      revision: await attempt(() =>
        client.query(
          `insert into expense_revision (expense_id, number, amount_minor, currency, spent_on, category_id, merchant, document, paid_from)
           values ($1, 2, 150, 'MDL', '2026-07-11', $2, 'Example Shop', 'invoice', 'own')`,
          [ids.expense, category],
        ),
      ),
      event: await attempt(() =>
        client.query(`insert into expense_event (expense_id, kind) values ($1, 'submitted')`, [
          ids.expense,
        ]),
      ),
      // An advance is recorded by someone who records advances, not by the leader it is handed to.
      advanceInsert: await attempt(async () => {
        await writeContext(client, {
          person: closer,
          purpose: 'advances.record',
          permissions: ['advances.record'],
          seasons: [season],
        });
        await client.query(
          `insert into cash_advance (season_id, team_id, leader_id, amount_minor, currency, handed_on)
           values ($1, $2, $3, 100, 'MDL', '2026-07-02')`,
          [season, hill, leader],
        );
      }),
      advanceUpdate: await (async () => {
        await writeContext(client, hand());
        return attempt(() =>
          client.query(`update cash_advance set confirmed_at = now() where id = $1`, [ids.advance]),
        );
      })(),
      receipt: await attempt(() =>
        client.query(
          `insert into receipt_file (season_id, team_id, asset_id) values ($1, $2, $3)`,
          [season, hill, ids.asset],
        ),
      ),
    };
  }

  test.each(['confirmed', 'reviewed', 'closed'] as const)('while %s', async (state) => {
    const refused = await inContext(hand(), writes, {
      role: null,
      prepare: async (client) => {
        const ids = await rows(client);
        await holdHill(client, state);
        return ids;
      },
    });
    expect(constraintsOf(refused)).toEqual({
      expense: 'ledger_locked',
      revision: 'ledger_locked',
      event: 'ledger_locked',
      advanceInsert: 'ledger_locked',
      advanceUpdate: 'ledger_locked',
      receipt: 'ledger_locked',
    });
  });

  test('while returned, every one of them goes through', async () => {
    const refused = await inContext(hand(), writes, {
      role: null,
      prepare: async (client) => {
        const ids = await rows(client);
        await holdHill(client, 'returned');
        return ids;
      },
    });
    expect(constraintsOf(refused)).toEqual({
      expense: undefined,
      revision: undefined,
      event: undefined,
      advanceInsert: undefined,
      advanceUpdate: undefined,
      receipt: undefined,
    });
  });
});

// ---------------------------------------------------------------------------------------------------------
// The close of a season's money
// ---------------------------------------------------------------------------------------------------------

describe('a season closes only once its teams with money are closed and its pot is decided (money_close_pending), and then no live money write goes through (money_closed)', () => {
  const closeSeason = (client: pg.Client): Promise<unknown> =>
    client.query(`insert into season_money_close (season_id) values ($1)`, [season]);

  /** Every team with money has a closed reconciliation. */
  async function closeTeams(client: pg.Client): Promise<void> {
    for (const team of await teamsWithMoney(client)) {
      await client.query(
        `insert into team_reconciliation (team_id, season_id, state, figures, confirmed_by)
         values ($1, $2, 'closed', '[]', $3)
         on conflict (team_id) do update set state = 'closed'`,
        [team, season, reviewer],
      );
    }
  }

  async function teamsWithMoney(client: pg.Client): Promise<string[]> {
    const { rows } = await client.query<{ id: string }>(
      `select t.id::text as id from team t
        where t.season_id = $1
          and (exists (select from cash_advance a where a.team_id = t.id)
               or exists (select from expense e where e.team_id = t.id))`,
      [season],
    );
    return rows.map((row) => row.id);
  }

  /** Every expense of the pot is decided. */
  async function decidePot(client: pg.Client): Promise<void> {
    await client.query(
      `update expense set state = 'accepted'
        where season_id = $1 and team_id is null and state in ('draft', 'submitted', 'queried')`,
      [season],
    );
  }

  const settled = async (client: pg.Client): Promise<void> => {
    await closeTeams(client);
    await decidePot(client);
  };

  test('refused while a team with money is not closed, or an expense of the pot is undecided', async () => {
    for (const prepare of [decidePot, closeTeams]) {
      const refusal = await inContext(
        closing(closer),
        (client) => refusalOf(client, () => closeSeason(client)),
        {
          prepare,
        },
      );
      expect(refusal?.constraint).toBe('money_close_pending');
    }
    const none = await inContext(closing(closer), (client) =>
      refusalOf(client, () => closeSeason(client)),
    );
    expect(none?.constraint).toBe('money_close_pending');
  });

  test('closed by someone who closes reconciliations once nothing is pending', async () => {
    const refusal = await inContext(
      closing(closer),
      (client) => refusalOf(client, () => closeSeason(client)),
      {
        prepare: settled,
      },
    );
    expect(refusal).toBeNull();
  });

  test('afterwards a live write of the season’s money is refused money_closed; before, it goes through', async () => {
    const writes: [string, Hand, (client: pg.Client) => Promise<unknown>][] = [
      [
        'an expense',
        { person: leader, purpose: 'expenses.enter', teams: [hill] },
        (client) =>
          client.query(`insert into expense (season_id, team_id) values ($1, $2)`, [season, hill]),
      ],
      [
        'a confirmation',
        { person: leader },
        (client) => client.query(`insert into team_reconciliation (team_id) values ($1)`, [hill]),
      ],
    ];
    for (const [, hand, write] of writes) {
      const before = await inContext(hand, (client) => refusalOf(client, () => write(client)), {
        prepare: settled,
      });
      expect(before).toBeNull();
      const after = await inContext(hand, (client) => refusalOf(client, () => write(client)), {
        prepare: async (client) => {
          await settled(client);
          await client.query(
            `insert into season_money_close (season_id, closed_by) values ($1, $2)`,
            [season, reviewer],
          );
        },
      });
      expect(after?.constraint).toBe('money_closed');
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// Income
// ---------------------------------------------------------------------------------------------------------

describe('money_income gives sums only to a context reaching money.view for the season; amount set, else the region’s cost', () => {
  interface Part {
    state: string;
    currency: string | null;
    amount_minor: string | null;
    count: number;
  }

  const incomeOf = (client: pg.Client, of: string = season): Promise<Part[]> =>
    client
      .query<Part>(`select state, currency, amount_minor::text, count from money_income($1)`, [of])
      .then((result) => result.rows);

  /** The sums counted from the rows themselves: the amount of the contribution, else its region's cost. */
  async function expected(): Promise<Part[]> {
    const accepted = await adminRows<{
      state: string | null;
      amount: string | null;
      currency: string | null;
      cost: string | null;
      cost_currency: string | null;
    }>(
      `select c.state, c.amount_minor::text as amount, c.currency, k.amount_minor::text as cost,
              k.currency as cost_currency
         from application a
         left join contribution c on c.application_id = a.id
         left join season_cost k on k.season_id = a.season_id and k.region_id = a.region_id
        where a.season_id = $1 and a.status = 'accepted'`,
      [season],
    );
    const sums = new Map<string, Part & { sum: number | null }>();
    for (const row of accepted) {
      const state = row.state ?? 'pending';
      const set = row.amount !== null;
      const currency = set ? row.currency : row.cost_currency;
      const amount = set ? row.amount : row.cost;
      const key = `${state}/${currency ?? ''}`;
      const found = sums.get(key) ?? { state, currency, amount_minor: null, count: 0, sum: null };
      found.count += 1;
      if (amount !== null) found.sum = (found.sum ?? 0) + Number(amount);
      sums.set(key, found);
    }
    return [...sums.values()]
      .map(({ state, currency, count, sum }) => ({
        state,
        currency,
        count,
        amount_minor: sum === null ? null : String(sum),
      }))
      .sort((one, two) =>
        `${one.state}/${one.currency ?? ''}`.localeCompare(`${two.state}/${two.currency ?? ''}`),
      );
  }

  const sorted = (parts: Part[]): Part[] =>
    [...parts].sort((one, two) =>
      `${one.state}/${one.currency ?? ''}`.localeCompare(`${two.state}/${two.currency ?? ''}`),
    );

  test('a context holding money.view gets the sums, the region’s cost where no amount is set', async () => {
    const parts = await inContext({ person: reviewer, permissions: ['money.view'] }, (client) =>
      incomeOf(client),
    );
    expect(parts.length).toBeGreaterThan(0);
    // The set amounts stay as set, and a contribution without one counts its region's cost.
    expect(parts).toContainEqual({
      state: 'paid',
      currency: 'RON',
      amount_minor: '50000',
      count: 1,
    });
    expect(parts.some((part) => part.currency === 'EUR' || part.currency === 'USD')).toBe(true);
    expect(sorted(parts)).toEqual(await expected());
  });

  test('a context made for money.view for the season gets them; for another season, or for another permission, none', async () => {
    const other_season = await adminValue<string>(
      `select id::text as value from season where slug = 'summer-camps-2025'`,
    );
    const made = (seasons: string[], purpose = 'money.view'): Hand => ({
      person: reviewer,
      purpose,
      seasons,
    });
    expect((await inContext(made([season]), (client) => incomeOf(client))).length).toBeGreaterThan(
      0,
    );
    expect(await inContext(made([other_season]), (client) => incomeOf(client))).toEqual([]);
    expect(
      await inContext(made([season], 'expenses.review'), (client) => incomeOf(client)),
    ).toEqual([]);
  });

  test('a context that reaches no money.view gets nothing', async () => {
    const none: Hand[] = [
      { person: reviewer },
      { person: reviewer, permissions: ['expenses.review', 'reconciliation.close'] },
    ];
    for (const hand of none) {
      expect(await inContext(hand, (client) => incomeOf(client))).toEqual([]);
    }
  });
});
