// What Figures makes of the numbers it reads (src/components/reports/figures.ts; docs/slices/P1-22.md, 3.4).
import { describe, expect, test } from 'vitest';

import type { SeasonPace } from '@platform/db/reports/statistics';
import { translator } from '@platform/i18n';

import {
  bandsOf,
  headline,
  highest,
  linesOf,
  regionsOf,
  weeksOf,
} from '../src/components/reports/figures.ts';
import { FIGURES, PACE } from './support/figures-world.ts';

const en = translator('en');
const ro = translator('ro');
const DAYS = {
  registration_opens_on: '2027-02-01',
  registration_closes_on: '2027-05-15',
  training_day: null,
  starts_on: '2027-08-02',
  ends_on: null,
  evaluation_day: null,
};
const on = (today: string, days: Partial<typeof DAYS> = {}) => ({
  days: { ...DAYS, ...days },
  today,
});
const before = (part: Partial<NonNullable<SeasonPace['before']>>): SeasonPace => ({
  ...PACE,
  before: { id: 'b', name: { en: 'Before' }, weeks: [20, 41], sameDay: 49, ...part },
});

describe('the headline', () => {
  test('stands against the season before as it was on the same day, and says so while that one had more later', () => {
    expect(headline(en, 'en', 60, PACE)).toBe(
      '60 applications, 11 more than last season at this point',
    );
    expect(headline(en, 'en', 48, PACE)).toBe(
      '48 applications, 1 fewer than last season at this point',
    );
    expect(headline(en, 'en', 49, PACE)).toBe(
      '49 applications, as many as last season at this point',
    );
    expect(headline(ro, 'ro', 60, PACE)).toBe(
      '60 de înscrieri, cu 11 mai multe decât sezonul trecut la această dată',
    );
    expect(headline(ro, 'ro', 1, before({ weeks: [0], sameDay: 0 }))).toBe(
      '1 înscriere, cu 1 mai mult decât sezonul trecut',
    );
  });

  test('takes the whole of it once it had no more to come, or when no day of it can be named', () => {
    expect(headline(en, 'en', 60, before({ sameDay: 61 }))).toBe(
      '60 applications, 1 fewer than last season',
    );
    expect(headline(en, 'en', 60, before({ sameDay: null }))).toBe(
      '60 applications, 1 fewer than last season',
    );
  });

  test('is the number alone without a season before, or when that could not be read', () => {
    expect(headline(en, 'en', 1, { ...PACE, before: null })).toBe('1 application');
    expect(headline(en, 'en', 60, undefined)).toBe('60 applications');
  });
});

describe('the weeks', () => {
  test('go from the opening of registration to this week, those without an application at 0', () => {
    const weeks = weeksOf(on('2027-05-07'), FIGURES, PACE);
    expect(weeks).toHaveLength(14);
    expect(weeks[0]).toEqual({ day: '2027-02-01', count: 9, last: 5 });
    expect(weeks.at(-1)).toEqual({ day: '2027-05-03', count: 3, last: 3 });
    const early = weeksOf(on('2027-02-15'), FIGURES, { ...PACE, weeks: [4] });
    expect(early.map(({ count }) => count)).toEqual([4, 0, 0]);
  });

  test('stop with registration, and hold a later application still', () => {
    const over = { ...PACE, weeks: [4] };
    expect(weeksOf(on('2027-12-01'), FIGURES, over)).toHaveLength(15);
    expect(
      weeksOf(on('2027-12-01', { registration_closes_on: null as never }), FIGURES, over),
    ).toHaveLength(27);
    const late = Array.from({ length: 20 }, () => 1);
    expect(weeksOf(on('2027-12-01'), FIGURES, { ...PACE, weeks: late })).toHaveLength(20);
  });

  test('are the calendar weeks, with nothing beside them, for a season without a day to count from', () => {
    const plain = FIGURES.weeks.map(({ key, count }) => ({ day: key, count, last: undefined }));
    expect(weeksOf(on('2027-05-07'), FIGURES, { ...PACE, opens: null })).toEqual(plain);
    expect(weeksOf(on('2027-05-07'), FIGURES, undefined)).toEqual(plain);
    expect(weeksOf(on('2027-05-07'), undefined, undefined)).toEqual([]);
  });
});

describe('the drawing', () => {
  test('has at most three lines over the ground, a round number apart, the highest over every number', () => {
    expect(linesOf(0)).toEqual([0, 1]);
    expect(linesOf(3)).toEqual([0, 1, 2, 3]);
    expect(linesOf(9)).toEqual([0, 5, 10]);
    expect(linesOf(12)).toEqual([0, 5, 10, 15]);
    expect(linesOf(31)).toEqual([0, 20, 40]);
    expect(linesOf(240)).toEqual([0, 100, 200, 300]);
  });

  test('names the highest weeks, unless they are many', () => {
    const weeks = weeksOf(on('2027-05-07'), FIGURES, PACE);
    expect([...highest(weeks)]).toEqual([0, 12]);
    const same = [1, 2, 3, 4].map(() => ({ day: '2027-02-01', count: 2, last: undefined }));
    expect(highest(same).size).toBe(0);
    expect(highest([{ day: '2027-02-01', count: 0, last: 1 }]).size).toBe(0);
  });
});

describe('the lists', () => {
  test('the band under the usual ages, and "not known", are there only with somebody in them', () => {
    const usual = ['16_17', '18_24', '25_34', '35_49', '50_plus'];
    expect(bandsOf(FIGURES.ages)).toEqual(usual);
    expect(bandsOf({ ...FIGURES.ages, under_16: 1, unknown: 2 })).toEqual([
      'under_16',
      ...usual,
      'unknown',
    ]);
    expect(bandsOf({ ...FIGURES.ages, '18_24': 0 })).toEqual(usual);
  });

  test('regions with fewer than three stand together, all of them there; one alone stands by its name', () => {
    const { each, few } = regionsOf(FIGURES.regions);
    expect(few.map(({ key }) => key)).toEqual(['germany', 'portugal']);
    expect([...each, ...few]).toEqual(FIGURES.regions);
    const one = FIGURES.regions.slice(0, -1);
    expect(regionsOf(one)).toEqual({ each: one, few: [] });
  });
});
