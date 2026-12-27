// The list of the expenses (docs/slices/P1-22.md, 3.6 "Expenses"; docs/slices/P1-23.md, section 10): what each chip holds, the
// teams in their order with what waits longest first, the round that Later and Next go, and what an address carries on
// from one expense to the next. Every name and sum is invented.
import { describe, expect, test } from 'vitest';

import {
  aroundOf,
  boardAskOf,
  chipOf,
  groupsOf,
  kept,
  nextToReview,
  rowsOf,
} from '../src/components/finance/expenses/board.ts';
import {
  BRIDGE,
  boardOf,
  expenseId,
  FOUNTAINS,
  ORCHARD,
  rowOf,
  SEASON,
  WAITING,
} from './support/expenses-world.ts';

const board = boardOf();
const ids = (...numbers: number[]): string[] => numbers.map(expenseId);
const asked = (query: string) => boardAskOf(new URLSearchParams(query));
const at = (address: string): URL => new URL(address, 'https://app.example.org');

describe('the chips', () => {
  const held = (chip: 'review' | 'asked' | 'all', from = board): string[] =>
    rowsOf(from, chip).map((row) => row.id);

  test('"To review" holds what waits for the reader, and not what they entered themselves', () => {
    const own = boardOf({ waiting: new Map([...WAITING].filter(([id]) => id !== expenseId(5))) });
    expect(held('review')).toEqual(ids(1, 2, 3, 4, 5));
    expect(held('review', own)).toEqual(ids(1, 2, 3, 4));
    expect(held('all', own)).toContain(expenseId(5));
  });

  test('whoever reviews nothing finds under it what was sent and is not answered', () => {
    expect(held('review', boardOf({ waiting: undefined }))).toEqual(ids(1, 2, 3, 4, 5));
  });

  test('"Question asked" holds the questions, and "All" every expense', () => {
    expect(held('asked')).toEqual(ids(6));
    expect(held('all')).toHaveLength(board.rows.length);
  });

  test('a state that no chip names narrows "All" and counts among the filters', () => {
    const ask = asked('state=accepted&team=pot&in=EUR');
    expect(ask).toMatchObject({ chip: 'all', set: 3 });
    expect(rowsOf(board, 'all', ask.filter.state).map((row) => row.id)).toEqual(ids(7, 8));
    expect(asked('state=submitted')).toEqual({ chip: 'review', filter: {}, set: 0 });
  });

  test('without one in the address, the chip is the one that holds the open expense', () => {
    const none = asked('');
    expect(chipOf(none, board)).toBe('review');
    expect(chipOf(none, board, expenseId(3))).toBe('review');
    expect(chipOf(none, board, expenseId(6))).toBe('asked');
    expect(chipOf(none, board, expenseId(7))).toBe('all');
    // Filters alone, as the figures of the overview link, look through every expense.
    expect(chipOf(asked('category=5eed0005-0000-4000-8000-000000000001'), board)).toBe('all');
    expect(chipOf(asked('state=queried'), board, expenseId(3))).toBe('asked');
  });
});

describe('the teams', () => {
  test('stand in the order of the season, the pot last, and in each what waits longest is first', () => {
    const groups = groupsOf(rowsOf(board, 'review'), 'review', board);
    expect(groups.map(({ team, name, rows }) => [team, name, rows.map((row) => row.id)])).toEqual([
      [FOUNTAINS, 'Trei Fântâni', ids(4)],
      [ORCHARD, 'Livada Veche', ids(2, 1)],
      [BRIDGE, 'Podul Vechi', ids(3)],
      [null, undefined, ids(5)],
    ]);
  });

  test('under "All" the rows of a team stay as they were read, the latest first', () => {
    const rows = [rowOf(1), rowOf(2), rowOf(9)];
    expect(groupsOf(rows, 'all', board).map((group) => group.rows)).toEqual([rows]);
  });

  test('a team that is not among those of the reader stands before the pot, without a name', () => {
    const elsewhere = '5eed0003-0000-4000-8000-000000000099';
    const rows = [rowOf(5), { ...rowOf(1), team: elsewhere }, rowOf(3)];
    expect(groupsOf(rows, 'all', board).map(({ team, name }) => [team, name])).toEqual([
      [BRIDGE, 'Podul Vechi'],
      [elsewhere, undefined],
      [null, undefined],
    ]);
  });
});

describe('Later and Next', () => {
  const order = ids(4, 2, 1, 3, 5);

  test('go round, so that the last leads to the first again', () => {
    expect(aroundOf(order, expenseId(2))).toEqual({
      at: 2,
      total: 5,
      previous: expenseId(4),
      next: expenseId(1),
    });
    expect(aroundOf(order, expenseId(5))?.next).toBe(expenseId(4));
    expect(aroundOf(order, expenseId(4))?.previous).toBe(expenseId(5));
  });

  test('lead nowhere from the only one, and an expense out of the list has no place in it', () => {
    expect(aroundOf(ids(4), expenseId(4))).toEqual({
      at: 1,
      total: 1,
      previous: undefined,
      next: undefined,
    });
    expect(aroundOf(order, expenseId(7))).toBeUndefined();
  });

  test('after an answer the next one opens, and at the end those that were passed over', () => {
    const waiting = new Set(order);
    expect(nextToReview(order, waiting, expenseId(2))).toBe(expenseId(1));
    // 4 and 2 were left for later, 1 and 3 answered: the last leads back to the first of the two.
    expect(nextToReview(order, new Set(ids(4, 2, 5)), expenseId(5))).toBe(expenseId(4));
  });

  test('one that somebody else answered meanwhile is not opened', () => {
    expect(nextToReview(order, new Set(ids(4, 2, 3, 5)), expenseId(2))).toBe(expenseId(3));
  });

  test('a narrowed list that is done leads to what waits outside it, and to none when nothing does', () => {
    const waiting = new Set(ids(4, 2, 1));
    expect(nextToReview(ids(2), waiting, expenseId(2))).toBe(expenseId(4));
    expect(nextToReview(ids(2), new Set(ids(2)), expenseId(2))).toBeUndefined();
  });
});

describe('what an address carries on', () => {
  test('the chip and the filters, and neither the open sheet nor what was done', () => {
    const url = at('/money/expenses?state=queried&team=pot&ask=reject&done=review.accepted&of=x');
    expect(kept(url)).toEqual({ state: 'queried', team: 'pot' });
  });

  test('the season when it is not the one shown unasked, or when the address names it', () => {
    expect(kept(at('/money/expenses'), SEASON)).toEqual({});
    expect(kept(at('/money/expenses'), { ...SEASON, featured: false })).toEqual({
      season: SEASON.id,
    });
    expect(kept(at(`/money/expenses?season=${SEASON.id}`), SEASON)).toEqual({ season: SEASON.id });
  });

  test('from Today only that it came from there', () => {
    expect(kept(at('/money/expenses/x?from=today&state=queried'), SEASON)).toEqual({
      from: 'today',
    });
  });
});
