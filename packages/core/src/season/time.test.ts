import { describe, expect, test } from 'vitest';

import { remaining } from './time.ts';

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
