// The settings of a season (docs/slices/P1-23.md, section 5), without a page: which rule a wrong day breaks and the day
// that would fit, where the dates stand on the line, how they are said, and the one save of everything that changed,
// whole or not at all. The database is stood in for; every value is made up for the test.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { translator } from '@platform/i18n';
import type * as Store from '@platform/season/store';
import {
  getSeason,
  listCosts,
  readLowestAge,
  removeCost,
  setAges,
  setAutoAdvance,
  setCost,
  updateSeason,
} from '@platform/season/store';

import { wrongDays } from '../src/components/season-editor/days.ts';
import {
  DAY_REM,
  dayAt,
  itemsOf,
  type Line,
  LINE_REM,
  type LineDays,
  lineOf,
  PERIOD_REM,
} from '../src/components/season-editor/line.ts';
import { daysSaid } from '../src/components/season-editor/said.ts';
import { saveIdentity, saveSettings } from '../src/components/season-editor/settings.ts';
import { wordsText } from '../src/components/season-editor/summary.ts';
import { FieldFaults } from '../src/components/staff/form.ts';

import { COSTS, SEASON_ID, settingsSeason, TODAY } from './support/season-settings-world.ts';

vi.mock('@platform/season/store', async (importOriginal) => ({
  ...(await importOriginal<typeof Store>()),
  getSeason: vi.fn(),
  listCosts: vi.fn(),
  readLowestAge: vi.fn(),
  updateSeason: vi.fn(),
  setAges: vi.fn(),
  setCost: vi.fn(),
  removeCost: vi.fn(),
  setAutoAdvance: vi.fn(),
}));

const DAYS: LineDays = {
  registration_opens_on: '2027-03-01',
  registration_closes_on: '2027-05-31',
  answers_on: '2027-06-10',
  training_day: '2027-07-10',
  contribution_due_on: '2027-06-20',
  starts_on: '2027-08-02',
  ends_on: '2027-08-13',
  evaluation_day: '2027-08-28',
};

describe('a day that does not fit', () => {
  test('nothing is wrong with days in their order, nor with those that are missing', () => {
    expect(wrongDays(DAYS).size).toBe(0);
    expect(wrongDays({ starts_on: '2027-08-02' }).size).toBe(0);
    expect(wrongDays({}).size).toBe(0);
  });

  test.each([
    ['registration_closes_on', '2027-02-10', 'before_opens', '2027-03-01'],
    ['registration_closes_on', '2027-08-02', 'not_before_begins', '2027-08-01'],
    ['answers_on', '2027-05-30', 'before_closes', '2027-05-31'],
    ['answers_on', '2027-08-02', 'not_before_begins', '2027-08-01'],
    ['contribution_due_on', '2027-08-14', 'after_ends', '2027-08-13'],
    ['travel_due_on', '2027-08-03', 'after_begins', '2027-08-02'],
  ] as const)('%s on %s says %s and offers %s', (field, day, code, use) => {
    expect(wrongDays({ ...DAYS, [field]: day }).get(field)).toEqual({ code, use });
  });

  test('the last day is offered as many days after the first as the mission had', () => {
    const moved = { ...DAYS, starts_on: '2027-08-16', travel_due_on: '' };
    expect(wrongDays(moved, DAYS).get('ends_on')).toEqual({
      code: 'before_begins',
      use: '2027-08-27',
    });
  });

  test('no day is offered where none would fit', () => {
    const wrong = wrongDays({
      registration_opens_on: '2027-08-10',
      registration_closes_on: '2027-08-05',
      starts_on: '2027-08-02',
    });
    expect(wrong.get('registration_closes_on')).toEqual({ code: 'before_opens', use: undefined });
  });
});

/** The line of `days`, which there is. */
function drawn(days: LineDays, more: Partial<Parameters<typeof lineOf>[1]> = {}): Line {
  const line = lineOf(days, { today: TODAY, ...more });
  if (line === undefined) throw new Error('There is no line');
  return line;
}

describe('the line of the dates', () => {
  test('a date that is not set is not on it, and without any there is no line', () => {
    expect(itemsOf(DAYS).map((item) => item.key)).not.toContain('travel');
    expect(lineOf({}, { today: TODAY })).toBeUndefined();
    expect(lineOf({ starts_on: 'soon' }, { today: TODAY })).toBeUndefined();
  });

  test('it runs over whole months, from the first date to the last', () => {
    const line = drawn(DAYS);
    expect([line.first, line.last]).toEqual(['2027-03-01', '2027-08-31']);
    expect(line.months.map(({ day }) => day.slice(0, 7))).toEqual([
      '2027-03',
      '2027-04',
      '2027-05',
      '2027-06',
      '2027-07',
      '2027-08',
    ]);
  });

  test('every date stands at its day, in the order of the calendar', () => {
    const { items, today } = drawn(DAYS);
    const at = items.map((item) => item.from);
    expect(at).toEqual([...at].sort((one, other) => one - other));
    expect(items.every((item) => item.from <= item.to && item.from > 0 && item.to < 1)).toBe(true);
    const past = items.filter((item) => item.past).map((item) => item.key);
    expect(past).toEqual(['registration', 'answers']);
    expect(today?.at).toBeGreaterThan(at[1] ?? 1);
  });

  test.each<[string, LineDays]>([
    ['a usual season', DAYS],
    ['every date there is', { ...DAYS, travel_due_on: '2027-07-20', teams_open_on: '2027-07-10' }],
    [
      'dates close to each other',
      {
        registration_opens_on: '2027-07-01',
        registration_closes_on: '2027-07-03',
        answers_on: '2027-07-04',
        training_day: '2027-07-05',
        contribution_due_on: '2027-07-06',
        starts_on: '2027-07-07',
        ends_on: '2027-07-09',
        evaluation_day: '2027-07-10',
      },
    ],
  ])('no field lies on another nor past the line: %s', (_, days) => {
    const { items } = drawn(days);
    for (const up of [true, false]) {
      const fields = items
        .filter((item) => item.up === up)
        .map(({ key, stem, lean, hold }) => {
          const period = key === 'registration' || key === 'mission';
          const width = period ? PERIOD_REM : DAY_REM;
          const left = stem * LINE_REM + lean - hold * width;
          return { left, right: left + width };
        })
        .sort((one, other) => one.left - other.left);
      fields.forEach((field, index) => {
        expect(field.left).toBeGreaterThanOrEqual(-0.06);
        expect(field.right).toBeLessThanOrEqual(LINE_REM + 0.06);
        const next = fields[index + 1];
        if (next !== undefined) expect(next.left).toBeGreaterThanOrEqual(field.right - 0.06);
      });
    }
  });

  test('a period that is wrong stands under the line, where there is room to say why', () => {
    const wrong = new Set(['ends_on']);
    const side = (line: Line): boolean | undefined =>
      line.items.find((item) => item.key === 'mission')?.up;
    expect(side(drawn(DAYS))).toBe(true);
    expect(side(drawn({ ...DAYS, ends_on: '2027-07-13' }, { wrong }))).toBe(false);
  });

  test('today is on it while the season is near, and not a year later', () => {
    expect(drawn(DAYS).today).toBeDefined();
    expect(drawn(DAYS, { today: '2028-08-31' }).today).toBeUndefined();
  });

  test('a mark that is moved stands on the day under it, held to the ends', () => {
    const line = drawn(DAYS);
    const mission = line.items.find((item) => item.key === 'mission');
    expect(dayAt(line, (mission?.from ?? 0) + 0.0001)).toBe('2027-08-02');
    expect(dayAt(line, -1)).toBe('2027-03-01');
    expect(dayAt(line, 2)).toBe('2027-08-31');
  });
});

describe('the days in words', () => {
  test('a period is joined as its language does', () => {
    expect(daysSaid('en-GB', ['2027-08-02', '2027-08-13'])).toBe('2 to 13 August');
    expect(daysSaid('ro', ['2027-08-02', '2027-08-13'])).toBe('2–13 august');
    expect(daysSaid('es', ['2027-08-02', '2027-08-13'])).toBe('2–13 de agosto');
  });

  test('two days that cross are both said, one alone is a day, and none is nothing', () => {
    expect(daysSaid('en-GB', ['2027-08-02', '2027-07-13'])).toBe('2 August to 13 July');
    expect(daysSaid('en-GB', ['', '2027-07-13'])).toBe('13 July');
    expect(daysSaid('en-GB', ['', ''])).toBe('');
  });

  test('a month is written short where the whole one would not stand on one line', () => {
    expect(daysSaid('en-GB', ['2027-09-28'])).toBe('28 Sept');
    expect(daysSaid('en-GB', ['2027-06-24'])).toBe('24 June');
  });
});

describe('one save for everything that changed', () => {
  const client = { query: vi.fn() };
  const save = (fields: Record<string, string> | [string, string][]): Promise<void> =>
    saveSettings(client, SEASON_ID, new URLSearchParams(fields));
  const writes = [updateSeason, setAges, setCost, removeCost, setAutoAdvance];
  let version = 7;

  /** The faults a save is refused with, by the names of their fields. */
  async function faultsOf(fields: Record<string, string>): Promise<[string, unknown][]> {
    const error: unknown = await save(fields).then(
      () => undefined,
      (reason: unknown) => reason,
    );
    if (!(error instanceof FieldFaults)) throw new Error('The save was not refused');
    return [...error.faults];
  }

  beforeEach(() => {
    vi.clearAllMocks();
    version = 7;
    vi.mocked(getSeason).mockResolvedValue(settingsSeason());
    vi.mocked(listCosts).mockResolvedValue(COSTS);
    vi.mocked(readLowestAge).mockResolvedValue(38);
    const next = (): Promise<never> => {
      version += 1;
      return Promise.resolve({ version } as never);
    };
    for (const write of writes) vi.mocked(write as typeof setAges).mockImplementation(next);
  });

  test('a day, the ages, a price and the switch are written one after another, each over the last', async () => {
    await save([
      ['expected', '7'],
      ['training_day', '2027-07-11'],
      ['stated_age', '40'],
      ['lowest_age', '39'],
      ['cost.romania.amount', '550'],
      ['cost.romania.currency', 'RON'],
      ['cost.spain.amount', ''],
      ['cost.spain.currency', 'EUR'],
      ['auto_advance', 'false'],
    ]);
    expect(vi.mocked(updateSeason).mock.calls[0]?.[1]).toMatchObject({
      id: SEASON_ID,
      expected: 7,
      input: { trainingDay: '2027-07-11', startsOn: settingsSeason().startsOn },
    });
    expect(vi.mocked(setAges).mock.calls[0]?.[1]).toMatchObject({ expected: 8 });
    expect(vi.mocked(setCost).mock.calls[0]?.[1]).toMatchObject({
      region: 'romania',
      amountMinor: 55_000,
      currency: 'RON',
      expected: 9,
    });
    expect(vi.mocked(removeCost).mock.calls[0]?.[1]).toMatchObject({
      region: 'spain',
      expected: 10,
    });
    expect(vi.mocked(setAutoAdvance).mock.calls[0]?.[1]).toMatchObject({ on: false, expected: 11 });
  });

  test('what is posted as it is stored writes nothing', async () => {
    await save([
      ['expected', '7'],
      ['training_day', settingsSeason().trainingDay ?? ''],
      ['cost.romania.amount', '500'],
      ['cost.romania.currency', 'RON'],
      ['cost.elsewhere.amount', ''],
      ['cost.elsewhere.currency', 'EUR'],
      ['auto_advance', 'false'],
      ['auto_advance', 'true'],
    ]);
    for (const write of writes) expect(write).not.toHaveBeenCalled();
  });

  test('one fault anywhere leaves everything as it was, and every fault is named', async () => {
    const faults = await faultsOf({
      expected: '7',
      training_day: '2027-07-11',
      ends_on: '2027-07-13',
      stated_age: '40',
      lowest_age: '41',
      'cost.spain.amount': '1x0',
      'cost.spain.currency': 'EUR',
    });
    expect(faults).toContainEqual(['ends_on', 'before_begins']);
    expect(faults).toContainEqual(['lowest_age', 'above']);
    expect(faults.map(([field]) => field)).toContain('cost.spain.amount');
    for (const write of writes) expect(write).not.toHaveBeenCalled();
  });

  test('a form without the lowest age leaves it as it is', async () => {
    await save({ expected: '7', stated_age: '45' });
    expect(vi.mocked(setAges).mock.calls[0]?.[1]).toMatchObject({
      input: { statedAge: '45', lowestAge: '38' },
    });
  });

  test('a page drawn before another change is refused before anything is written', async () => {
    await expect(save({ expected: '6', training_day: '2027-07-11' })).rejects.toMatchObject({
      code: 'stale',
    });
    for (const write of writes) expect(write).not.toHaveBeenCalled();
  });

  test('the name is saved alone, over the days that are stored', async () => {
    await saveIdentity(
      client,
      SEASON_ID,
      new URLSearchParams({ expected: '7', 'name.en': 'Example Camps' }),
    );
    expect(vi.mocked(updateSeason).mock.calls[0]?.[1]).toMatchObject({
      input: { name: { en: 'Example Camps' }, startsOn: settingsSeason().startsOn },
    });
    expect(setAges).not.toHaveBeenCalled();
  });
});

test('the closed row of the words joins what it says with commas, never with dots', () => {
  const headline = { en: 'Example camps are coming' };
  const said = wordsText(translator('en'), [
    { state: 'announced', headline, sentence: null },
    { state: 'preparation', headline: { ...headline, ro: 'Vin taberele' }, sentence: null },
  ]);
  expect(said).toBe('2 of 5 written, Romanian missing in 1, Spanish missing in 2');
});
