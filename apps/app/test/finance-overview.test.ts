/**
 * What the overview of a season's money says before its tables (docs/slices/P3-01.md;
 * components/finance/overview.ts): the season's sum in one currency, what it leaves out, and what waits.
 */
import type { Figures } from '@platform/season/finance/summary';
import { describe, expect, test } from 'vitest';

import {
  budgetParts,
  countIn,
  leftIn,
  sameShare,
  seasonSpending,
} from '../src/components/finance/overview.ts';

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

describe('budgetParts', () => {
  const spent = {
    acceptedMinor: 701_000,
    submittedMinor: 5_000,
    queriedMinor: 1_400,
    uncounted: 0,
  };

  test('the four parts make the budget: accepted, to review with a question open or not, with the leaders, the rest', () => {
    const parts = budgetParts(1_240_000, spent, 214_000);
    expect(parts).toEqual({
      leftMinor: 532_600,
      acceptedMinor: 701_000,
      reviewMinor: 6_400,
      carriedMinor: 214_000,
      restMinor: 318_600,
    });
    expect(parts.acceptedMinor + parts.reviewMinor + parts.carriedMinor + parts.restMinor).toBe(
      1_240_000,
    );
  });

  test('the cash the leaders carry is money that is left, and more than is left leaves nothing for the last part', () => {
    expect(budgetParts(1_240_000, spent, 0).leftMinor).toBe(532_600);
    expect(budgetParts(710_000, spent, 214_000)).toMatchObject({ leftMinor: 2_600, restMinor: 0 });
    expect(budgetParts(700_000, spent, 0)).toMatchObject({ leftMinor: -7_400, restMinor: 0 });
  });
});

describe('leftIn and sameShare', () => {
  test('nothing is said to be left without a sum, or while an expense has no rate', () => {
    const own = { ...part('one', [spending('accepted', 1, 2_000)]), allocationMinor: 50_000 };
    expect(leftIn(own, 'EUR')).toBe(48_000);
    expect(leftIn({ ...own, allocationMinor: null }, 'EUR')).toBeUndefined();
    expect(
      leftIn({ ...own, spending: [spending('submitted', 1, 2_000, 'EUR', 1)] }, 'EUR'),
    ).toBeUndefined();
  });

  test('one sum over the table only when every team that has a sum has the same', () => {
    const of = (allocationMinor: number | null) => ({ ...part('one', []), allocationMinor });
    expect(sameShare([of(50_000), of(50_000), of(null)])).toBe(50_000);
    expect(sameShare([of(50_000), of(40_000)])).toBeUndefined();
    expect(sameShare([of(50_000), of(null)])).toBeUndefined();
    expect(sameShare([])).toBeUndefined();
  });
});
