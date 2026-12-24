/**
 * The cash a leader has in hand and the share of an allocation that is spent (docs/slices/P3-01.md; FIN-02,
 * FIN-03), as the portal's page of a team shows them: each currency alone, and no sum where a rate is missing.
 */
import { describe, expect, test } from 'vitest';

import type { ExpenseState, PaidFrom } from '../src/finance/expenses.ts';
import type { Currency } from '../src/finance/money.ts';
import { cashOf, type Figures, shareOf } from '../src/finance/summary.ts';

const DAY = new Date('2026-12-01T10:00:00Z');

function handed(
  amountMinor: number,
  currency: Currency,
  state: 'confirmed' | 'waiting' | 'voided' = 'confirmed',
) {
  return {
    amountMinor,
    currency,
    confirmedAt: state === 'confirmed' ? DAY : null,
    voidedAt: state === 'voided' ? DAY : null,
  };
}

function paid(
  amountMinor: number,
  currency: Currency,
  state: ExpenseState = 'accepted',
  paidFrom: PaidFrom = 'advance',
) {
  return { state, current: { money: { amountMinor, currency }, paidFrom } };
}

describe('cashOf', () => {
  test('takes from the confirmed cash what was paid from it, reviewed or not, each currency alone', () => {
    const cash = cashOf(
      [handed(800_000, 'MDL'), handed(10_000, 'EUR'), handed(5_000, 'MDL', 'waiting')],
      [
        paid(125_050, 'MDL'),
        paid(-5_050, 'MDL', 'submitted'),
        paid(20_000, 'MDL', 'queried'),
        paid(1_000, 'MDL', 'draft'),
      ],
    );
    expect(cash).toEqual([
      {
        currency: 'EUR',
        handedMinor: 10_000,
        spentMinor: 0,
        acceptedMinor: 0,
        leftMinor: 10_000,
      },
      {
        currency: 'MDL',
        handedMinor: 800_000,
        spentMinor: 141_000,
        acceptedMinor: 125_050,
        leftMinor: 659_000,
      },
    ]);
  });

  test('a voided advance, a rejected expense, own money and another way of paying are no cash', () => {
    expect(
      cashOf(
        [handed(100, 'USD', 'voided')],
        [
          paid(900, 'USD', 'rejected'),
          paid(900, 'USD', 'accepted', 'own'),
          paid(9, 'RON', 'accepted', 'other'),
        ],
      ),
    ).toEqual([]);
  });

  test('more paid than confirmed is below zero, not hidden', () => {
    expect(cashOf([], [paid(500, 'MDL')])[0]?.leftMinor).toBe(-500);
  });
});

describe('shareOf', () => {
  const part = (
    state: ExpenseState,
    base: Currency,
    amountMinor: number,
    unrated = 0,
  ): Figures['spending'][number] => ({
    state,
    money: { currency: 'MDL', amountMinor },
    count: 1,
    base: { currency: base, amountMinor },
    unrated,
  });
  const figures = (spending: Figures['spending'], allocationMinor: number | null): Figures => ({
    team: null,
    allocationMinor,
    advances: [],
    unconfirmed: 0,
    spending,
    flagged: 0,
  });

  test('adds what is accepted and what waits, not a draft nor what was rejected', () => {
    const spending = [
      part('accepted', 'USD', 100),
      part('submitted', 'USD', 20),
      part('queried', 'USD', 3),
      part('draft', 'USD', 1_000, 1),
      part('rejected', 'USD', 1_000),
    ];
    expect(shareOf(figures(spending, 500), 'USD')).toEqual({ spentMinor: 123, totalMinor: 500 });
  });

  test('gives no sum when an expense has no rate, or was rated in another currency', () => {
    const spending = [part('accepted', 'USD', 100), part('submitted', 'USD', 0, 1)];
    expect(shareOf(figures(spending, 500), 'USD')).toEqual({ unrated: 1 });
    expect(shareOf(figures([part('accepted', 'EUR', 100)], 500), 'USD')).toEqual({ unrated: 1 });
  });

  test('is nothing without an allocation', () => {
    expect(shareOf(figures([], null), 'USD')).toBeUndefined();
  });
});
