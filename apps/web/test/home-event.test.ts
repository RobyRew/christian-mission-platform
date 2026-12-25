/**
 * The featured season as schema.org describes an event (docs/slices/P1-06.md, decision 20; ruling 16):
 * `seasonEvent` gives an `Event` only for a season with a start day. The database keeps a featured season
 * without its dates from reaching the page (a public state has them, P1-01), so the case of a season with
 * no start day is held here, without a database.
 *
 * Beside it, ruling 13: the home module reads the season's pictures on the shared pool of `database.ts`
 * and makes no reader of its own.
 */
import type { PublicSeason } from '@platform/season/public';
import { describe, expect, test } from 'vitest';

import * as home from '../src/home.ts';

const ORIGIN = 'https://mission.example.org';
const CONTEXT = { locale: 'en', organisation: 'Example Mission', origin: ORIGIN } as const;

/** 10:00 in Bucharest on 11 July 2027 (summer time, UTC+3). */
const STARTS_AT = new Date('2027-07-11T07:00:00Z');

function season(overrides: Partial<PublicSeason> = {}): PublicSeason {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    slug: 'brindle-summer-2027',
    name: {
      en: 'Brindle Summer Season',
      ro: 'Sezonul de vară Brindle',
      es: 'Temporada de verano Brindle',
    },
    place: null,
    kind: 'mission',
    state: 'registration_open',
    featured: true,
    timeZone: 'Europe/Bucharest',
    registrationOpensOn: '2027-01-15',
    registrationClosesOn: '2027-05-31',
    trainingDay: '2027-06-20',
    startsOn: '2027-07-11',
    endsOn: '2027-07-25',
    evaluationDay: null,
    answersOn: null,
    contributionDueOn: null,
    travelDueOn: null,
    statedAge: null,
    startHour: '10:00',
    startsAt: STARTS_AT,
    trainingVenue: null,
    trainingAddress: null,
    trainingHour: null,
    hero: null,
    words: null,
    costs: [],
    ...overrides,
  };
}

describe('ruling 16: seasonEvent', () => {
  test('gives no event for a season with no start day', () => {
    const undated = season({ startsOn: null, startsAt: null, endsOn: null });
    expect(home.seasonEvent(undated, CONTEXT)).toBeUndefined();
  });

  test('gives no event for a season with a start day but no start instant', () => {
    expect(home.seasonEvent(season({ startsAt: null }), CONTEXT)).toBeUndefined();
  });

  test('gives no event with no featured season', () => {
    expect(home.seasonEvent(null, CONTEXT)).toBeUndefined();
  });

  test('gives the event of a season with a start day: its start instant and its end day', () => {
    const event = home.seasonEvent(season(), CONTEXT);
    expect(event).toMatchObject({
      '@type': 'Event',
      name: 'Brindle Summer Season',
      startDate: STARTS_AT.toISOString(),
      endDate: '2027-07-25',
      url: `${ORIGIN}/`,
    });
    expect(event).not.toHaveProperty('location');
  });

  test("gives the season's place in the language, else in English (P1-21)", () => {
    const placed = season({ place: { en: 'Example Valley', ro: 'Valea Exemplu' } });
    const place = (locale: 'en' | 'ro' | 'es') =>
      home.seasonEvent(placed, { ...CONTEXT, locale })?.location;
    expect(place('en')).toEqual({
      '@type': 'Place',
      name: 'Example Valley',
      address: 'Example Valley',
    });
    expect(place('ro')).toMatchObject({ name: 'Valea Exemplu' });
    expect(place('es')).toMatchObject({ name: 'Example Valley' });
  });
});

describe('ruling 13: the readers of the home module', () => {
  test('make no reader on a pool of their own', () => {
    expect(Object.keys(home)).not.toContain('homeReader');
    expect(Object.keys(home)).toContain('seasonImages');
  });
});
