// The opening of the teams on the office's side (docs/slices/P1-24.md, section 4), without a page: the line at the title,
// what the sheet holds when it is drawn, what a post of it asks of the store, and what a script writes in its foot. The
// hours are of the season's own clock, which is three hours ahead of UTC in summer.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { type Locale, translator } from '@platform/i18n';
import { TeamError } from '@platform/season/teams/errors';
import { closeOpening, readOpening, type TeamOpening } from '@platform/season/teams/opening';
import type * as WhenOf from '@platform/season/teams/when';
import { momentIn } from '@platform/season/teams/when';

import { dayWords } from '../src/components/teams/open-teams.ts';
import { planOf, sheetValues, takeBack } from '../src/components/teams/opening-plan.ts';
import { openingLine } from '../src/components/teams/opening-words.ts';
import { daysOf, NOW, openingOf } from './support/teams-world.ts';

vi.mock('@platform/season/teams/opening', () => ({ closeOpening: vi.fn(), readOpening: vi.fn() }));
vi.mock('@platform/season/teams/when', async (importOriginal) => ({
  ...(await importOriginal<typeof WhenOf>()),
  momentIn: vi.fn(),
}));

const ZONE = 'Europe/Bucharest';
const at = (iso: string): Date => new Date(iso);
/** An hour that is set for the afternoon of the training day. */
const PLANNED = { way: 'hour', opensAt: at('2027-07-10T13:00:00Z'), closable: true } as const;
const line = (over: Partial<TeamOpening>, locale: Locale = 'en') =>
  openingLine(translator(locale), locale, openingOf(over), ZONE);

describe('the line at the title', () => {
  test('says that they are a secret, until when, and who knows', () => {
    expect(line({})).toEqual({
      sky: 'night',
      secret: true,
      text: 'Still a secret. Nobody has been told yet.',
    });
    expect(line({ ...PLANNED, told: 4 }).text).toBe('A secret until 10 July at 16:00.');
    expect(line({ ...PLANNED, leadersAt: at('2027-07-09T15:00:00Z') }).text).toBe(
      'A secret until 10 July at 16:00. The leaders know from 9 July at 18:00.',
    );
    expect(line({ ...PLANNED, leadersAt: at('2027-05-06T15:00:00Z') }).text).toBe(
      'A secret until 10 July at 16:00. The leaders know theirs.',
    );
    expect(line({ leaders: 'placed' }).text).toBe('Still a secret. The leaders know theirs.');
    expect(line({ way: 'now', opensAt: new Date(NOW.getTime() + 30_000), told: 1 }).text).toBe(
      'The teams open in a moment.',
    );
  });

  test('says the year of an hour that is not of this one, so that a mistyped year is seen', () => {
    const later = { ...PLANNED, opensAt: at('2028-07-10T13:00:00Z') };
    expect(line(later).text).toBe(
      'A secret until 10 July 2028 at 16:00. Nobody has been told yet.',
    );
    expect(line(later, 'ro').text).toContain('pe 10 iulie 2028, la 16:00');
    expect(line({ ...later, leadersAt: at('2028-01-02T13:00:00Z') }).text).toContain(
      'The leaders know from 2 January 2028 at 15:00.',
    );
  });

  test('turns into how many have opened theirs once they are open, and since when', () => {
    const out = { way: 'hour', teamsOut: 6, opened: 18, people: 32 } as const;
    expect(line({ ...out, opensAt: at('2027-05-01T13:00:00Z') })).toEqual({
      sky: 'morning',
      secret: false,
      text: '18 of 32 have opened theirs, since Saturday at 16:00',
    });
    expect(line({ ...out, opensAt: at('2027-05-07T05:00:00Z') }).text).toContain(
      'since today at 08:00',
    );
    // A week ago the day of the week alone would name today.
    expect(line({ ...out, opensAt: at('2027-04-30T13:00:00Z') }).text).toContain(
      'since 30 April at 16:00',
    );
    expect(line({ ...out, opened: 32, opensAt: at('2027-05-01T13:00:00Z') }).text).toBe(
      'Everybody has opened theirs',
    );
    expect(line({ ...out, opensAt: at('2027-05-01T13:00:00Z') }, 'ro').text).toBe(
      '18 din 32 și-au deschis echipa, de sâmbătă, de la 16:00',
    );
  });

  test('of a season that keeps no secret says that everybody knows', () => {
    expect(line({ participants: 'placed' })).toMatchObject({ sky: 'morning', secret: false });
  });
});

describe('the sheet', () => {
  test('begins with the afternoon of the training day, the countdown, and the leaders as the season says', () => {
    expect(sheetValues(openingOf(), daysOf())).toEqual({
      way: 'hour',
      day: '2027-07-10',
      hour: '16:00',
      countdown: true,
      leaders: false,
      leadersDay: '2027-07-09',
      leadersHour: '16:00',
    });
    expect(sheetValues(openingOf({ leaders: 'before' }), daysOf()).leaders).toBe(true);
  });

  test('proposes no hour that is past, nor one before the training has begun', () => {
    const past = sheetValues(openingOf(), daysOf({ trainingDay: '2027-05-06' }));
    expect([past.day, past.hour, past.leadersDay]).toEqual(['', '', '']);
    const evening = sheetValues(openingOf(), daysOf({ trainingHour: '18:00' }));
    expect([evening.day, evening.hour]).toEqual(['2027-07-10', '']);
  });

  test('has the hour that is set, by the clock of the season', () => {
    const set = openingOf({
      ...PLANNED,
      countdown: false,
      leaders: 'before',
      leadersAt: at('2027-07-09T21:30:00Z'),
    });
    expect(sheetValues(set, daysOf())).toMatchObject({
      day: '2027-07-10',
      hour: '16:00',
      countdown: false,
      leaders: true,
      leadersDay: '2027-07-10',
      leadersHour: '00:30',
    });
  });

  test('has the leaders as the plan has them, and not as the season was left by an earlier one', () => {
    // `team_opening_set` leaves `before` with the season once an hour of the leaders was planned.
    const taken = openingOf({ ...PLANNED, leaders: 'before', leadersAt: null });
    expect(sheetValues(taken, daysOf()).leaders).toBe(false);
    const soon = new Date(NOW.getTime() + 20_000);
    expect(
      sheetValues(openingOf({ way: 'now', opensAt: soon, leaders: 'before' }), daysOf()).leaders,
    ).toBe(false);
  });

  test('keeps what was typed when it was refused', () => {
    const typed = { way: 'hour', day: '2027-05-01', hour: '10:00', leaders: 'yes' };
    expect(sheetValues(openingOf(), daysOf(), typed)).toMatchObject({
      day: '2027-05-01',
      countdown: false,
      leaders: true,
      leadersDay: '',
    });
  });
});

describe('what a post asks', () => {
  const CLIENT = { query: vi.fn() };
  const typed = {
    way: 'hour',
    version: '4',
    day: '2027-07-10',
    hour: '16:00',
    countdown: 'yes',
    leadersDay: '2027-07-09',
    leadersHour: '18:00',
  };
  const ask = (form: Record<string, string>) => planOf(CLIENT, 'season', new URLSearchParams(form));

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(readOpening).mockResolvedValue(openingOf());
    vi.mocked(momentIn).mockImplementation((_client, _season, { day, hour }) =>
      Promise.resolve(day === '' || hour === '' ? null : at(`${day}T${hour}:00+03:00`)),
    );
  });

  test('is an hour of the season with its countdown, and the hour of the leaders when they know first', async () => {
    const plan = {
      season: 'season',
      way: 'hour',
      opensAt: at('2027-07-10T13:00:00Z'),
      countdown: true,
      leadersAt: null,
      version: 4,
    };
    expect(await ask(typed)).toEqual(plan);
    expect(await ask({ ...typed, countdown: '', leaders: 'yes' })).toEqual({
      ...plan,
      countdown: false,
      leadersAt: at('2027-07-09T15:00:00Z'),
    });
  });

  test('is now and nothing else, whatever the other fields hold', async () => {
    expect(await ask({ ...typed, way: 'now', leaders: 'yes' })).toEqual({
      season: 'season',
      way: 'now',
      version: 4,
    });
  });

  test.each([
    ['no hour', { hour: '' }, 'opensAt'],
    ['an hour that is past', { day: '2027-05-07', hour: '11:59' }, 'opensAt'],
    ['no way', { way: '' }, 'opensAt'],
    ['no hour for the leaders', { leaders: 'yes', leadersHour: '' }, 'leadersAt'],
    ['one of theirs that is past', { leaders: 'yes', leadersDay: '2027-05-06' }, 'leadersAt'],
    ['one after everybody', { leaders: 'yes', leadersDay: '2027-07-11' }, 'leadersAt'],
  ])('is refused by its field with %s', async (_what, change, field) => {
    const refused = await ask({ ...typed, ...change }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(TeamError);
    expect(refused).toMatchObject({ code: 'invalid', fields: [field] });
  });

  test('leaves the leaders what they know when the hour of the others moves', async () => {
    const known = at('2027-05-06T15:00:00Z');
    vi.mocked(readOpening).mockResolvedValue(openingOf({ ...PLANNED, leadersAt: known }));
    expect(await ask(typed)).toMatchObject({ leadersAt: known });
  });
});

describe('taking it back', () => {
  beforeEach(() => vi.resetAllMocks());

  test('is of the plan the page was drawn from, and of none that a colleague made since', async () => {
    vi.mocked(readOpening).mockResolvedValue(openingOf({ ...PLANNED, version: 5 }));
    await expect(takeBack({} as never, 'season', 4)).rejects.toMatchObject({ code: 'stale' });
    expect(closeOpening).not.toHaveBeenCalled();

    vi.mocked(readOpening)
      .mockResolvedValueOnce(openingOf({ ...PLANNED, version: 5 }))
      .mockResolvedValueOnce(openingOf({ version: 6 }));
    await takeBack({} as never, 'season', 5);
    expect(closeOpening).toHaveBeenCalledWith(expect.anything(), { season: 'season' });

    // A plan that came between the two readings.
    vi.mocked(readOpening)
      .mockResolvedValueOnce(openingOf({ ...PLANNED, version: 5 }))
      .mockResolvedValueOnce(openingOf({ version: 7 }));
    await expect(takeBack({} as never, 'season', 5)).rejects.toMatchObject({ code: 'stale' });
  });
});

test('the foot names the day as it was picked, in the language of the page', () => {
  expect(dayWords('2027-07-10', 'en', '2027')).toBe('10 July');
  expect(dayWords('2027-07-10', 'ro', '2027')).toBe('10 iulie');
  expect(dayWords('2028-07-10', 'en', '2027')).toBe('10 July 2028');
  expect(dayWords('', 'en', '2027')).toBeUndefined();
});
