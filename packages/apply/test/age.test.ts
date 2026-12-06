/**
 * Acceptance test 4 of docs/slices/P1-12.md (decision 11): `ageAt` counts full years in calendar days and a
 * 29 February birthday turns on 1 March in a common year; `isMinor` is true below 18 on the season's start
 * date. The same rule is the database's (`application_derive`, `age(first_day, born)` in
 * `0021_application.sql`), so the reference below follows PostgreSQL's `age`.
 */
import { describe, expect, test } from 'vitest';

import { ageAt, isMinor } from '../src/age.ts';

/** Full years from `born` to `day`, both `YYYY-MM-DD`: the years between, less one before the birthday. */
function reference(born: string, day: string): number {
  const [by, bm, bd] = born.split('-').map(Number) as [number, number, number];
  const [dy, dm, dd] = day.split('-').map(Number) as [number, number, number];
  const before = dm < bm || (dm === bm && dd < bd);
  return dy - by - (before ? 1 : 0);
}

/** The day `count` days after `day`, as `YYYY-MM-DD`, counted in UTC so no clock change moves it. */
function addDays(day: string, count: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

describe('test 4: the helpers of this file', () => {
  test('the reference and the day arithmetic give the expected values', () => {
    expect(reference('2008-07-06', '2026-07-06')).toBe(18);
    expect(reference('2008-07-06', '2026-07-05')).toBe(17);
    expect(reference('2008-02-29', '2026-02-28')).toBe(17);
    expect(reference('2008-02-29', '2026-03-01')).toBe(18);
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
  });
});

describe('test 4: ageAt', () => {
  test('18 on the eighteenth birthday, 17 the day before', () => {
    expect(ageAt('2008-07-06', '2026-07-06')).toBe(18);
    expect(ageAt('2008-07-06', '2026-07-05')).toBe(17);
    expect(ageAt('2008-07-06', '2026-07-07')).toBe(18);
  });

  test('0 on the day of birth and the day after, 1 a year later', () => {
    expect(ageAt('2026-07-06', '2026-07-06')).toBe(0);
    expect(ageAt('2026-07-06', '2026-07-07')).toBe(0);
    expect(ageAt('2025-07-06', '2026-07-06')).toBe(1);
    expect(ageAt('2025-07-06', '2026-07-05')).toBe(0);
  });

  test('a 29 February birthday turns on 1 March in a common year', () => {
    expect(ageAt('2008-02-29', '2026-02-28')).toBe(17);
    expect(ageAt('2008-02-29', '2026-03-01')).toBe(18);
    expect(ageAt('2012-02-29', '2030-02-28')).toBe(17);
    expect(ageAt('2012-02-29', '2030-03-01')).toBe(18);
  });

  test('a 29 February birthday turns on 29 February in a leap year', () => {
    expect(ageAt('2008-02-29', '2028-02-28')).toBe(19);
    expect(ageAt('2008-02-29', '2028-02-29')).toBe(20);
  });

  test('counts calendar days, not 365-day years', () => {
    // 18 × 365 days after the birth falls short of the birthday by the leap days between.
    expect(ageAt('2008-07-06', addDays('2008-07-06', 18 * 365))).toBe(17);
    expect(ageAt('1960-12-31', '2026-12-30')).toBe(65);
    expect(ageAt('1960-12-31', '2026-12-31')).toBe(66);
    expect(ageAt('1900-01-01', '2026-07-06')).toBe(126);
  });

  test('agrees with the reference across every day of three years around a birthday', () => {
    const births = [
      '2008-02-29',
      '2008-03-01',
      '2008-02-28',
      '2007-12-31',
      '2008-01-01',
      '2008-07-06',
    ];
    for (const born of births) {
      for (let offset = 0; offset < 3 * 366; offset += 1) {
        const day = addDays('2024-06-01', offset);
        expect(ageAt(born, day), `${born} at ${day}`).toBe(reference(born, day));
      }
    }
  });
});

describe('test 4: a text that is not a calendar day', () => {
  const NOT_DAYS = [
    '2026-02-30',
    '2026-13-01',
    '2026-00-10',
    '2026-7-6',
    '06.07.2026',
    'not a day',
    '',
  ];

  test('ageAt throws a RangeError naming no value, for the birth date and for the day', () => {
    for (const text of NOT_DAYS) {
      expect(() => ageAt(text, '2026-07-06'), text).toThrow(RangeError);
      expect(() => ageAt('2008-07-06', text), text).toThrow(RangeError);
      let message = '';
      try {
        ageAt(text, '2026-07-06');
      } catch (error) {
        message = error instanceof Error ? error.message : '';
      }
      if (text !== '') expect(message, text).not.toContain(text);
    }
  });

  test('isMinor throws a RangeError for either text', () => {
    for (const text of NOT_DAYS) {
      expect(() => isMinor(text, '2026-07-06'), text).toThrow(RangeError);
      expect(() => isMinor('2008-07-06', text), text).toThrow(RangeError);
    }
  });
});

describe('test 4: isMinor', () => {
  test('18 on the start date is an adult; one day short is a minor', () => {
    expect(isMinor('2008-07-06', '2026-07-06')).toBe(false);
    expect(isMinor('2008-07-07', '2026-07-06')).toBe(true);
  });

  test('a 29 February birthday in a common year: a minor on 28 February, an adult on 1 March', () => {
    expect(isMinor('2008-02-29', '2026-02-28')).toBe(true);
    expect(isMinor('2008-02-29', '2026-03-01')).toBe(false);
  });

  test('a child and an older adult', () => {
    expect(isMinor('2016-05-20', '2026-07-06')).toBe(true);
    expect(isMinor('1975-05-20', '2026-07-06')).toBe(false);
  });

  test('is ageAt below 18 for every day of a year around the eighteenth birthday', () => {
    for (let offset = -200; offset <= 200; offset += 1) {
      const start = addDays('2026-07-06', offset);
      expect(isMinor('2008-07-06', start), start).toBe(reference('2008-07-06', start) < 18);
    }
  });
});
