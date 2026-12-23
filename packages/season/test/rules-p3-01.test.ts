import type { Queryable } from '@platform/db/context';
import { describe, expect, test } from 'vitest';

import { FinanceError, financeRefusalOf } from '../src/finance/errors.ts';
import {
  type ExpenseField,
  expenseChoices,
  type ExpenseState,
  readExpenseValues,
} from '../src/finance/expenses.ts';
import { readMinor, readText } from '../src/finance/money.ts';
import { type Figures, leftOf, readFigures, spentBy } from '../src/finance/summary.ts';

// docs/hardening.md, "P3-01 — budgets and expenses": the rules of the season package's finance files that need
// no database, each written from its sentence. A refusal is read beside an input that goes through.

/** The code and fields of the refusal `work` throws. */
function refusalOf(work: () => unknown): { code: string; fields: string[] | undefined } {
  try {
    work();
  } catch (error) {
    if (error instanceof FinanceError) return { code: error.code, fields: error.fields };
    throw error;
  }
  throw new Error('The call was not refused');
}

describe('readMinor reads signed, positive amounts of two decimals up to 1e11, with commas', () => {
  test('whole units, a point or a comma and one or two decimals, and nothing else', () => {
    expect(readMinor('12', 'amount')).toBe(1200);
    expect(readMinor('12.5', 'amount')).toBe(1250);
    expect(readMinor('12,05', 'amount')).toBe(1205);
    expect(readMinor(' 1 000,10 ', 'amount')).toBe(100010);
    for (const written of ['12.345', '1,2,3', '12.', '.5', 'twelve', '', '1e3', '+5']) {
      expect(
        refusalOf(() => readMinor(written, 'amount')),
        written,
      ).toEqual({
        code: 'invalid',
        fields: ['amount'],
      });
    }
    expect(refusalOf(() => readMinor(1250, 'amount'))).toEqual({
      code: 'invalid',
      fields: ['amount'],
    });
  });

  test('a negative amount only where signed is given, and never zero when signed or positive', () => {
    expect(refusalOf(() => readMinor('-5', 'amount'))).toEqual({
      code: 'invalid',
      fields: ['amount'],
    });
    expect(readMinor('-5,50', 'amount', { signed: true })).toBe(-550);
    expect(readMinor('5,50', 'amount', { signed: true })).toBe(550);
    expect(refusalOf(() => readMinor('0', 'amount', { signed: true }))).toEqual({
      code: 'invalid',
      fields: ['amount'],
    });
    expect(refusalOf(() => readMinor('0.00', 'amount', { positive: true }))).toEqual({
      code: 'invalid',
      fields: ['amount'],
    });
    // A budget, a line and an allocation may be zero.
    expect(readMinor('0', 'amount')).toBe(0);
  });

  test('1e11 minor units is the most, in either sign', () => {
    expect(readMinor('1000000000', 'amount')).toBe(100_000_000_000);
    expect(readMinor('-1000000000', 'amount', { signed: true })).toBe(-100_000_000_000);
    for (const written of ['1000000000.01', '9999999999999']) {
      expect(
        refusalOf(() => readMinor(written, 'amount')),
        written,
      ).toEqual({
        code: 'invalid',
        fields: ['amount'],
      });
    }
  });
});

describe('readText counts code points and refuses control characters', () => {
  test('a limit counts characters as the database does, not UTF-16 units', () => {
    const astral = '\u{1F600}'.repeat(120);
    expect(readText(astral, 'merchant', 120)).toBe(astral);
    expect(refusalOf(() => readText(`${astral}\u{1F600}`, 'merchant', 120))).toEqual({
      code: 'invalid',
      fields: ['merchant'],
    });
    expect(readText('   ', 'merchant', 120)).toBeNull();
  });

  test('a control character is refused, a line break only where lines are allowed', () => {
    for (const written of ['Example\u0007Shop', 'Example\u0000Shop', 'Example\u007fShop']) {
      expect(
        refusalOf(() => readText(written, 'merchant', 120)),
        written,
      ).toEqual({
        code: 'invalid',
        fields: ['merchant'],
      });
      expect(() => readText(written, 'note', 120, { lines: true }), written).toThrow(FinanceError);
    }
    expect(refusalOf(() => readText('One\nTwo', 'merchant', 120))).toEqual({
      code: 'invalid',
      fields: ['merchant'],
    });
    expect(readText('One\r\nTwo', 'note', 120, { lines: true })).toBe('One\nTwo');
  });
});

const CATEGORY = 'ca7e0000-0000-4000-8000-000000000001';

function form(
  overrides: Partial<Record<ExpenseField, unknown>> = {},
): Record<ExpenseField, unknown> {
  return {
    amount: '12,50',
    currency: 'EUR',
    spentOn: '2027-07-01',
    category: CATEGORY,
    merchant: 'Example Shop',
    document: 'invoice',
    paidFrom: 'own',
    note: '',
    ...overrides,
  };
}

describe('readExpenseValues needs a note without a document and names every field at fault', () => {
  test('a document of none needs a note, any other does not', () => {
    expect(refusalOf(() => readExpenseValues(form({ document: 'none' })))).toEqual({
      code: 'invalid',
      fields: ['note'],
    });
    expect(readExpenseValues(form({ document: 'none', note: 'Paid at a market stall' })).note).toBe(
      'Paid at a market stall',
    );
    expect(readExpenseValues(form({ document: 'voucher' })).note).toBeNull();
  });

  test('every field at fault is named, once', () => {
    const refusal = refusalOf(() =>
      readExpenseValues({
        amount: 'x',
        currency: 'GBP',
        spentOn: '2027-02-30',
        category: 'not an id',
        merchant: 'a\u0007b',
        document: 'letter',
        paidFrom: 'gift',
        note: 'b\u0007c',
      }),
    );
    expect(refusal.code).toBe('invalid');
    expect([...(refusal.fields ?? [])].sort()).toEqual(
      [
        'amount',
        'category',
        'currency',
        'document',
        'merchant',
        'note',
        'paidFrom',
        'spentOn',
      ].sort(),
    );
    // A single fault names that field alone.
    expect(refusalOf(() => readExpenseValues(form({ currency: 'GBP' }))).fields).toEqual([
      'currency',
    ]);
  });
});

describe('expenseChoices: revise, submit and answer are the author, correct is for an accepted original', () => {
  const AUTHOR = 'aaaaaaaa-0000-4000-8000-000000000001';
  const OTHER = 'aaaaaaaa-0000-4000-8000-000000000002';
  const choices = (
    state: ExpenseState,
    person: string,
    enters = true,
    corrects: string | null = null,
  ): ReturnType<typeof expenseChoices> =>
    expenseChoices({ author: AUTHOR, state, corrects }, person, enters);

  test('the author revises a draft, submitted or queried expense, submits a draft and answers a query', () => {
    expect(choices('draft', AUTHOR)).toEqual({
      revise: true,
      submit: true,
      answer: false,
      correct: false,
    });
    expect(choices('submitted', AUTHOR)).toEqual({
      revise: true,
      submit: false,
      answer: false,
      correct: false,
    });
    expect(choices('queried', AUTHOR)).toEqual({
      revise: true,
      submit: false,
      answer: true,
      correct: false,
    });
    expect(choices('accepted', AUTHOR).revise).toBe(false);
    expect(choices('rejected', AUTHOR).revise).toBe(false);
  });

  test('someone else, or someone who does not enter expenses, gets none of the author forms', () => {
    for (const state of ['draft', 'submitted', 'queried'] as const) {
      expect(choices(state, OTHER)).toEqual({
        revise: false,
        submit: false,
        answer: false,
        correct: false,
      });
      expect(choices(state, AUTHOR, false)).toEqual({
        revise: false,
        submit: false,
        answer: false,
        correct: false,
      });
    }
  });

  test('a correcting entry is offered for an accepted original that is not itself a correction, to whoever enters', () => {
    expect(choices('accepted', OTHER).correct).toBe(true);
    expect(choices('accepted', AUTHOR).correct).toBe(true);
    expect(choices('accepted', OTHER, true, 'ffffffff-0000-4000-8000-000000000001').correct).toBe(
      false,
    );
    expect(choices('accepted', OTHER, false).correct).toBe(false);
    for (const state of ['draft', 'submitted', 'queried', 'rejected'] as const) {
      expect(choices(state, OTHER).correct, state).toBe(false);
    }
  });
});

describe('financeRefusalOf maps each named constraint to its code and field', () => {
  const CHECKS: [string, string, string[] | undefined][] = [
    ['money_archived', 'archived', undefined],
    ['allocation_over', 'over_budget', ['reason']],
    ['budget_under', 'under_budget', ['reason']],
    ['budget_currency', 'currency_fixed', ['currency']],
    ['cash_advance_leader', 'not_leader', ['leader']],
    ['cash_advance_self', 'self', undefined],
    ['cash_advance_confirm', 'not_yours', undefined],
    ['cash_advance_done', 'done', undefined],
    ['cash_advance_void_reach', 'not_found', undefined],
    ['expense_author', 'not_yours', undefined],
    ['expense_state', 'state', undefined],
    ['expense_self', 'self', undefined],
    ['expense_stale', 'stale', undefined],
    ['expense_category', 'category', ['category']],
    ['expense_amount', 'correction', ['amount']],
    ['expense_currency', 'correction', ['currency']],
    ['expense_corrects', 'correction', undefined],
    ['expense_date', 'future', ['spentOn']],
    ['expense_revision_note', 'invalid', ['note']],
    ['expense_event_note', 'invalid', ['note']],
  ];

  test.each(CHECKS)('the check %s is %s', (constraint, code, fields) => {
    const refusal = financeRefusalOf({ code: '23514', constraint });
    expect(refusal?.code).toBe(code);
    expect(refusal?.fields).toEqual(fields);
  });

  test('a unique index names its field, and what no guard names is invalid, not found or nothing', () => {
    expect(
      financeRefusalOf({ code: '23505', constraint: 'expense_category_name' })?.fields,
    ).toEqual(['nameEn']);
    expect(financeRefusalOf({ code: '23505', constraint: 'allocation_once' })?.fields).toEqual([
      'team',
    ]);
    expect(financeRefusalOf({ code: '23505', constraint: 'elsewhere' })?.code).toBe('taken');
    expect(financeRefusalOf({ code: '23514', constraint: 'elsewhere' })?.code).toBe('invalid');
    expect(financeRefusalOf({ code: '23503' })?.code).toBe('not_found');
    expect(financeRefusalOf({ code: '42501' })?.code).toBe('not_found');
    expect(financeRefusalOf({ code: '22P02' })?.code).toBe('invalid');
    expect(financeRefusalOf({ code: '08006' })).toBeUndefined();
    expect(financeRefusalOf('refused')).toBeUndefined();
    // The driver's message is not passed on.
    expect(
      financeRefusalOf({ code: '23514', constraint: 'budget_under', message: 'row 1234' })?.message,
    ).not.toContain('1234');
  });
});

function figures(overrides: Partial<Figures>): Figures {
  return {
    team: null,
    allocationMinor: null,
    advances: [],
    unconfirmed: 0,
    spending: [],
    flagged: 0,
    ...overrides,
  };
}

const part = (
  state: ExpenseState,
  currency: 'MDL' | 'EUR' | 'USD' | 'RON',
  amountMinor: number,
  base: { currency: 'MDL' | 'EUR' | 'USD' | 'RON'; amountMinor: number },
): Figures['spending'][number] => ({
  state,
  money: { amountMinor, currency },
  count: 1,
  base,
  unrated: 0,
});

describe('spentBy, leftOf and readFigures give totals per currency', () => {
  const spending = [
    part('accepted', 'MDL', 10_000, { currency: 'USD', amountMinor: 550 }),
    part('accepted', 'EUR', 2_000, { currency: 'USD', amountMinor: 2_200 }),
    part('submitted', 'EUR', 1_000, { currency: 'USD', amountMinor: 1_100 }),
    part('queried', 'MDL', 5_000, { currency: 'USD', amountMinor: 275 }),
    part('rejected', 'MDL', 9_000, { currency: 'USD', amountMinor: 495 }),
    part('accepted', 'RON', 700, { currency: 'RON', amountMinor: 700 }),
  ];

  test('spentBy adds the states asked for in each original currency, in the order of the codes', () => {
    const total = figures({ spending });
    expect(spentBy(total, ['accepted'])).toEqual([
      { currency: 'EUR', amountMinor: 2_000 },
      { currency: 'MDL', amountMinor: 10_000 },
      { currency: 'RON', amountMinor: 700 },
    ]);
    expect(spentBy(total, ['submitted', 'queried'])).toEqual([
      { currency: 'EUR', amountMinor: 1_000 },
      { currency: 'MDL', amountMinor: 5_000 },
    ]);
    expect(spentBy(total, [])).toEqual([]);
  });

  test('leftOf takes accepted and waiting spending in the allocation currency only, and none without an allocation', () => {
    const total = figures({ allocationMinor: 10_000, spending });
    // 550 + 2200 + 1100 + 275 in USD; the rejected one and the amount rated in RON are not counted.
    expect(leftOf(total, 'USD')).toBe(10_000 - 4_125);
    expect(leftOf(total, 'RON')).toBe(10_000 - 700);
    expect(leftOf(total, 'EUR')).toBe(10_000);
    expect(leftOf(figures({ spending }), 'USD')).toBeNull();
  });

  test('readFigures sums the rows of the database by team, state and currency', async () => {
    const team = '5eed0203-0021-4000-8000-000000000001';
    const asked: string[] = [];
    const client = {
      query: (text: string) => {
        asked.push(text);
        if (text.includes('from allocation')) {
          return Promise.resolve({
            rows: [
              { team, amount_minor: '350000' },
              { team: null, amount_minor: '200000' },
            ],
          });
        }
        if (text.includes('from cash_advance')) {
          return Promise.resolve({
            rows: [
              { team, currency: 'EUR', amount_minor: '1000', unconfirmed: 1 },
              { team, currency: 'USD', amount_minor: '2500', unconfirmed: 0 },
            ],
          });
        }
        return Promise.resolve({
          rows: [
            {
              team,
              state: 'accepted',
              currency: 'MDL',
              amount_minor: '10000',
              count: 2,
              flagged: 1,
              base_currency: 'USD',
              base_minor: '550',
              unrated: 0,
            },
            {
              team,
              state: 'submitted',
              currency: 'EUR',
              amount_minor: '3000',
              count: 1,
              flagged: 0,
              base_currency: 'USD',
              base_minor: '3300',
              unrated: 0,
            },
          ],
        });
      },
    } as unknown as Queryable;
    const read = await readFigures(client, '5eed0002-0000-4000-8000-000000000001', [team]);
    expect(asked).toHaveLength(3);
    expect(read.pot.allocationMinor).toBe(200_000);
    expect(read.teams).toHaveLength(1);
    const [north] = read.teams;
    expect(north?.allocationMinor).toBe(350_000);
    expect(north?.advances).toEqual([
      { currency: 'EUR', amountMinor: 1_000 },
      { currency: 'USD', amountMinor: 2_500 },
    ]);
    expect(north?.unconfirmed).toBe(1);
    expect(north?.flagged).toBe(1);
    expect(north ? spentBy(north, ['accepted', 'submitted']) : []).toEqual([
      { currency: 'EUR', amountMinor: 3_000 },
      { currency: 'MDL', amountMinor: 10_000 },
    ]);
    expect(north ? leftOf(north, 'USD') : null).toBe(350_000 - 550 - 3_300);
  });
});
