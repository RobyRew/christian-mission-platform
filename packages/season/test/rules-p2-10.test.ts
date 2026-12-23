// Rules of P2-10 (docs/hardening.md, "The rules their builders named") for the dates and names a clone moves.
import { describe, expect, test } from 'vitest';

import { moveDay, moveYears } from '../src/clone.ts';

describe('moveDay', () => {
  test('moves a date by whole years and keeps the month and day', () => {
    expect(moveDay('2030-07-15', 2)).toBe('2032-07-15');
    expect(moveDay('2030-07-15', 0)).toBe('2030-07-15');
    expect(moveDay(null, 3)).toBeNull();
  });

  test('turns 29 February into the 28th in a year that is not leap, and keeps it in one that is', () => {
    expect(moveDay('2032-02-29', 1)).toBe('2033-02-28');
    expect(moveDay('2032-02-29', 4)).toBe('2036-02-29');
    // 2100 is divisible by 100 and not by 400: not a leap year.
    expect(moveDay('2096-02-29', 4)).toBe('2100-02-28');
    expect(moveDay('2032-02-28', 1)).toBe('2033-02-28');
  });
});

describe('moveYears', () => {
  test('moves four-digit years in a name and an address', () => {
    expect(moveYears('Mission 2030', 2)).toBe('Mission 2032');
    expect(moveYears('example-mission-2030', 1)).toBe('example-mission-2031');
    expect(moveYears('2030 to 2031', 1)).toBe('2031 to 2032');
  });

  test('leaves a number that is not a four-digit year alone', () => {
    expect(moveYears('Team 12', 1)).toBe('Team 12');
    expect(moveYears('Room 120301', 1)).toBe('Room 120301');
    expect(moveYears('Mission 2030', 0)).toBe('Mission 2030');
  });
});
