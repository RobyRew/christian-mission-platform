/**
 * The rules of P3-03 that live in the database (docs/hardening.md, "The rules their builders named", P3-03):
 * who writes a rate and as what source, the corrections and the first rate of a day, the days refused, a rate
 * that is never changed, the rate of a day, the conversion, the conversion stored for each revision of an
 * expense and when it is made again, who reads it, and the seed's rates. Each is written from its sentence,
 * beside the same call by someone allowed. Rows are written as the superuser, each statement under test as
 * the role that would send it; names are invented and every test uses days of its own.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../src/client.ts';
import { type ActorContext, type Context, withContext } from '../src/context.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;
const FOOD = 'ca7e0000-0000-4000-8000-000000000001';

// A value the test relies on, or a failed test.
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('A value the test relies on is missing.');
  return value;
}

/** The refusal a promise ends in, as the driver gives it, or null when it went through. */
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

let database: MigratedDatabase;
let app: pg.Pool;

async function admin<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  return must((await admin<{ value: T }>(text, values))[0]).value;
}

async function addPerson(givenName: string): Promise<string> {
  return adminValue<string>(
    `insert into person (given_name, family_name, source, locale)
     values ($1, 'Example', 'staff', 'en') returning id::text as value`,
    [givenName],
  );
}

let seasonCount = 0;
async function addSeason(): Promise<string> {
  seasonCount += 1;
  return adminValue<string>(
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on)
     values ($1, jsonb_build_object('en', 'Example Season'), 'mission', 'Europe/Bucharest', 'preparation',
             current_date - 10, current_date + 10, current_date + 60, current_date + 70)
     returning id::text as value`,
    [`example-p3-03-${String(seasonCount)}`],
  );
}

/** A rate written outside every context, as the bank's. */
function bankRate(day: string, currency: string, value: number): Promise<string> {
  return adminValue<string>(
    `insert into fx_rate (rate_on, currency, mdl_per_unit, source) values ($1, $2, $3, 'bnm')
     returning id::text as value`,
    [day, currency, value],
  );
}

/** An actor's context holding `permissions` for the organisation, or in `seasons`, made for `purpose`. */
function actor(
  person: string,
  options: {
    permissions?: string[];
    purpose?: string;
    seasons?: string[];
    conditions?: string[];
  } = {},
): Context {
  const context: ActorContext = {
    person,
    purpose: options.purpose,
    permissions: options.permissions ?? [],
    regions: [],
    seasons: options.seasons ?? [],
    teams: [],
    conditions: options.conditions ?? [],
  };
  return { actor: context };
}

/** A statement sent by `app_rw` in `context`, answering its rows. */
function asApp<T>(context: Context, text: string, values: unknown[] = []): Promise<T[]> {
  return withContext(
    app,
    context,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

const ENTER = `insert into fx_rate (rate_on, currency, mdl_per_unit, note, replaces)
               values ($1, $2, $3, $4, $5) returning id::text, source, note, replaces::text`;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  app = createPool(database.urls.app, 2);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('rates are written only under expenses.review held plainly', () => {
  test('a way held under entered_by_treasurer is refused with 42501; so is a context that holds it nowhere; the plain way goes through, for the organisation or in a season', async () => {
    const person = await addPerson('Tudor');
    const refused = { code: '42501', constraint: undefined };
    expect(
      await refusalOf(
        asApp(
          actor(person, {
            permissions: ['expenses.review'],
            purpose: 'expenses.review',
            conditions: ['entered_by_treasurer'],
          }),
          ENTER,
          ['2020-01-01', 'EUR', 19.5, 'Example: conditions', null],
        ),
      ),
    ).toEqual(refused);
    expect(
      await refusalOf(
        asApp(
          actor(person, { purpose: 'expenses.review', conditions: ['entered_by_treasurer'] }),
          ENTER,
          ['2020-01-01', 'EUR', 19.5, 'Example: conditions', null],
        ),
      ),
    ).toEqual(refused);
    expect(
      await refusalOf(
        asApp(actor(person, { permissions: ['money.view'] }), ENTER, [
          '2020-01-01',
          'EUR',
          19.5,
          'Example: other permission',
          null,
        ]),
      ),
    ).toEqual(refused);
    // The context of somebody who holds it nowhere plainly is made for it and reaches no place (0103_rate_writer.sql).
    expect(
      await refusalOf(
        asApp(actor(person, { purpose: 'expenses.review' }), ENTER, [
          '2020-01-01',
          'EUR',
          19.5,
          'Example: held nowhere',
          null,
        ]),
      ),
    ).toEqual(refused);
    const season = await addSeason();
    expect(
      await refusalOf(
        asApp(
          actor(person, {
            purpose: 'expenses.review',
            seasons: [season],
            conditions: ['entered_by_treasurer'],
          }),
          ENTER,
          ['2020-01-01', 'EUR', 19.5, 'Example: a season under conditions', null],
        ),
      ),
    ).toEqual(refused);
    expect(await admin(`select 1 from fx_rate where rate_on = '2020-01-01'`)).toHaveLength(0);

    const [held] = await asApp<{ source: string }>(
      actor(person, { permissions: ['expenses.review'], purpose: 'expenses.review' }),
      ENTER,
      ['2020-01-01', 'EUR', 19.5, 'Example: plain', null],
    );
    expect(held?.source).toBe('entered');
    const [made] = await asApp<{ source: string }>(
      actor(person, { purpose: 'expenses.review', seasons: [season] }),
      ENTER,
      ['2020-01-01', 'USD', 17.5, 'Example: held in a season', null],
    );
    expect(made?.source).toBe('entered');
  });
});

describe('the source of a rate', () => {
  test('a person’s row is entered and needs a note', async () => {
    const person = await addPerson('Vera');
    const context = actor(person, { permissions: ['expenses.review'], purpose: 'expenses.review' });
    expect(await refusalOf(asApp(context, ENTER, ['2020-02-01', 'EUR', 19.5, null, null]))).toEqual(
      { code: '23514', constraint: 'fx_rate_note' },
    );
    const [row] = await asApp<{ source: string; note: string | null }>(context, ENTER, [
      '2020-02-01',
      'EUR',
      19.5,
      'Example: written by hand',
      null,
    ]);
    expect(row).toMatchObject({ source: 'entered', note: 'Example: written by hand' });
  });

  test('under fx-rates the row is the bank’s, with the note and the replaced rate cleared', async () => {
    const earlier = await bankRate('2020-02-02', 'USD', 17);
    const stored = await withClient(database.urls.admin, async (client) =>
      withContext(client, { system: 'fx-rates' }, async (inner) => {
        const { rows } = await inner.query<{
          source: string;
          note: string | null;
          replaces: string | null;
        }>(
          `insert into fx_rate (rate_on, currency, mdl_per_unit, note, replaces)
           values ('2020-02-03', 'EUR', 19.5, 'Example: ignored', $1)
           returning source, note, replaces::text`,
          [earlier],
        );
        return rows[0];
      }),
    );
    expect(stored).toEqual({ source: 'bnm', note: null, replaces: null });
  });
});

describe('a correction replaces the current rate of its day and currency; one first rate a day', () => {
  test('a correction of another day, another currency or a rate already replaced is refused; the current one is corrected once', async () => {
    const person = await addPerson('Radu');
    const context = actor(person, { permissions: ['expenses.review'], purpose: 'expenses.review' });
    const first = must(
      (
        await asApp<{ id: string }>(context, ENTER, [
          '2020-03-01',
          'EUR',
          19,
          'Example: first',
          null,
        ])
      )[0],
    );
    const stale = { code: '23514', constraint: 'fx_rate_replaces' };
    expect(
      await refusalOf(asApp(context, ENTER, ['2020-03-02', 'EUR', 19.1, 'Example: day', first.id])),
    ).toEqual(stale);
    expect(
      await refusalOf(
        asApp(context, ENTER, ['2020-03-01', 'USD', 19.1, 'Example: currency', first.id]),
      ),
    ).toEqual(stale);
    expect(
      await refusalOf(
        asApp(context, ENTER, [
          '2020-03-01',
          'EUR',
          19.1,
          'Example: unknown',
          '5eed0000-0000-4000-8000-000000000099',
        ]),
      ),
    ).toEqual(stale);
    const [corrected] = await asApp<{ id: string; replaces: string }>(context, ENTER, [
      '2020-03-01',
      'EUR',
      19.2,
      'Example: correction',
      first.id,
    ]);
    expect(corrected?.replaces).toBe(first.id);
    // The first rate is replaced now; a second correction of it is stale.
    expect(
      await refusalOf(
        asApp(context, ENTER, ['2020-03-01', 'EUR', 19.3, 'Example: again', first.id]),
      ),
    ).toEqual(stale);
    // The correction itself is the current rate and may be corrected.
    expect(
      await refusalOf(
        asApp(context, ENTER, ['2020-03-01', 'EUR', 19.4, 'Example: next', must(corrected).id]),
      ),
    ).toBeNull();
  });

  test('a second first rate of a day and currency is taken (fx_rate_first); another currency of the day is not', async () => {
    const person = await addPerson('Sara');
    const context = actor(person, { permissions: ['expenses.review'], purpose: 'expenses.review' });
    await asApp(context, ENTER, ['2020-03-10', 'EUR', 19, 'Example: first', null]);
    expect(
      await refusalOf(asApp(context, ENTER, ['2020-03-10', 'EUR', 19.1, 'Example: second', null])),
    ).toEqual({
      code: '23505',
      constraint: 'fx_rate_first',
    });
    expect(
      await refusalOf(asApp(context, ENTER, ['2020-03-10', 'RON', 3.9, 'Example: other', null])),
    ).toBeNull();
  });
});

describe('a rate day after tomorrow is refused', () => {
  test('the day after tomorrow is fx_rate_date; tomorrow is kept', async () => {
    const person = await addPerson('Dana');
    const context = actor(person, { permissions: ['expenses.review'], purpose: 'expenses.review' });
    const [days] = await admin<{ tomorrow: string; later: string }>(
      `select (current_date + 1)::text as tomorrow, (current_date + 2)::text as later`,
    );
    expect(
      await refusalOf(
        asApp(context, ENTER, [must(days).later, 'EUR', 19.5, 'Example: late', null]),
      ),
    ).toEqual({
      code: '23514',
      constraint: 'fx_rate_date',
    });
    expect(
      await refusalOf(
        asApp(context, ENTER, [must(days).tomorrow, 'EUR', 19.5, 'Example: tomorrow', null]),
      ),
    ).toBeNull();
  });
});

describe('rates are never updated, deleted or truncated', () => {
  test('even the superuser is refused, and a new row is kept', async () => {
    const id = await bankRate('2020-04-01', 'EUR', 19.5);
    const kept = { code: '23514', constraint: 'fx_rate_guard' };
    const attempt = (text: string, values: unknown[] = []) =>
      withClient(database.urls.admin, async (client) => {
        await client.query('begin');
        try {
          await client.query(text, values);
        } finally {
          await client.query('rollback');
        }
      });
    expect(
      await refusalOf(attempt(`update fx_rate set mdl_per_unit = 20 where id = $1`, [id])),
    ).toEqual(kept);
    expect(await refusalOf(attempt(`delete from fx_rate where id = $1`, [id]))).toEqual(kept);
    expect(await refusalOf(attempt(`truncate fx_rate cascade`))).toEqual(kept);
    expect(
      await adminValue<string>(`select mdl_per_unit::text as value from fx_rate where id = $1`, [
        id,
      ]),
    ).toBe('19.500000');
    expect(
      await refusalOf(
        attempt(
          `insert into fx_rate (rate_on, currency, mdl_per_unit, source) values ('2020-04-02', 'EUR', 19, 'bnm')`,
        ),
      ),
    ).toBeNull();
  });
});

describe('fx_rate_at', () => {
  test('takes the latest day on or before the asked day, and the last correction of it', async () => {
    await bankRate('2020-05-01', 'EUR', 19);
    const third = await bankRate('2020-05-03', 'EUR', 19.5);
    const person = await addPerson('Ilie');
    await asApp(
      actor(person, { permissions: ['expenses.review'], purpose: 'expenses.review' }),
      ENTER,
      ['2020-05-03', 'EUR', 19.7, 'Example: correction', third],
    );
    const at = async (day: string) =>
      (
        await admin<{ rate_on: string; mdl_per_unit: string }>(
          `select rate_on::text, mdl_per_unit::text from fx_rate_at('EUR', $1::date)`,
          [day],
        )
      ).map((row) => [row.rate_on, row.mdl_per_unit]);
    expect(await at('2020-05-02')).toEqual([['2020-05-01', '19.000000']]);
    expect(await at('2020-05-03')).toEqual([['2020-05-03', '19.700000']]);
    expect(await at('2020-05-09')).toEqual([['2020-05-03', '19.700000']]);
    expect(await at('2017-12-31')).toEqual([]);
  });
});

describe('fx_convert', () => {
  const convert = async (amount: number, from: string, to: string, day: string) =>
    must(
      (
        await admin<{
          amount_minor: string | null;
          rate: string | null;
          rate_on: string | null;
          source: string;
          provisional: boolean;
        }>(
          `select amount_minor::text, rate::text, rate_on::text, source, provisional
             from fx_convert($1::bigint, $2, $3, $4::date)`,
          [amount, from, to, day],
        )
      )[0],
    );

  test('goes through MDL, rounds half away from zero and keeps the rate to ten decimals', async () => {
    await bankRate('2020-06-01', 'EUR', 20);
    await bankRate('2020-06-01', 'USD', 3);
    expect(await convert(1000, 'EUR', 'USD', '2020-06-01')).toMatchObject({
      amount_minor: '6667',
      rate: '6.6666666667',
      source: 'bnm',
    });
    expect(await convert(10, 'MDL', 'EUR', '2020-06-01')).toMatchObject({ amount_minor: '1' });
    expect(await convert(-10, 'MDL', 'EUR', '2020-06-01')).toMatchObject({ amount_minor: '-1' });
    expect(await convert(9, 'MDL', 'EUR', '2020-06-01')).toMatchObject({ amount_minor: '0' });
    expect(await convert(30, 'MDL', 'EUR', '2020-06-01')).toMatchObject({ amount_minor: '2' });
  });

  test('gives none with a null amount when a leg has no rate on or before the day', async () => {
    await bankRate('2017-06-01', 'EUR', 20);
    expect(await convert(1000, 'EUR', 'EUR', '2017-06-02')).toMatchObject({
      source: 'same',
      amount_minor: '1000',
    });
    expect(await convert(1000, 'EUR', 'MDL', '2017-06-02')).toMatchObject({
      source: 'bnm',
      amount_minor: '20000',
    });
    expect(await convert(1000, 'EUR', 'USD', '2017-06-02')).toEqual({
      amount_minor: null,
      rate: null,
      rate_on: null,
      source: 'none',
      provisional: true,
    });
    expect(await convert(1000, 'USD', 'EUR', '2017-06-02')).toMatchObject({
      amount_minor: null,
      source: 'none',
    });
    expect(await convert(1000, 'EUR', 'MDL', '2017-05-31')).toMatchObject({
      amount_minor: null,
      source: 'none',
    });
  });

  test('is provisional while a currency used has no rate on or after the day', async () => {
    await bankRate('2020-07-01', 'EUR', 20);
    await bankRate('2020-07-01', 'USD', 10);
    await bankRate('2020-07-05', 'EUR', 21);
    expect((await convert(1000, 'EUR', 'USD', '2020-07-01')).provisional).toBe(false);
    // EUR has a rate of the 5th, USD has none on or after the 3rd.
    expect((await convert(1000, 'EUR', 'USD', '2020-07-03')).provisional).toBe(true);
    await bankRate('2020-07-05', 'USD', 10.5);
    expect((await convert(1000, 'EUR', 'USD', '2020-07-03')).provisional).toBe(false);
    expect((await convert(1000, 'EUR', 'USD', '2020-07-06')).provisional).toBe(true);
  });
});

/** An expense of `season` in `state`, with one revision of `amount` MDL spent on `day`. */
async function addExpense(
  season: string,
  author: string,
  state: string,
  day: string,
  options: { amount?: number; currency?: string } = {},
): Promise<string> {
  const expense = await adminValue<string>(
    `insert into expense (season_id, author_id, state) values ($1, $2, $3) returning id::text as value`,
    [season, author, state],
  );
  await admin(
    `insert into expense_revision (expense_id, number, amount_minor, currency, spent_on, category_id,
                                   document, paid_from, written_by)
     values ($1, 1, $2, $3, $4, $5, 'fiscal_receipt', 'own', $6)`,
    [expense, options.amount ?? 1000, options.currency ?? 'MDL', day, FOOD, author],
  );
  return expense;
}

interface Stored {
  base_currency: string;
  base_minor: string | null;
  source: string;
  provisional: boolean;
}

const storedOf = async (expense: string): Promise<Stored | undefined> =>
  (
    await admin<Stored>(
      `select base_currency, base_minor::text, source, provisional from expense_rate
        where expense_id = $1 and number = 1`,
      [expense],
    )
  )[0];

describe('each revision gets a conversion, in the budget’s currency or USD', () => {
  test('a revision inserted by the superuser is rated in USD without a budget and in the budget’s currency with one', async () => {
    const author = await addPerson('Anca');
    await bankRate('2021-03-01', 'USD', 10);
    await bankRate('2021-03-01', 'EUR', 20);
    const plain = await addSeason();
    const budgeted = await addSeason();
    await admin(
      `insert into budget (season_id, currency, total_minor, set_by) values ($1, 'EUR', 100000, $2)`,
      [budgeted, author],
    );
    const inUsd = await addExpense(plain, author, 'draft', '2021-03-01');
    const inEur = await addExpense(budgeted, author, 'draft', '2021-03-01');
    expect(await storedOf(inUsd)).toMatchObject({
      base_currency: 'USD',
      base_minor: '100',
      source: 'bnm',
    });
    expect(await storedOf(inEur)).toMatchObject({
      base_currency: 'EUR',
      base_minor: '50',
      source: 'bnm',
    });
  });
});

describe('only undecided expenses are rated again', () => {
  test('a new rate rates draft, submitted and queried expenses again and leaves accepted and rejected ones', async () => {
    const author = await addPerson('Bogdan');
    const season = await addSeason();
    const states = ['draft', 'submitted', 'queried', 'accepted', 'rejected'];
    const expenses: Record<string, string> = {};
    for (const state of states)
      expenses[state] = await addExpense(season, author, state, '2018-04-01');
    for (const state of states)
      expect(await storedOf(must(expenses[state]))).toMatchObject({
        source: 'none',
        base_minor: null,
      });

    await bankRate('2018-04-01', 'USD', 10);
    for (const state of ['draft', 'submitted', 'queried'])
      expect(await storedOf(must(expenses[state]))).toMatchObject({
        source: 'bnm',
        base_minor: '100',
      });
    for (const state of ['accepted', 'rejected'])
      expect(await storedOf(must(expenses[state]))).toMatchObject({
        source: 'none',
        base_minor: null,
      });

    // What the refresh looks at: the undecided ones, of the currency, spent on that day or later.
    const looked = async (currency: string | null, day: string | null) =>
      adminValue<number>(`select expense_rate_refresh($1, $2, $3::date) as value`, [
        season,
        currency,
        day,
      ]);
    expect(await looked(null, null)).toBe(3);
    expect(await looked('USD', '2018-04-01')).toBe(3);
    expect(await looked('EUR', null)).toBe(0);
    expect(await looked(null, '2018-04-02')).toBe(0);

    // A decided conversion is not changed by anyone; an undecided one may be.
    const fixed = { code: '23514', constraint: 'expense_rate_fixed' };
    const update = (expense: string) =>
      admin(`update expense_rate set rated_at = now() where expense_id = $1`, [expense]);
    expect(await refusalOf(update(must(expenses['accepted'])))).toEqual(fixed);
    expect(await refusalOf(update(must(expenses['rejected'])))).toEqual(fixed);
    expect(await refusalOf(update(must(expenses['draft'])))).toBeNull();
  });

  test('a change of the budget’s currency rates the undecided ones again, and only them', async () => {
    const author = await addPerson('Corina');
    const season = await addSeason();
    await bankRate('2018-05-01', 'USD', 10);
    await bankRate('2018-05-01', 'EUR', 20);
    await admin(
      `insert into budget (season_id, currency, total_minor, set_by) values ($1, 'USD', 100000, $2)`,
      [season, author],
    );
    const draft = await addExpense(season, author, 'draft', '2018-05-01');
    const accepted = await addExpense(season, author, 'accepted', '2018-05-01');
    expect(await storedOf(draft)).toMatchObject({ base_currency: 'USD', base_minor: '100' });
    await admin(`update budget set currency = 'EUR' where season_id = $1`, [season]);
    expect(await storedOf(draft)).toMatchObject({ base_currency: 'EUR', base_minor: '50' });
    expect(await storedOf(accepted)).toMatchObject({ base_currency: 'USD', base_minor: '100' });
  });
});

describe('a conversion is readable only where its expense is visible', () => {
  test('a reader of the money sees the row; a context that opens nothing sees none', async () => {
    const author = await addPerson('Doina');
    const reader = await addPerson('Emil');
    const stranger = await addPerson('Florin');
    const season = await addSeason();
    const expense = await addExpense(season, author, 'draft', '2021-06-01');
    const read = (person: string, permissions: string[]) =>
      asApp<{ expense_id: string }>(
        actor(person, { permissions }),
        `select expense_id::text from expense_rate where expense_id = $1`,
        [expense],
      );
    expect(await read(reader, ['money.view'])).toHaveLength(1);
    expect(await read(stranger, [])).toHaveLength(0);
    expect(await admin(`select 1 from expense_rate where expense_id = $1`, [expense])).toHaveLength(
      1,
    );
  });
});

describe('the seed’s correction', () => {
  test(
    'is written only when the rate it replaces is the seed’s',
    async () => {
      const solo = await migratedDatabase({ environment: 'ci' });
      try {
        // The job stored the euro of 2 December before the seed ran: the seed's first rate of that day and
        // currency is not written, so the correction of it is not either.
        await withClient(solo.urls.admin, (client) =>
          client.query(
            `insert into fx_rate (rate_on, currency, mdl_per_unit, source) values ('2026-12-02', 'EUR', 19.5, 'bnm')`,
          ),
        );
        await seed({ adminUrl: solo.urls.admin });
        const rows = await withClient(
          solo.urls.admin,
          async (client) =>
            (
              await client.query<{ source: string }>(
                `select source from fx_rate where rate_on = '2026-12-02' and currency = 'EUR'`,
              )
            ).rows,
        );
        expect(rows).toEqual([{ source: 'bnm' }]);
        const [total] = await withClient(
          solo.urls.admin,
          async (client) =>
            (await client.query<{ count: string }>(`select count(*)::text as count from fx_rate`))
              .rows,
        );
        expect(total?.count).toBe('36');
      } finally {
        await solo.drop();
      }
    },
    LONG_TIMEOUT,
  );
});
