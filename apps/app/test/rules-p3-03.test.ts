// The rules of P3-03 that live in the app's rates files (docs/hardening.md, "The rules their builders named",
// P3-03): who is drawn the rate forms, which amounts of a list are read from the stored figure and which are
// worked out again, the post of the rates of a day (docs/slices/P1-23.md, section 5), and the line that reads a rate below one the other way
// round. Each is written from its sentence, beside the same call that should go through. The database is a
// stand-in that answers each statement of the season's rates by its text; ids and names are invented.
import { describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import type { Translate } from '@platform/i18n';
import type { ExpenseRow } from '@platform/season/finance/expenses';
import type pg from 'pg';

import type { FinanceError } from '@platform/season/finance/errors';

import { performRateAction } from '../src/components/finance/rates/actions.ts';
import { entersRates, loadShownAmounts } from '../src/components/finance/rates/load.ts';
import { rateLineText } from '../src/components/finance/rates/words.ts';
import { UnknownAction } from '../src/components/staff/form.ts';

vi.mock('../src/staff.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    asStaff: (
      _pool: unknown,
      _actor: unknown,
      _permission: unknown,
      work: (client: unknown) => unknown,
    ) => work(CLIENT),
  };
});

const ID = '5eed0399-0000-4000-8000-000000000001';
const EXPENSE = '5eed0399-0000-4000-8000-0000000000e1';

interface Statement {
  text: string;
  values: unknown[];
}

const statements: Statement[] = [];
/** The rates of the day the form is about, as the database keeps them. */
let rates: { id: string; currency: string; rate: string; current?: boolean }[] = [];
let stored: { base_currency: string; base_minor: string; rate_on: string } | undefined;

/** Answers the statements of the rates by their text; every other statement is answered with one row. */
const CLIENT = {
  query: (text: string, values: unknown[] = []): Promise<{ rows: Record<string, unknown>[] }> => {
    statements.push({ text, values });
    if (text.includes('from expense_rate k')) {
      return Promise.resolve({
        rows:
          stored === undefined
            ? []
            : [
                {
                  expense: EXPENSE,
                  number: 1,
                  base_currency: stored.base_currency,
                  base_minor: stored.base_minor,
                  rate: '0.1',
                  rate_on: stored.rate_on,
                  source: 'bnm',
                  provisional: false,
                },
              ],
      });
    }
    if (text.includes('fx_convert')) {
      const keys = values[0] as string[];
      return Promise.resolve({
        rows: keys.map((key) => ({
          key,
          amount_minor: '777',
          rate: '2',
          rate_on: '2026-02-15',
          source: 'bnm',
          provisional: false,
        })),
      });
    }
    if (text.includes('from fx_rate r')) {
      return Promise.resolve({
        rows: rates.map((each) => ({
          id: each.id,
          day: values[0],
          currency: each.currency,
          mdl_per_unit: each.rate,
          source: 'bnm',
          note: null,
          replaces: null,
          created_at: new Date('2026-03-02T09:00:00Z'),
          current: each.current ?? true,
        })),
      });
    }
    return Promise.resolve({ rows: [{ id: ID }] });
  },
} as unknown as pg.PoolClient;

function actorNamed(name: string): Actor {
  const persona = PERSONAS.find((each) => each.name === name);
  const actor = persona === undefined ? undefined : actorOf(persona);
  if (actor === undefined) throw new Error(`No persona ${name}`);
  return actor;
}

describe('entersRates is true only for a context of expenses.review without conditions', () => {
  test('a System Admin and a Treasurer are drawn the forms', () => {
    expect(entersRates(actorNamed('system admin'))).toBe(true);
    expect(entersRates(actorNamed('treasurer of the organisation'))).toBe(true);
    expect(entersRates(actorNamed('treasurer of season A'))).toBe(true);
  });

  test('a Director and a Coordinator, who hold it under entered_by_treasurer, and a role without it are not', () => {
    expect(entersRates(actorNamed('director'))).toBe(false);
    expect(entersRates(actorNamed('coordinator of the organisation'))).toBe(false);
    expect(entersRates(actorNamed('coordinator of season A'))).toBe(false);
    expect(entersRates(actorNamed('editor'))).toBe(false);
  });
});

describe('loadShownAmounts uses the stored base figure unless ?in differs or ?at is asked', () => {
  const row = {
    id: EXPENSE,
    current: { number: 1, money: { amountMinor: 1000, currency: 'MDL' }, spentOn: '2026-02-10' },
  } as unknown as ExpenseRow;
  const POOL = {} as unknown as pg.Pool;
  const ACTOR = actorNamed('treasurer of the organisation');
  const converts = (): Statement[] => statements.filter((each) => each.text.includes('fx_convert'));

  async function shown(ask: { in: 'EUR' | 'USD' | undefined; at: string | undefined }) {
    statements.length = 0;
    stored = { base_currency: 'USD', base_minor: '100', rate_on: '2026-02-12' };
    const all = await loadShownAmounts(POOL, ACTOR, [row], ask, 'USD');
    return all.byExpense.get(EXPENSE);
  }

  test('with no ask, and with the base currency asked, the stored figure is shown and nothing is worked out', async () => {
    for (const ask of [
      { in: undefined, at: undefined },
      { in: 'USD' as const, at: undefined },
    ]) {
      const one = await shown(ask);
      expect(one?.shown?.money).toEqual({ amountMinor: 100, currency: 'USD' });
      expect(converts()).toHaveLength(0);
    }
  });

  test('another currency is worked out again at the stored rate’s day', async () => {
    const one = await shown({ in: 'EUR', at: undefined });
    expect(one?.shown?.money).toEqual({ amountMinor: 777, currency: 'EUR' });
    expect(converts()).toHaveLength(1);
    expect(converts()[0]?.values[3]).toEqual(['2026-02-12']);
    expect(converts()[0]?.values[4]).toBe('EUR');
  });

  test('a day asked is worked out again at that day, in the currency it was stored in', async () => {
    const one = await shown({ in: undefined, at: '2026-02-01' });
    expect(one?.shown?.money).toEqual({ amountMinor: 777, currency: 'USD' });
    expect(converts()[0]?.values[3]).toEqual(['2026-02-01']);
  });
});

describe('the rates of a day are written from one form, with one reason', () => {
  const EUR = '5eed0399-0000-4000-8000-0000000000a1';
  const USD = '5eed0399-0000-4000-8000-0000000000a2';
  const form = (fields: Record<string, string>) =>
    new URLSearchParams({ action: 'rate.day', day: '2026-03-02', note: '', ...fields });
  const post = async (
    of: typeof rates,
    fields: Record<string, string>,
  ): Promise<{ done: unknown; written: unknown[][] }> => {
    statements.length = 0;
    rates = of;
    const done = await performRateAction(CLIENT, form(fields)).catch((error: unknown) => error);
    const written = statements.filter((each) => each.text.includes('insert into fx_rate'));
    return { done, written: written.map((each) => each.values) };
  };
  const refused = (done: unknown): unknown => {
    const { code, fields } = done as FinanceError;
    return fields === undefined ? code : [code, [...fields].sort()];
  };
  /** The day as the form was drawn: a rate of the euro and one of the dollar, none of the leu. */
  const DAY = [
    { id: EUR, currency: 'EUR', rate: '19.4000' },
    { id: USD, currency: 'USD', rate: '17.1000' },
  ];
  const AS_DRAWN = {
    'rate-EUR': '19.40',
    'replaces-EUR': EUR,
    'rate-USD': '17.10',
    'replaces-USD': USD,
  };

  test('a post of another action is UnknownAction, and writes nothing', async () => {
    for (const action of ['rate.correct', 'rate.enter', '']) {
      const { done, written } = await post(DAY, { ...AS_DRAWN, action, 'rate-EUR': '19.5' });
      expect(done, action).toBeInstanceOf(UnknownAction);
      expect(written, action).toEqual([]);
    }
  });

  test('a rate that was changed corrects the one it stood for, and the one left as it was is left alone', async () => {
    const { done, written } = await post(DAY, {
      ...AS_DRAWN,
      'rate-EUR': '19,55',
      note: 'Example: bank site',
    });
    expect(done).toEqual({ day: '2026-03-02', written: 1 });
    expect(written).toEqual([['2026-03-02', 'EUR', '19.55', 'Example: bank site', EUR]]);
  });

  test('a rate that was not there is entered, and corrects none', async () => {
    const { done, written } = await post(DAY, { ...AS_DRAWN, 'rate-RON': '3.9', note: 'Example' });
    expect(done).toEqual({ day: '2026-03-02', written: 1 });
    expect(written).toEqual([['2026-03-02', 'RON', '3.9', 'Example', null]]);
  });

  test('a change without its reason, an empty rate where one stood and a new day without any are refused by field', async () => {
    const without = await post(DAY, { ...AS_DRAWN, 'rate-EUR': '19.55' });
    expect(refused(without.done)).toEqual(['invalid', ['note']]);
    const emptied = await post(DAY, { ...AS_DRAWN, 'rate-USD': '', note: 'Example' });
    expect(refused(emptied.done)).toEqual(['invalid', ['rate-USD']]);
    const none = await post([], { note: 'Example' });
    expect(refused(none.done)).toEqual(['invalid', ['rate-EUR']]);
    for (const { written } of [without, emptied, none]) expect(written).toEqual([]);
  });

  test('a rate somebody corrected in the meantime is stale, and one of another currency is none of this field', async () => {
    const corrected = [{ ...DAY[0], current: false }, DAY[1]] as typeof DAY;
    const changed = { ...AS_DRAWN, 'rate-EUR': '19.55', note: 'Example' };
    for (const [name, of, fields] of [
      ['corrected', corrected, changed],
      ['gone', [DAY[1]] as typeof DAY, changed],
      ['of another', DAY, { ...changed, 'replaces-EUR': USD }],
    ] as const) {
      const { done, written } = await post([...of], fields);
      expect(refused(done), name).toBe('stale');
      expect(written, name).toEqual([]);
    }
  });
});

describe('rateLineText turns a rate below 1 the other way round', () => {
  const t: Translate = (key, values) => `${key} ${JSON.stringify(values)}`;
  const line = (from: string, to: string, rate: string) =>
    rateLineText(t, 'en', { from, to, rate });

  test('a rate of one or more is read as it is', () => {
    expect(line('EUR', 'MDL', '19.6543')).toContain('"from":"EUR","rate":"19.6543","to":"MDL"');
    expect(line('EUR', 'MDL', '1')).toContain('"from":"EUR","rate":"1.0000","to":"MDL"');
  });

  test('a rate below one is read from the other side', () => {
    expect(line('MDL', 'EUR', '0.25')).toContain('"from":"EUR","rate":"4.0000","to":"MDL"');
    expect(line('MDL', 'USD', '0.5')).toContain('"from":"USD","rate":"2.0000","to":"MDL"');
  });
});
