// What Today says before camp and between two seasons (apps/app/src/components/portal/{before,ready,years}.ts;
// docs/slices/P1-23.md, section 7): the village of the last time, a day at camp from the hours of its programme, the days
// ahead, what is given already, the years in their colours and the season that comes next. Nothing is said that no row
// says. Every name is invented.
import { describe, expect, test } from 'vitest';

import type { OwnTrip } from '@platform/apply/trip/travel';
import { translator } from '@platform/i18n';
import type { OwnEvent } from '@platform/season/events/portal';

import {
  dayAhead,
  DAYS_MOST,
  daysAhead,
  lastTime,
  SPOTS_MOST,
} from '../src/components/portal/before.ts';
import { keptFacts, readyFacts } from '../src/components/portal/ready.ts';
import type { Given } from '../src/components/portal/waiting.ts';
import { nextSeasonOf, seasonLook, yearsOf } from '../src/components/portal/years.ts';
import type { FrameSeason } from '../src/panel/season.ts';

const t = translator('en');
const words = { t, locale: 'en' } as const;

const event = (id: string, at: string, over: Partial<OwnEvent> = {}): OwnEvent => ({
  id,
  season: 'season-a',
  kind: 'meeting',
  visibility: 'season',
  title: { en: id },
  description: null,
  place: null,
  startsAt: new Date(at),
  endsAt: new Date(Date.parse(at) + 3_600_000),
  allDay: false,
  timeZone: 'Europe/Bucharest',
  cancelled: false,
  seasonName: null,
  regionName: null,
  ...over,
});

describe('a day at camp by the hour', () => {
  const season = { id: 'season-a', startsOn: '2027-08-02', endsOn: '2027-08-13' };
  const day = (date: string, hours: readonly number[]) =>
    hours.map((hour) =>
      event(`${date} ${String(hour)}`, `${date}T${String(hour).padStart(2, '0')}:00:00Z`),
    );
  const ids = (events: readonly OwnEvent[]) => events.map(({ id }) => id);

  test('is the first full day of the programme, its first and its last hour among five', () => {
    const programme = [
      ...day('2027-08-03', [5, 7, 9, 11, 13, 15, 17]),
      ...day('2027-08-02', [15, 17, 19]),
      ...day('2027-08-04', [5, 7, 9, 11, 13]),
    ];
    const spots = dayAhead(programme, season);
    expect(spots).toHaveLength(SPOTS_MOST);
    expect(ids(spots).at(0)).toBe('2027-08-03 5');
    expect(ids(spots).at(-1)).toBe('2027-08-03 17');
    expect(ids(spots)).toEqual(
      [...ids(spots)].sort((one, other) => Number(one.slice(11)) - Number(other.slice(11))),
    );
  });

  test('is nothing with fewer than three hours, which would make a day up', () => {
    expect(dayAhead(day('2027-08-03', [5, 7]), season)).toEqual([]);
    expect(dayAhead([], season)).toEqual([]);
    expect(ids(dayAhead(day('2027-08-03', [5, 7, 9]), season))).toHaveLength(3);
  });

  test('is of this season alone, and of its days: no other hour counts', () => {
    const hours = [5, 7, 9];
    const others = [
      day('2027-08-03', hours).map((each) => ({ ...each, season: 'season-b' })),
      day('2027-08-03', hours).map((each) => ({ ...each, season: null })),
      day('2027-08-03', hours).map((each) => ({ ...each, cancelled: true })),
      day('2027-08-03', hours).map((each) => ({ ...each, allDay: true })),
      day('2027-07-10', hours),
      day('2027-08-14', hours),
    ];
    for (const each of others) expect(dayAhead(each, season)).toEqual([]);
    expect(dayAhead(day('2027-08-03', hours), { ...season, startsOn: null })).toEqual([]);
  });
});

describe('where they were the last time', () => {
  const team = (season: string, place: string) =>
    ({
      season: { id: season, slug: season, name: { en: season }, state: 'archived' },
      location: { name: place, place: null },
    }) as Parameters<typeof lastTime>[0][number];
  const past = [
    { id: 'season-2025', startsOn: '2025-08-04' },
    { id: 'season-2026', startsOn: '2026-08-03' },
    { id: 'season-a', startsOn: '2027-08-02' },
  ];

  test('is the latest season before this one with a team of theirs', () => {
    const teams = [team('season-2025', 'Podul Mare'), team('season-2026', 'Livada Veche')];
    expect(lastTime(teams, past, 'season-a')).toEqual({ place: 'Livada Veche', year: '2026' });
    expect(lastTime(teams.slice(0, 1), past, 'season-a')).toEqual({
      place: 'Podul Mare',
      year: '2025',
    });
  });

  test('is nothing without a team, and never this season itself', () => {
    expect(lastTime([], past, 'season-a')).toBeUndefined();
    expect(lastTime([team('season-a', 'Livada Veche')], past, 'season-a')).toBeUndefined();
    expect(lastTime([team('season-2026', '')], past, 'season-a')).toBeUndefined();
  });
});

describe('the days ahead', () => {
  const season: Parameters<typeof daysAhead>[1] = {
    startsOn: '2027-08-02',
    trainingDay: '2027-07-10',
    trainingHour: '10:00',
    trainingVenue: 'Casa Nord',
    timeZone: 'Europe/Bucharest',
    today: '2027-06-17',
  };
  const said = (days: ReturnType<typeof daysAhead>) =>
    days.map(({ day, kind, hour, place }) => [day, kind, hour, place]);

  test('are the events before the camp, the training and the day the teams are told, by their day', () => {
    const events = [
      event('evening', '2027-06-20T15:00:00Z', { place: 'online' }),
      event('at camp', '2027-08-03T06:00:00Z'),
    ];
    expect(said(daysAhead(events, season, new Date('2027-07-08T16:00:00Z')))).toEqual([
      ['2027-06-20', 'event', '18:00', 'online'],
      ['2027-07-08', 'team', '19:00', undefined],
      ['2027-07-10', 'training', '10:00', 'Casa Nord'],
    ]);
  });

  test('say the training once: an event of it stands in its place', () => {
    const training = event('training', '2027-07-10T07:00:00Z', { kind: 'training' });
    expect(said(daysAhead([training], season, undefined))).toEqual([
      ['2027-07-10', 'event', '10:00', undefined],
    ]);
  });

  test('say no day of the teams while the office does not show one, and no training that has been', () => {
    expect(daysAhead([], season, undefined).map(({ kind }) => kind)).toEqual(['training']);
    expect(daysAhead([], { ...season, today: '2027-07-11' }, undefined)).toEqual([]);
  });

  test('are four at the most', () => {
    const many = Array.from({ length: 9 }, (_, index) =>
      event(`event-${String(index)}`, `2027-06-2${String(index)}T15:00:00Z`),
    );
    expect(daysAhead(many, season, undefined)).toHaveLength(DAYS_MOST);
  });
});

describe('what is ready', () => {
  const trip = (more: Partial<OwnTrip>): OwnTrip =>
    ({
      season: 'season-a',
      travel: null,
      contribution: { state: 'pending', expected: null, note: null },
      ...more,
    }) as OwnTrip;
  const given = (more: Partial<Given>): Given => ({
    trips: [],
    rules: undefined,
    lists: [],
    ...more,
  });
  const list = (ticked: number, items: number) =>
    ({ id: 'season-a', ticked, items }) as unknown as Given['lists'][number];
  const travel = (arrivalTime: string | null) =>
    ({ arrivalOn: '2027-07-30', arrivalTime }) as unknown as OwnTrip['travel'];

  test('is said in a few words each, in one order', () => {
    const all = given({
      trips: [
        trip({
          travel: travel('22:10'),
          contribution: { state: 'paid', expected: null, note: null },
        }),
      ],
      rules: { acknowledgedAt: new Date() } as unknown as Given['rules'],
      lists: [list(6, 6)],
    });
    expect(readyFacts(all, { size: 'm' } as never, 'season-a', words)).toEqual([
      t('portal.today.have.given'),
      t('portal.today.have.rules'),
      t('portal.today.have.arrive', { when: '30 July, 22:10' }),
      t('portal.today.have.packed'),
      `${t('trip.own.shirt')}, M`,
    ]);
  });

  test('leaves out what is missing, what is another season’s, and an hour nobody gave', () => {
    expect(readyFacts(undefined, undefined, 'season-a', words)).toEqual([]);
    const owed = { state: 'pending', expected: { amountMinor: 15_000, currency: 'EUR' } };
    const owes = { contribution: owed as unknown as OwnTrip['contribution'] };
    const half = given({ trips: [trip(owes)], lists: [list(5, 6), list(0, 0)] });
    expect(readyFacts(half, undefined, 'season-a', words)).toEqual([]);
    const elsewhere = given({ trips: [trip({ season: 'season-b', travel: travel('22:10') })] });
    expect(readyFacts(elsewhere, undefined, 'season-a', words)).toEqual([]);
    const day = given({ trips: [trip({ ...owes, travel: travel(null) })] });
    expect(readyFacts(day, undefined, 'season-a', words)).toEqual([
      t('portal.today.have.arrive', { when: '30 July' }),
    ]);
  });
});

// docs/slices/P1-24.md, 2.3, rule 10: friends hold their phones side by side.
test('a contribution with nothing left to give is said in the same words, whatever became of it', () => {
  const expected = { amountMinor: 15_000, currency: 'EUR' };
  const note = { en: 'Invented words of the team' };
  const kinds = [
    { state: 'paid', expected, note: null },
    { state: 'scholarship', expected, note },
    { state: 'scholarship', expected: null, note: null },
    { state: 'waived', expected, note },
    { state: 'paid', expected: null, note: null },
    { state: 'pending', expected: null, note: null },
  ];
  const facts = kinds.map((contribution) =>
    readyFacts(
      {
        trips: [{ season: 'season-a', travel: null, contribution } as unknown as OwnTrip],
        rules: undefined,
        lists: [],
      },
      undefined,
      'season-a',
      words,
    ),
  );
  expect(facts).toEqual(kinds.map(() => [t('portal.today.have.given')]));
});

describe('what the last answers hold', () => {
  const kept = (helps: string[], size: string | null) =>
    keptFacts({ year: '2027', helps, size }, words);

  test('is how the person helps, in the order of the form and three of it, and their T-shirt', () => {
    expect(kept(['songs', 'crafts'], 'm')).toBe('Crafts, music, T-shirt M');
    expect(kept(['chapel', 'songs', 'games', 'sports', 'crafts'], null)).toBe(
      'Crafts, sports, games',
    );
    expect(kept([], 'xl')).toBe('T-shirt XL');
    const ro = { t: translator('ro'), locale: 'ro' } as const;
    expect(keptFacts({ year: '2027', helps: ['songs'], size: 'm' }, ro)).toBe('Muzică, tricou M');
  });

  test('is nothing for answers that say neither, and names no key the form does not have', () => {
    expect(kept([], null)).toBeUndefined();
    expect(kept(['other', 'something_gone'], null)).toBeUndefined();
  });
});

describe('the years', () => {
  const season = (
    id: string,
    starts: string | null,
    over: Partial<FrameSeason> = {},
  ): FrameSeason =>
    ({
      id,
      slug: `summer-${id}`,
      name: { en: `Summer ${id}` },
      state: 'archived',
      time_zone: 'Europe/Bucharest',
      colour: 'green',
      days: { starts_on: starts },
      ...over,
    }) as FrameSeason;
  const team = { id: 'team-a', season: 'a', place: 'Livada Veche', leads: false, albumUrl: null };

  test('are told apart by the year, or by the name where two seasons share it, each with its team and its sea', () => {
    const years = yearsOf(
      [
        season('a', '2027-08-02'),
        season('b', '2026-12-01', { colour: 'rose' }),
        season('c', '2026-08-03'),
        season('d', null),
      ],
      [team],
    );
    expect(years.map(({ year }) => year)).toEqual(['2027', undefined, undefined, undefined]);
    expect(years.map((each) => each.team?.place)).toEqual([
      'Livada Veche',
      undefined,
      undefined,
      undefined,
    ]);
    expect(years.map(({ look }) => [look.seed, look.colour]).slice(0, 2)).toEqual([
      ['summer-a', 'green'],
      ['summer-b', 'rose'],
    ]);
  });

  test('a season the frame does not know has waves of its own', () => {
    const frame = { seasons: [season('a', '2027-08-02')], years: [season('b', '2026-08-03')] };
    expect(seasonLook(frame, { id: 'b', slug: 'summer-b' }).colour).toBe('green');
    expect(seasonLook(frame, { id: 'z', slug: 'summer-z' })).toMatchObject({ seed: 'summer-z' });
    expect(seasonLook(undefined, { id: 'a', slug: 'summer-a' })).toMatchObject({
      seed: 'summer-a',
    });
  });

  test('the season that comes is open, or opens on a day; without a day nothing is said of it', () => {
    const next = (state: string, days: Record<string, string | null>) =>
      nextSeasonOf(season('n', '2028-08-01', { state, days } as Partial<FrameSeason>));
    const days = { registration_opens_on: '2028-02-01', registration_closes_on: '2028-05-31' };
    expect(next('registration_open', days)).toMatchObject({ state: 'open', until: '2028-05-31' });
    expect(next('draft', days)).toMatchObject({ state: 'announced', opens: '2028-02-01' });
    expect(
      next('draft', { registration_opens_on: null, registration_closes_on: null }),
    ).toBeUndefined();
    expect(nextSeasonOf(undefined)).toBeUndefined();
  });
});
