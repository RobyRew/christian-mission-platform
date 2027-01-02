import { afterEach, describe, expect, test } from 'vitest';

import { dayIn, organisationDay, remaining } from './time.ts';

// docs/slices/P1-01.md, acceptance test 5 (part 1), with decision 15.
//
// Europe/Chisinau moves from UTC+2 to UTC+3 at 03:00 on 2027-03-28 and back at 04:00 on 2027-10-31. The
// instants below are 10:00 local time on either side of each change; `remaining` counts elapsed time
// between two instants, so a day is 24 hours whatever the clock on the wall does.

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('acceptance 5: remaining time to the start instant', () => {
  test('5: across the spring change, 10:00 to 10:00 two calendar days later is 1 day 23 hours', () => {
    const now = new Date(Date.UTC(2027, 2, 27, 8, 0, 0)); // 10:00 EET
    const startsAt = new Date(Date.UTC(2027, 2, 29, 7, 0, 0)); // 10:00 EEST
    expect(remaining(startsAt, now)).toEqual({ days: 1, hours: 23, minutes: 0, seconds: 0 });
  });

  test('5: across the autumn change, 10:00 to 10:00 two calendar days later is 2 days 1 hour', () => {
    const now = new Date(Date.UTC(2027, 9, 30, 7, 0, 0)); // 10:00 EEST
    const startsAt = new Date(Date.UTC(2027, 10, 1, 8, 0, 0)); // 10:00 EET
    expect(remaining(startsAt, now)).toEqual({ days: 2, hours: 1, minutes: 0, seconds: 0 });
  });

  test('5: days, hours, minutes and seconds are each counted', () => {
    const startsAt = new Date(Date.UTC(2027, 6, 18, 7, 0, 0));
    const now = new Date(startsAt.getTime() - (12 * DAY + 3 * HOUR + 45 * MINUTE + 9 * SECOND));
    expect(remaining(startsAt, now)).toEqual({ days: 12, hours: 3, minutes: 45, seconds: 9 });
  });

  test('5: one second before the instant is one second', () => {
    const startsAt = new Date(Date.UTC(2027, 6, 18, 7, 0, 0));
    const now = new Date(startsAt.getTime() - SECOND);
    expect(remaining(startsAt, now)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 1 });
  });

  test('5: null at the instant', () => {
    const startsAt = new Date(Date.UTC(2027, 6, 18, 7, 0, 0));
    expect(remaining(startsAt, new Date(startsAt.getTime()))).toBeNull();
  });

  test('5: null past the instant', () => {
    const startsAt = new Date(Date.UTC(2027, 6, 18, 7, 0, 0));
    expect(remaining(startsAt, new Date(startsAt.getTime() + SECOND))).toBeNull();
    expect(remaining(startsAt, new Date(startsAt.getTime() + 3 * DAY))).toBeNull();
  });
});

// docs/slices/P1-S2.md, acceptance test 1, with decision 8.
describe('P1-S2, acceptance 1: the calendar day of an instant in a zone', () => {
  /** 00:30 on 15 July in Bucharest (UTC+3), still 14 July in UTC and in Los Angeles. */
  const LATE = new Date('2027-07-14T21:30:00Z');
  const ZONE = process.env['TZ'];

  afterEach(() => {
    if (ZONE === undefined) delete process.env['TZ'];
    else process.env['TZ'] = ZONE;
  });

  function expectTheDays(): void {
    expect(dayIn(LATE, 'Europe/Bucharest')).toBe('2027-07-15');
    expect(dayIn(LATE, 'UTC')).toBe('2027-07-14');
    expect(dayIn(LATE, 'America/Los_Angeles')).toBe('2027-07-14');
  }

  test('1: the day is the zone’s, not the day in UTC', () => {
    expectTheDays();
  });

  test.each([
    // The day and the hour of LATE as the process reads them in each zone, so the change of zone took.
    ['America/Los_Angeles', 14, 14],
    ['Pacific/Kiritimati', 15, 11],
  ])('1: the same with the process in %s', (zone, day, hour) => {
    process.env['TZ'] = zone;
    expect([LATE.getDate(), LATE.getHours()]).toEqual([day, hour]);
    expectTheDays();
  });

  test('1: the day changes at midnight in the zone, on both sides of a clock change', () => {
    expect(dayIn(new Date('2027-07-15T20:59:59.999Z'), 'Europe/Bucharest')).toBe('2027-07-15');
    expect(dayIn(new Date('2027-07-15T21:00:00Z'), 'Europe/Bucharest')).toBe('2027-07-16');
    // In winter the zone is two hours ahead of UTC, not three.
    expect(dayIn(new Date('2027-01-15T21:59:59.999Z'), 'Europe/Bucharest')).toBe('2027-01-15');
    expect(dayIn(new Date('2027-01-15T22:00:00Z'), 'Europe/Bucharest')).toBe('2027-01-16');
  });

  test('1: the month and the day have two digits and the year four', () => {
    expect(dayIn(new Date('2027-01-02T12:00:00Z'), 'UTC')).toBe('2027-01-02');
    expect(dayIn(new Date('0950-06-05T12:00:00Z'), 'UTC')).toBe('0950-06-05');
  });

  test('1: the year turns with the day', () => {
    expect(dayIn(new Date('2026-12-31T22:30:00Z'), 'Europe/Bucharest')).toBe('2027-01-01');
    expect(dayIn(new Date('2027-01-01T03:00:00Z'), 'America/Los_Angeles')).toBe('2026-12-31');
  });

  test('1: null for an invalid date and for an unknown zone', () => {
    expect(dayIn(new Date(Number.NaN), 'Europe/Bucharest')).toBeNull();
    expect(dayIn(LATE, 'Example/Nowhere')).toBeNull();
    expect(dayIn(LATE, '')).toBeNull();
  });
});

describe('the day where the organisation is', () => {
  test('is a day ahead of UTC for the first hours after midnight, and the same by noon', () => {
    expect(organisationDay(new Date('2027-07-15T21:30:00Z'))).toBe('2027-07-16');
    expect(organisationDay(new Date('2027-01-15T22:30:00Z'))).toBe('2027-01-16');
    expect(organisationDay(new Date('2027-07-15T12:00:00Z'))).toBe('2027-07-15');
  });

  test('throws for an invalid date', () => {
    expect(() => organisationDay(new Date(Number.NaN))).toThrow(RangeError);
  });
});
