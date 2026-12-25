/**
 * What a season promises, and its ages, as the store takes them (docs/slices/P1-22.md, P-297): three days that may
 * each be empty, in order with the season's others, and two ages. The ages are made up for the test.
 */
import { describe, expect, test } from 'vitest';

import { AgesInput, SeasonInput } from '../src/input.ts';

const SEASON = {
  slug: 'example-summer',
  name: { en: 'Example Summer' },
  kind: 'mission',
  timeZone: 'Europe/Madrid',
  registrationOpensOn: '2031-01-10',
  registrationClosesOn: '2031-05-01',
  startsOn: '2031-07-01',
  endsOn: '2031-07-10',
} as const;

/** The field and the code of each fault of `input`. */
function faultsOf(schema: typeof SeasonInput | typeof AgesInput, input: unknown): string[] {
  const parsed = schema.safeParse(input);
  return parsed.success
    ? []
    : parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`);
}

describe('the days a season promises', () => {
  test('are none when they are left out or blank', () => {
    for (const day of [undefined, null, '']) {
      const parsed = SeasonInput.parse({
        ...SEASON,
        answersOn: day,
        contributionDueOn: day,
        travelDueOn: day,
      });
      expect(parsed).toMatchObject({
        answersOn: null,
        contributionDueOn: null,
        travelDueOn: null,
      });
    }
  });

  test('come in order: answers from the last day to apply and before the mission, dues by its days', () => {
    const cases: [Record<string, string>, string[]][] = [
      [{ answersOn: '2031-05-01' }, []],
      [{ answersOn: '2031-04-30' }, ['answersOn order']],
      [{ answersOn: '2031-06-30' }, []],
      [{ answersOn: '2031-07-01' }, ['answersOn order']],
      [{ contributionDueOn: '2031-07-10' }, []],
      [{ contributionDueOn: '2031-07-11' }, ['contributionDueOn order']],
      [{ travelDueOn: '2031-07-01' }, []],
      [{ travelDueOn: '2031-07-02' }, ['travelDueOn order']],
      [{ travelDueOn: '2031-02-30' }, ['travelDueOn format']],
    ];
    for (const [days, faults] of cases) {
      expect(faultsOf(SeasonInput, { ...SEASON, ...days }), JSON.stringify(days)).toEqual(faults);
    }
  });

  test('ask nothing of a season whose own days are not known', () => {
    const bare = { ...SEASON, registrationClosesOn: null, startsOn: null, endsOn: null };
    const days = {
      answersOn: '2031-04-01',
      contributionDueOn: '2031-08-01',
      travelDueOn: '2031-08-01',
    };
    expect(faultsOf(SeasonInput, { ...bare, ...days })).toEqual([]);
  });
});

describe('the ages of a season', () => {
  test('are whole numbers from 1 to 99, or none', () => {
    expect(AgesInput.parse({ statedAge: ' 40 ', lowestAge: '' })).toEqual({
      statedAge: 40,
      lowestAge: null,
    });
    expect(AgesInput.parse({ statedAge: 40, lowestAge: 38 })).toEqual({
      statedAge: 40,
      lowestAge: 38,
    });
    for (const age of ['0', '100', '-4', '4.5', 'forty', '4e1']) {
      expect(faultsOf(AgesInput, { statedAge: age }), age).toEqual(['statedAge range']);
    }
  });

  test('the lowest stands only beside a stated one, and never above it', () => {
    expect(faultsOf(AgesInput, { statedAge: '', lowestAge: '38' })).toEqual(['statedAge blank']);
    expect(faultsOf(AgesInput, { statedAge: '40', lowestAge: '41' })).toEqual(['lowestAge above']);
    expect(faultsOf(AgesInput, { statedAge: '40', lowestAge: '40' })).toEqual([]);
  });
});
