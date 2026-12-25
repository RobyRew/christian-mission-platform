// docs/slices/P1-22.md, P-297: a day a season promises is said while it is ahead, counted in the season's own zone,
// and what a form of its editor posts for its days and its ages. The ages are made up for the test.
import { describe, expect, test } from 'vitest';

import { daysAhead } from '../src/components/apply/season.ts';
import { parseAction } from '../src/components/season-editor/actions.ts';
import { FieldFaults } from '../src/components/staff/form.ts';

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

describe("the editor's form", () => {
  const posted = (fields: Record<string, string>) => parseAction(new URLSearchParams(fields));
  const SEASON = {
    action: 'save',
    expected: '7',
    slug: 'example-summer',
    'name.en': 'Example Summer',
    time_zone: 'Europe/Madrid',
    registration_closes_on: '2031-05-01',
    starts_on: '2031-07-01',
    ends_on: '2031-07-10',
  };

  function faultsOf(fields: Record<string, string>): [string, unknown][] {
    try {
      posted(fields);
    } catch (error) {
      if (error instanceof FieldFaults) return [...error.faults];
      throw error;
    }
    return [];
  }

  test('the days are read by their columns, and one out of order is named by its own', () => {
    expect(
      posted({ ...SEASON, answers_on: '2031-05-20', contribution_due_on: '2031-06-01' }),
    ).toMatchObject({
      action: 'save',
      input: { answersOn: '2031-05-20', contributionDueOn: '2031-06-01', travelDueOn: '' },
    });
    expect(faultsOf({ ...SEASON, answers_on: '2031-04-01' })).toEqual([['answers_on', 'order']]);
    expect(faultsOf({ ...SEASON, travel_due_on: '2031-07-02' })).toEqual([
      ['travel_due_on', 'order'],
    ]);
  });

  test('the ages are an action of their own', () => {
    expect(posted({ action: 'ages.set', expected: '7', stated_age: '40' })).toEqual({
      action: 'ages.set',
      expected: 7,
      input: { statedAge: '40', lowestAge: '' },
    });
    expect(faultsOf({ action: 'ages.set', stated_age: '40', lowest_age: '41' })).toEqual([
      ['lowest_age', 'above'],
    ]);
    expect(faultsOf({ action: 'ages.set', lowest_age: '38' })).toEqual([['stated_age', 'blank']]);
  });
});
