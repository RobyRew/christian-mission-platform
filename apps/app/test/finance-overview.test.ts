/**
 * What the overview of a season's money says before its tables (docs/slices/P3-01.md;
 * components/finance/overview.ts): the season's sum in one currency, what it leaves out, and what waits.
 */
import type { Figures } from '@platform/season/finance/summary';
import { describe, expect, test } from 'vitest';

import { countIn, seasonSpending } from '../src/components/finance/overview.ts';

type Spending = Figures['spending'][number];

function spending(
  state: Spending['state'],
  count: number,
  minor: number,
  currency: 'EUR' | 'RON' = 'EUR',
  unrated = 0,
): Spending {
  return {
    state,
    count,
    unrated,
    money: { amountMinor: minor, currency },
    base: { amountMinor: minor, currency },
  };
}

function part(team: string | null, groups: Spending[]): Figures {
  return {
    team,
    allocationMinor: null,
    advances: [],
    unconfirmed: 0,
    spending: groups,
    flagged: 0,
  };
}

describe('seasonSpending', () => {
  test('sums accepted, to review and with a question, each apart, over the teams and the pot; a rejected one is no spending', () => {
    const parts = [
      part('one', [spending('accepted', 2, 10_000), spending('submitted', 1, 500)]),
      part('two', [spending('queried', 1, 250), spending('rejected', 3, 9_999)]),
      part(null, [spending('accepted', 1, 2_000)]),
    ];
    expect(seasonSpending(parts, 'EUR')).toEqual({
      acceptedMinor: 12_000,
      submittedMinor: 500,
      queriedMinor: 250,
      uncounted: 0,
    });
  });

  test('adds no amount of another base currency, and counts its expenses as left out', () => {
    const parts = [
      part('one', [spending('accepted', 2, 10_000), spending('submitted', 4, 70_000, 'RON')]),
    ];
    expect(seasonSpending(parts, 'EUR')).toEqual({
      acceptedMinor: 10_000,
      submittedMinor: 0,
      queriedMinor: 0,
      uncounted: 4,
    });
  });

  test('counts the expenses without a rate as left out, but not the rejected ones', () => {
    const parts = [
      part('one', [
        spending('accepted', 3, 10_000, 'EUR', 1),
        spending('rejected', 2, 0, 'EUR', 2),
        spending('rejected', 2, 0, 'RON'),
      ]),
    ];
    expect(seasonSpending(parts, 'EUR').uncounted).toBe(1);
  });

  test('a season without an expense comes to nothing', () => {
    expect(seasonSpending([part('one', [])], 'EUR')).toEqual({
      acceptedMinor: 0,
      submittedMinor: 0,
      queriedMinor: 0,
      uncounted: 0,
    });
  });
});

test('countIn counts the expenses of one state over every part and currency', () => {
  const parts = [
    part('one', [spending('submitted', 2, 100), spending('submitted', 1, 100, 'RON')]),
    part(null, [spending('submitted', 4, 100), spending('accepted', 9, 100)]),
  ];
  expect([countIn(parts, 'submitted'), countIn(parts, 'queried')]).toEqual([7, 0]);
});
