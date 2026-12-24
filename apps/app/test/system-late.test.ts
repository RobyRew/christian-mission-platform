/**
 * From what age the page System calls the last measurement of a check late (docs/slices/P2-13.md;
 * components/reports/late.ts): the checks come every five minutes, and one is late past 3 hours.
 */
import { expect, test } from 'vitest';

import { CHECK_AGE_MS, isLate } from '../src/components/reports/late.ts';

const NOW = Date.parse('2027-03-04T08:00:00Z');
const HOUR = 3_600_000;

/** Whether a check last measured `age` milliseconds before now is late. */
function late(age: number): boolean {
  return isLate({ latestAt: new Date(NOW - age) }, NOW);
}

test('a check is late past 3 hours, not at 3', () => {
  expect(CHECK_AGE_MS).toBe(3 * HOUR);
  expect(late(5 * 60_000)).toBe(false);
  expect(late(3 * HOUR)).toBe(false);
  expect(late(3 * HOUR + 1)).toBe(true);
});
