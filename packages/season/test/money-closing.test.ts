// The order of the review queue and the balance of a team while something waits (docs/slices/P3-04.md), decided
// from what was read. Every id is invented.
import { describe, expect, test } from 'vitest';

import { balancesOf, type LedgerLine, type TeamLedger } from '../src/finance/reconciliation.ts';
import { placeIn } from '../src/finance/review.ts';

describe('placeIn', () => {
  const queue = [{ id: 'first' }, { id: 'second' }, { id: 'third' }];

  test('each entry leads to the one after it, so that every one of three is reached', () => {
    expect(placeIn(queue, 'first')).toEqual({
      number: 1,
      total: 3,
      previous: 'third',
      next: 'second',
    });
    expect(placeIn(queue, 'second')).toEqual({
      number: 2,
      total: 3,
      previous: 'first',
      next: 'third',
    });
    expect(placeIn(queue, 'third')).toEqual({
      number: 3,
      total: 3,
      previous: 'second',
      next: 'first',
    });
  });

  test('one that stands alone, or is not in the queue, has no place', () => {
    expect(placeIn([{ id: 'first' }], 'first')).toBeUndefined();
    expect(placeIn(queue, 'fourth')).toBeUndefined();
    expect(placeIn([], 'first')).toBeUndefined();
  });
});

describe('balancesOf', () => {
  const line = (values: Partial<LedgerLine>): LedgerLine => ({
    currency: 'MDL',
    handed: 0,
    advance: 0,
    own: 0,
    other: 0,
    balance: 0,
    ...values,
  });
  const ledger = (values: Partial<TeamLedger>): TeamLedger => ({
    team: 'team',
    live: [],
    pending: 0,
    waiting: [],
    reconciliation: null,
    ...values,
  });

  test('with nothing waiting the balance is the ledger’s own', () => {
    const settled = line({ handed: 500_000, advance: 240_000, balance: 260_000 });
    expect(balancesOf(ledger({ live: [settled] }))).toEqual([
      { currency: 'MDL', line: settled, waiting: null, balance: 260_000 },
    ]);
  });

  test('cash not confirmed and expenses not decided are counted as a condition, never as owed', () => {
    const spent = line({ advance: 125_050, balance: -125_050 });
    const [balance] = balancesOf(
      ledger({
        live: [spent],
        pending: 5,
        waiting: [{ currency: 'MDL', cash: 800_000, expenses: 125_150 }],
      }),
    );
    expect(balance).toEqual({
      currency: 'MDL',
      line: spent,
      waiting: { cash: 800_000, expenses: 125_150 },
      balance: 549_800,
    });
  });

  test('a currency in which something only waits has its line, and one with nothing waiting is not final either', () => {
    const euro = line({ currency: 'EUR', handed: 10_000, balance: 10_000 });
    expect(
      balancesOf(
        ledger({
          live: [euro],
          pending: 1,
          waiting: [{ currency: 'MDL', cash: 800_000, expenses: 0 }],
        }),
      ),
    ).toEqual([
      { currency: 'EUR', line: euro, waiting: { cash: 0, expenses: 0 }, balance: 10_000 },
      {
        currency: 'MDL',
        line: line({}),
        waiting: { cash: 800_000, expenses: 0 },
        balance: 800_000,
      },
    ]);
  });
});
