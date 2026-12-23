/**
 * The rules of P3-04 that live in the season package's finance files (docs/hardening.md, "The rules their
 * builders named", P3-04): the send back and the second confirmation of a reconciliation, the sums of the
 * income, the review queue, the filter of the expense list, the columns, the names of the photographs and the
 * record of an export. Each is written from its sentence, beside the same call that should go through. The
 * calls that read the database run on a seeded database of their own, with rows written as the superuser and
 * the question asked as the service asks it: as `app_rw` in a context. Names are invented.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import { type ActorContext, withContext } from '../../db/src/context.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { FinanceError } from '../src/finance/errors.ts';
import { expenseFilterOf, listExpenses } from '../src/finance/expenses.ts';
import {
  confirmReconciliation,
  incomeOf,
  type IncomePart,
  returnReconciliation,
} from '../src/finance/reconciliation.ts';
import {
  columnsOf,
  DEFAULT_COLUMNS,
  LEDGER_COLUMNS,
  photoName,
  recordExport,
} from '../src/finance/report.ts';
import { listReviewQueue } from '../src/finance/review.ts';

const LONG_TIMEOUT = 90_000;
const NOTE = 'Example: count again';

let database: MigratedDatabase;
let season: string;
let hill: string;
let category: string;
let people: string[];

async function admin<T = unknown>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  const [found] = await admin<{ id: string }>(
    `select id::text from season where slug = 'summer-camps-2027'`,
  );
  const [team] = await admin<{ id: string }>(
    `select id::text from team where name = 'Example Hill' and season_id = $1`,
    [found?.id],
  );
  const [first] = await admin<{ id: string }>(`select id::text from expense_category limit 1`);
  if (found === undefined || team === undefined || first === undefined) {
    throw new Error('The seed gives no season, no Example Hill or no category');
  }
  [season, hill, category] = [found.id, team.id, first.id];
  people = (
    await admin<{ id: string }>(
      `select a.person_id::text as id from application a
        where a.season_id = $1 and a.status = 'accepted'
          and not exists (select from team_member m where m.season_id = $1 and m.person_id = a.person_id)
        order by a.person_id limit 4`,
      [season],
    )
  ).map((row) => row.id);
  if (people.length < 4) throw new Error('The seed gives fewer than four free accepted applicants');
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

function person(index: number): string {
  const found = people[index];
  if (found === undefined) throw new Error('No such person');
  return found;
}

/** The context of a person who holds `permissions` for the organisation. */
function holding(
  who: string,
  permissions: string[],
  conditions: string[] = [],
): { actor: ActorContext } {
  return { actor: { person: who, permissions, regions: [], seasons: [], teams: [], conditions } };
}

/** A context in which a person acts on what is their own, made for no permission. */
function ownContext(who: string): { actor: ActorContext } {
  return { actor: { person: who, permissions: [], regions: [], seasons: [], teams: [] } };
}

function asApp<T>(
  context: { actor: ActorContext },
  work: (client: Client) => Promise<T>,
): Promise<T> {
  return withClient(database.urls.app, (client: Client) => withContext(client, context, work));
}

interface ExpenseRowSeed {
  author: string;
  state: string;
  spentOn: string;
  currency: string;
  document: string;
  amount?: number;
  updatedAt?: string;
  byTreasurer?: boolean;
}

/** An expense of Example Hill, written outside every context; gives its id. */
async function addExpense(given: ExpenseRowSeed): Promise<string> {
  const [row] = await admin<{ id: string }>(
    `insert into expense (season_id, team_id, author_id, state, entered_by_treasurer, updated_at)
     values ($1, $2, $3, $4, $5, coalesce($6::timestamptz, now())) returning id::text as id`,
    [season, hill, given.author, given.state, given.byTreasurer ?? false, given.updatedAt ?? null],
  );
  if (row === undefined) throw new Error('No expense written');
  await admin(
    `insert into expense_revision
       (expense_id, number, amount_minor, currency, spent_on, category_id, merchant, document, paid_from, note, written_by)
     values ($1, 1, $2, $3, $4, $5, 'Example Shop', $6, 'own', 'Example: no paper', $7)`,
    [
      row.id,
      given.amount ?? 1000,
      given.currency,
      given.spentOn,
      category,
      given.document,
      given.author,
    ],
  );
  return row.id;
}

// ---------------------------------------------------------------------------------------------------------
// Send back, and confirm again with the version read
// ---------------------------------------------------------------------------------------------------------

describe('send back needs a note (invalid on note); the leader then confirms again with the version read', () => {
  const [leader, reviewer] = [0, 1];
  let version = 0;

  beforeAll(async () => {
    await admin(
      `insert into team_member (team_id, season_id, person_id, function) values ($1, $2, $3, 'leader')`,
      [hill, season, person(leader)],
    );
    await asApp(ownContext(person(leader)), (client) =>
      confirmReconciliation(client, { team: hill, expected: null }),
    );
    const [row] = await admin<{ version: number }>(
      `select version from team_reconciliation where team_id = $1`,
      [hill],
    );
    version = row?.version ?? 0;
  }, LONG_TIMEOUT);

  const reviewing = (): { actor: ActorContext } => holding(person(reviewer), ['expenses.review']);

  async function refusalOf(work: Promise<unknown>): Promise<FinanceError | null> {
    try {
      await work;
      return null;
    } catch (error) {
      if (error instanceof FinanceError) return error;
      throw error;
    }
  }

  test('a return with no note, or a blank one, is invalid on note, and the reconciliation stays confirmed', async () => {
    for (const note of [null, '', '   ']) {
      const refusal = await refusalOf(
        asApp(reviewing(), (client) =>
          returnReconciliation(client, { team: hill, expected: version, note }),
        ),
      );
      expect([refusal?.code, refusal?.fields]).toEqual(['invalid', ['note']]);
    }
    const [row] = await admin<{ state: string }>(
      `select state from team_reconciliation where team_id = $1`,
      [hill],
    );
    expect(row?.state).toBe('confirmed');
  });

  test('a return with no note is refused before anything is sent to the database', async () => {
    const sent: string[] = [];
    const client = {
      query(text: string): Promise<unknown> {
        sent.push(text);
        return Promise.resolve({ rows: [], rowCount: 1 });
      },
    };
    const refusal = await refusalOf(
      returnReconciliation(client, { team: hill, expected: 1, note: null }),
    );
    expect([refusal?.code, refusal?.fields, sent]).toEqual(['invalid', ['note'], []]);
    // The control: a note goes on to the database.
    await returnReconciliation(client, { team: hill, expected: 1, note: NOTE });
    expect(sent.length).toBeGreaterThan(0);
  });

  test('with a note it is sent back; confirming again names the version read, and a stale one is refused', async () => {
    const sent = await refusalOf(
      asApp(reviewing(), (client) =>
        returnReconciliation(client, { team: hill, expected: version, note: NOTE }),
      ),
    );
    expect(sent).toBeNull();
    const [returned] = await admin<{ state: string; version: number }>(
      `select state, version from team_reconciliation where team_id = $1`,
      [hill],
    );
    expect(returned?.state).toBe('returned');
    const read = returned?.version ?? 0;

    const stale = await refusalOf(
      asApp(ownContext(person(leader)), (client) =>
        confirmReconciliation(client, { team: hill, expected: read - 1 }),
      ),
    );
    expect(stale?.code).toBe('stale');

    const again = await refusalOf(
      asApp(ownContext(person(leader)), (client) =>
        confirmReconciliation(client, { team: hill, expected: read }),
      ),
    );
    expect(again).toBeNull();
    const [confirmed] = await admin<{ state: string; version: number }>(
      `select state, version from team_reconciliation where team_id = $1`,
      [hill],
    );
    expect(confirmed).toEqual({ state: 'confirmed', version: read + 1 });
  });
});

// ---------------------------------------------------------------------------------------------------------
// The review queue
// ---------------------------------------------------------------------------------------------------------

describe('the review queue holds only submitted expenses in the reader’s reach, never their own, longest waiting first', () => {
  const ago = (interval: string): string => interval;
  let ids: Record<string, string>;

  beforeAll(async () => {
    const [author, reviewer] = [person(2), person(3)];
    const base = { currency: 'MDL', document: 'invoice', spentOn: '2026-06-01' } as const;
    const stamp = async (interval: string): Promise<string> =>
      (await admin<{ at: string }>(`select (now() - $1::interval)::text as at`, [interval]))[0]
        ?.at ?? '';
    ids = {
      newest: await addExpense({
        ...base,
        author,
        state: 'submitted',
        updatedAt: await stamp(ago('1 day')),
      }),
      oldest: await addExpense({
        ...base,
        author,
        state: 'submitted',
        updatedAt: await stamp(ago('3 days')),
      }),
      middle: await addExpense({
        ...base,
        author,
        state: 'submitted',
        updatedAt: await stamp(ago('2 days')),
      }),
      mine: await addExpense({
        ...base,
        author: reviewer,
        state: 'submitted',
        updatedAt: await stamp(ago('4 days')),
      }),
      draft: await addExpense({ ...base, author, state: 'draft' }),
      accepted: await addExpense({ ...base, author, state: 'accepted' }),
      queried: await addExpense({ ...base, author, state: 'queried' }),
      treasurers: await addExpense({
        ...base,
        author,
        state: 'submitted',
        byTreasurer: true,
        updatedAt: await stamp(ago('1 hour')),
      }),
    };
  }, LONG_TIMEOUT);

  const queue = (context: { actor: ActorContext }, who: string): Promise<string[]> =>
    asApp(context, (client) => listReviewQueue(client, season, who, hill)).then((rows) =>
      rows.map((row) => row.id),
    );

  test('a Treasurer’s reach gives the submitted ones of others, the longest waiting first', async () => {
    expect(await queue(holding(person(3), ['expenses.review']), person(3))).toEqual([
      ids['oldest'],
      ids['middle'],
      ids['newest'],
      ids['treasurers'],
    ]);
  });

  test('nobody’s own expense is in their queue: the author sees only what others submitted', async () => {
    expect(await queue(holding(person(2), ['expenses.review']), person(2))).toEqual([ids['mine']]);
  });

  test('a Coordinator’s reach, under entered_by_treasurer, gives only the ones a Treasurer entered', async () => {
    const coordinator = holding(person(3), ['expenses.review'], ['entered_by_treasurer']);
    expect(await queue(coordinator, person(3))).toEqual([ids['treasurers']]);
  });

  test('a reader with no review reach has an empty queue', async () => {
    expect(await queue(holding(person(3), ['money.view']), person(3))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The filter of the expense list
// ---------------------------------------------------------------------------------------------------------

describe('expenseFilterOf reads from/to (real days only), currency, author id, document; anything else is no filter; listExpenses applies them', () => {
  const NIL = '00000000-0000-4000-8000-000000000000';

  test('reads each of them from an address', () => {
    const filter = expenseFilterOf(
      new URLSearchParams({
        from: '2026-06-15',
        to: '2026-06-30',
        currency: 'mdl',
        author: NIL.replace(/0$/, 'A'),
        document: 'invoice',
      }),
    );
    expect(filter).toMatchObject({
      from: '2026-06-15',
      to: '2026-06-30',
      currency: 'MDL',
      author: NIL.replace(/0$/, 'a'),
      document: 'invoice',
    });
  });

  test.each([
    ['a day that is not real', { from: '2026-02-30', to: '2026-13-01' }],
    ['a day of another form', { from: '15/06/2026', to: '2026-6-5' }],
    ['a currency that is none', { currency: 'XYZ' }],
    ['an author that is no id', { author: 'someone' }],
    ['a document that is none', { document: 'napkin' }],
    ['nothing', {}],
  ])('%s is no filter', (_, parameters) => {
    expect(expenseFilterOf(new URLSearchParams(parameters))).toEqual({
      team: undefined,
      state: undefined,
      category: undefined,
      from: undefined,
      to: undefined,
      currency: undefined,
      author: undefined,
      document: undefined,
    });
  });

  describe('over rows', () => {
    let ids: Record<string, string>;

    beforeAll(async () => {
      const [one, two] = [person(0), person(1)];
      ids = {
        a: await addExpense({
          author: one,
          state: 'accepted',
          spentOn: '2025-05-01',
          currency: 'EUR',
          document: 'invoice',
        }),
        b: await addExpense({
          author: one,
          state: 'submitted',
          spentOn: '2025-05-15',
          currency: 'MDL',
          document: 'voucher',
        }),
        c: await addExpense({
          author: two,
          state: 'submitted',
          spentOn: '2025-05-30',
          currency: 'MDL',
          document: 'invoice',
        }),
        d: await addExpense({
          author: two,
          state: 'draft',
          spentOn: '2025-06-10',
          currency: 'USD',
          document: 'none',
        }),
      };
    }, LONG_TIMEOUT);

    const listed = async (parameters: Record<string, string>): Promise<string[]> => {
      const filter = expenseFilterOf(new URLSearchParams({ team: hill, ...parameters }));
      const rows = await asApp(holding(person(3), ['money.view']), (client) =>
        listExpenses(client, season, filter),
      );
      return rows.filter((row) => Object.values(ids).includes(row.id)).map((row) => row.id);
    };

    test('no filter lists them all, the latest spent first', async () => {
      expect(await listed({})).toEqual([ids['d'], ids['c'], ids['b'], ids['a']]);
    });

    test.each([
      ['from', { from: '2025-05-15' }, ['d', 'c', 'b']],
      ['to', { to: '2025-05-30' }, ['c', 'b', 'a']],
      ['from and to', { from: '2025-05-15', to: '2025-05-30' }, ['c', 'b']],
      ['currency', { currency: 'MDL' }, ['c', 'b']],
      ['document', { document: 'invoice' }, ['c', 'a']],
      ['an unreal day, which is no filter', { from: '2025-02-30' }, ['d', 'c', 'b', 'a']],
    ] as const)('%s', async (_, parameters, wanted) => {
      expect(await listed(parameters)).toEqual(wanted.map((key) => ids[key]));
    });

    test('author', async () => {
      const [one, two] = [person(0), person(1)];
      expect(await listed({ author: one })).toEqual([ids['b'], ids['a']]);
      expect(await listed({ author: two })).toEqual([ids['d'], ids['c']]);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------
// Pure functions
// ---------------------------------------------------------------------------------------------------------

describe('incomeOf sums only paid contributions by currency', () => {
  const parts: IncomePart[] = [
    { state: 'paid', currency: 'EUR', amountMinor: 10_000, count: 1 },
    { state: 'paid', currency: 'EUR', amountMinor: 2500, count: 1 },
    { state: 'paid', currency: 'MDL', amountMinor: 300, count: 1 },
    { state: 'pending', currency: 'EUR', amountMinor: 99_999, count: 4 },
    { state: 'scholarship', currency: 'MDL', amountMinor: 5000, count: 1 },
    { state: 'waived', currency: 'USD', amountMinor: 7000, count: 1 },
    { state: 'paid', currency: null, amountMinor: null, count: 2 },
  ];

  test('adds the paid parts of one currency and leaves out every other state', () => {
    expect(incomeOf(parts)).toEqual([
      { currency: 'EUR', amountMinor: 12_500 },
      { currency: 'MDL', amountMinor: 300 },
    ]);
  });

  test('has no income when nothing is paid', () => {
    expect(incomeOf(parts.filter((part) => part.state !== 'paid'))).toEqual([]);
  });
});

describe('columnsOf falls back to DEFAULT_COLUMNS and keeps LEDGER_COLUMNS order', () => {
  test('no column, or only unknown ones, gives the default columns', () => {
    expect(columnsOf(new URLSearchParams())).toEqual([...DEFAULT_COLUMNS]);
    expect(columnsOf(new URLSearchParams({ column: 'nothing' }))).toEqual([...DEFAULT_COLUMNS]);
  });

  test('the columns asked come in the order of the ledger, whatever the order asked', () => {
    const asked = new URLSearchParams();
    for (const column of ['note', 'day', 'rate', 'merchant', 'unknown'])
      asked.append('column', column);
    expect(columnsOf(asked)).toEqual(
      LEDGER_COLUMNS.filter((column) => ['day', 'merchant', 'rate', 'note'].includes(column)),
    );
    expect(columnsOf(asked)).toEqual(['day', 'merchant', 'rate', 'note']);
  });
});

describe('photoName is ASCII team/day_merchant_amount-currency_n.ext', () => {
  const photo = {
    team: 'Echipa Săptămânii',
    day: '2026-07-10',
    merchant: 'Bäckerei Ünal & Co',
    amountMinor: 12_345,
    currency: 'EUR',
    number: 2,
    extension: 'webp',
  };

  test('gives the team, the day, the merchant, the amount with two decimals, the currency and the number', () => {
    expect(photoName({ ...photo, team: 'Example Hill', merchant: 'Example Shop' })).toBe(
      'Example-Hill/2026-07-10_Example-Shop_123.45-EUR_2.webp',
    );
  });

  test('folds marks and leaves nothing but ASCII', () => {
    const name = photoName(photo);
    expect(name).toBe('Echipa-Saptamanii/2026-07-10_Backerei-Unal-Co_123.45-EUR_2.webp');
    expect(name).toMatch(/^[\x20-\x7e]+$/);
  });

  test('a merchant none gives receipt; a correcting entry gives a signed amount', () => {
    expect(
      photoName({
        ...photo,
        team: 'season',
        merchant: null,
        amountMinor: -505,
        number: 1,
        extension: 'pdf',
      }),
    ).toBe('season/2026-07-10_receipt_-5.05-EUR_1.pdf');
  });
});

describe('recordExport writes a data_access_event of kind export with season, format and filter', () => {
  test('records one event naming the season, the format, the filter asked and the rows', async () => {
    const calls: { text: string; values: unknown[] }[] = [];
    const client = {
      query(text: string, values: unknown[] = []): Promise<unknown> {
        calls.push({ text, values });
        return Promise.resolve({ rows: [] });
      },
    };
    const filter = expenseFilterOf(
      new URLSearchParams({ team: hill, currency: 'mdl', from: '2026-06-15', document: 'invoice' }),
    );
    await recordExport(client, { season, filter, ledger: [{}, {}, {}] as never }, 'csv');
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.text).toMatch(/insert into data_access_event/);
    const [kind, subject, written, rows] = call?.values ?? [];
    expect([kind, subject, rows]).toEqual(['export', 'expense', 3]);
    expect(JSON.parse(String(written))).toEqual({
      season_id: season,
      format: 'csv',
      team_id: hill,
      from: '2026-06-15',
      currency: 'mdl',
      document: 'invoice',
    });
  });
});
