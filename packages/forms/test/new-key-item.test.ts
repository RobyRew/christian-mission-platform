/**
 * The item prefix of `newKey` (docs/slices/P1-07.md, "The pieces": packages/forms; acceptance test 10):
 * `newKey('i')` makes the key of an item of a `rule_cards` card, of the form `^i[a-z0-9]{10}$`.
 */
import { describe, expect, test } from 'vitest';

import { newKey } from '../src/definition.ts';

const ITEM = /^i[a-z0-9]{10}$/;

describe('acceptance test 10: newKey("i")', () => {
  test('gives i and ten of a-z0-9', () => {
    for (let i = 0; i < 200; i += 1) {
      expect(newKey('i')).toMatch(ITEM);
    }
  });

  test('does not repeat itself over many draws', () => {
    const keys = new Set(Array.from({ length: 500 }, () => newKey('i')));
    expect(keys.size).toBe(500);
  });

  test('gives the same ten characters as the other prefixes for a fixed source of bytes', () => {
    const fixed = (length: number): Uint8Array => Uint8Array.from({ length }, (_, i) => i);
    const item = newKey('i', fixed);
    expect(item).toMatch(ITEM);
    expect(newKey('i', fixed)).toBe(item);
    expect(newKey('q', fixed)).toBe(`q${item.slice(1)}`);
    expect(newKey('b', fixed)).toBe(`b${item.slice(1)}`);
  });

  test('keeps the prefix q by default, so an item key is asked for by name', () => {
    expect(newKey()).toMatch(/^q[a-z0-9]{10}$/);
    expect(newKey()).not.toMatch(ITEM);
  });
});
