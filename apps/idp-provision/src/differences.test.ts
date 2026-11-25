import { describe, expect, test } from 'vitest';

import { differingKeys, pick, satisfies } from './differences.ts';

describe('satisfies', () => {
  test('compares plain values by identity', () => {
    expect(satisfies('a', 'a')).toBe(true);
    expect(satisfies(1, 1)).toBe(true);
    expect(satisfies(null, null)).toBe(true);
    expect(satisfies('1', 1)).toBe(false);
    expect(satisfies(undefined, null)).toBe(false);
    expect(satisfies(undefined, false)).toBe(false);
  });

  test('ignores keys the provider holds beyond the wanted ones', () => {
    expect(satisfies({ a: 1, extra: true }, { a: 1 })).toBe(true);
    expect(satisfies({ outer: { a: 1, extra: true } }, { outer: { a: 1 } })).toBe(true);
  });

  test('finds a difference at any depth', () => {
    expect(satisfies({ outer: { a: 1 } }, { outer: { a: 2 } })).toBe(false);
    expect(satisfies({ outer: {} }, { outer: { a: 1 } })).toBe(false);
    expect(satisfies({}, { outer: { a: 1 } })).toBe(false);
  });

  test('wants an array of the same length and order', () => {
    expect(satisfies(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(satisfies(['b', 'a'], ['a', 'b'])).toBe(false);
    expect(satisfies(['a', 'b', 'c'], ['a', 'b'])).toBe(false);
    expect(satisfies(['a'], ['a', 'b'])).toBe(false);
    expect(satisfies([], [])).toBe(true);
  });

  test('compares the objects inside an array key by key', () => {
    expect(satisfies([{ id: 1, extra: true }], [{ id: 1 }])).toBe(true);
    expect(satisfies([{ id: 2 }], [{ id: 1 }])).toBe(false);
  });

  test('never takes one kind of value for another', () => {
    expect(satisfies('text', { a: 1 })).toBe(false);
    expect(satisfies(null, { a: 1 })).toBe(false);
    expect(satisfies({ 0: 'a', length: 1 }, ['a'])).toBe(false);
    expect(satisfies(['a'], { 0: 'a' })).toBe(false);
    expect(satisfies(null, {})).toBe(false);
  });
});

describe('differingKeys', () => {
  test('lists the top-level keys that are not satisfied, in the order wanted', () => {
    const current = { color: { primary: '#000' }, mode: 'a', kept: [1, 2] };
    const wanted = { mode: 'b', color: { primary: '#fff' }, kept: [1, 2], added: true };

    expect(differingKeys(current, wanted)).toEqual(['mode', 'color', 'added']);
  });

  test('treats an answer that is not an object as holding nothing', () => {
    expect(differingKeys(null, { a: 1 })).toEqual(['a']);
    expect(differingKeys(['a'], { a: 1 })).toEqual(['a']);
  });
});

describe('pick', () => {
  test('keeps the named entries only', () => {
    expect(pick({ a: 1, b: 2, c: 3 }, ['c', 'a'])).toEqual({ c: 3, a: 1 });
  });
});
