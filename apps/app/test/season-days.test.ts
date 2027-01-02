// docs/slices/P1-22.md, P-297: a day a season promises is said while it is ahead, counted in the season's own zone,
// and what the form of its settings posts for its days and its ages. The ages are made up for the test.
import { describe, expect, test } from 'vitest';

import { daysAhead } from '../src/components/apply/season.ts';
import { agesFaults, agesInputOf } from '../src/components/season-editor/form.ts';
import { mergedSeason } from '../src/components/season-editor/settings.ts';

import { settingsSeason } from './support/season-settings-world.ts';

describe('the days that are ahead', () => {
  const PROMISED = {
    timeZone: 'Europe/Bucharest',
    answersOn: '2027-06-10',
    contributionDueOn: '2027-06-11',
    travelDueOn: null,
  };

  test('today is still ahead, yesterday is not, and none stays none', () => {
    expect(daysAhead(PROMISED, new Date('2027-06-10T09:00:00Z'))).toEqual({
      answersOn: '2027-06-10',
      contributionDueOn: '2027-06-11',
      travelDueOn: null,
    });
    expect(daysAhead(PROMISED, new Date('2027-06-11T09:00:00Z')).answersOn).toBeNull();
  });

  test('the day ends when it ends where the season is', () => {
    // 21:30 UTC is half past midnight of the 11th in Bucharest, and still the 10th in Madrid.
    const night = new Date('2027-06-10T21:30:00Z');
    expect(daysAhead(PROMISED, night).answersOn).toBeNull();
    expect(daysAhead({ ...PROMISED, timeZone: 'Europe/Madrid' }, night).answersOn).toBe(
      '2027-06-10',
    );
  });
});

describe("the form of the season's dates and ages", () => {
  const SEASON = settingsSeason();
  const faultsOf = (fields: Record<string, string>): [string, unknown][] => [
    ...mergedSeason(new URLSearchParams(fields), SEASON).faults,
  ];

  test('the days are read by their columns over those that are stored', () => {
    const { input, changed, faults } = mergedSeason(
      new URLSearchParams({ answers_on: '2027-06-12', travel_due_on: '2027-07-20' }),
      SEASON,
    );
    expect(faults.size).toBe(0);
    expect(changed).toBe(true);
    expect(input).toMatchObject({
      answersOn: '2027-06-12',
      travelDueOn: '2027-07-20',
      startsOn: SEASON.startsOn,
      contributionDueOn: SEASON.contributionDueOn,
      name: SEASON.name,
    });
  });

  test('a day out of order is named by its own field, with the rule it breaks', () => {
    expect(faultsOf({ answers_on: '2027-05-01' })).toEqual([['answers_on', 'before_closes']]);
    expect(faultsOf({ travel_due_on: '2027-08-03' })).toEqual([['travel_due_on', 'after_begins']]);
    expect(faultsOf({ ends_on: '2027-07-13' })).toContainEqual(['ends_on', 'before_begins']);
  });

  test('the ages are read together, and the lowest is no higher than the one the website says', () => {
    const read = (fields: Record<string, string>) => agesInputOf(new URLSearchParams(fields));
    expect(read({ stated_age: '40' })).toEqual({ statedAge: '40', lowestAge: '' });
    expect([...agesFaults(read({ stated_age: '40', lowest_age: '41' }))]).toEqual([
      ['lowest_age', 'above'],
    ]);
    expect([...agesFaults(read({ lowest_age: '38' }))]).toEqual([['stated_age', 'blank']]);
  });
});
