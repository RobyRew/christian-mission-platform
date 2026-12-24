// My trip as data (src/components/trip-steps; docs/slices/P1-22.md, 3.10 to 3.12): which season it opens on, the steps
// of its line and where today stands on it, and the rows of what is to prepare. Every name is invented.
import { describe, expect, test } from 'vitest';

import { translator } from '@platform/i18n';

import type { TripParts, TripSeason } from '../src/components/trip-steps/load.ts';
import { firstMissing, readyRows } from '../src/components/trip-steps/rows.ts';
import {
  stepsOf,
  type TripCourse,
  tripOf,
  type TripStep,
  viewOf,
} from '../src/components/trip-steps/steps.ts';
import { daysLeftText, daysOf, stepText } from '../src/components/trip-steps/words.ts';

const COURSE: TripCourse = {
  state: 'preparing',
  trainingDay: '2027-07-10',
  startsOn: '2027-08-02',
  endsOn: '2027-08-13',
  evaluationDay: '2027-08-28',
  application: { next: 'accepted', sentOn: '2026-11-05' },
};
const course = (more: Partial<TripCourse>): TripCourse => ({ ...COURSE, ...more });
const next = (step: NonNullable<TripCourse['application']>['next']): Partial<TripCourse> => ({
  application: { next: step, sentOn: '2026-11-14' },
});
const states = (steps: readonly TripStep[]) => steps.map(({ step, state }) => `${step} ${state}`);
const todayAt = (steps: readonly TripStep[]) =>
  steps.flatMap(({ step, today }) => (today === true ? [step] : []));

describe('the steps of somebody who goes', () => {
  test('before the season: they get ready, and today lies between that and the training', () => {
    const steps = stepsOf(COURSE, '2026-12-24');
    expect(states(steps)).toEqual([
      'accepted done',
      'ready now',
      'training next',
      'mission next',
      'after next',
    ]);
    expect(todayAt(steps)).toEqual(['ready']);
    expect(steps[3]).toMatchObject({ day: '2027-08-02', until: '2027-08-13' });
  });

  test('once the training has been, it stands behind them', () => {
    expect(states(stepsOf(COURSE, '2027-07-11'))).toEqual([
      'accepted done',
      'training done',
      'ready now',
      'mission next',
      'after next',
    ]);
    // The control: on the day itself it is still to come.
    expect(states(stepsOf(COURSE, '2027-07-10'))[1]).toBe('ready now');
  });

  test('on the mission, today stands at it', () => {
    const steps = stepsOf(course({ state: 'in_mission' }), '2027-08-04');
    expect(states(steps)).toEqual([
      'accepted done',
      'ready done',
      'training done',
      'mission now',
      'after next',
    ]);
    expect(todayAt(steps)).toEqual(['mission']);
  });

  test('after the mission every step is behind them, and the line has no today', () => {
    const steps = stepsOf(course({ state: 'archived' }), '2027-12-01');
    expect(steps.every(({ state }) => state === 'done')).toBe(true);
    expect(todayAt(steps)).toEqual([]);
    expect(states(stepsOf(course({ state: 'thanks' }), '2027-08-20')).at(-1)).toBe('after now');
  });

  test('somebody of a team who sent no application has no step of one, and a season without days has none', () => {
    const bare = course({
      application: null,
      trainingDay: null,
      startsOn: null,
      endsOn: null,
      evaluationDay: null,
    });
    expect(stepsOf(bare, '2026-12-24')).toEqual([
      { step: 'ready', state: 'now', today: true },
      { step: 'mission', state: 'next' },
      { step: 'after', state: 'next' },
    ]);
  });
});

describe('the steps of somebody who waits', () => {
  test('are those of the answer, then the days of the season', () => {
    expect(states(stepsOf(course(next('sent')), '2026-12-24'))).toEqual([
      'sent done',
      'read next',
      'answer next',
      'training next',
      'mission next',
    ]);
    expect(states(stepsOf(course(next('review')), '2026-12-24'))[1]).toBe('read now');
    expect(states(stepsOf(course(next('waitlisted')), '2026-12-24'))[2]).toBe('answer now');
  });

  test('an application that was not sent, was declined or was withdrawn has no line', () => {
    for (const each of ['send', 'declined', 'withdrawn'] as const) {
      expect([each, viewOf(course(next(each))), stepsOf(course(next(each)), '2026-12-24')]).toEqual(
        [each, 'still', []],
      );
    }
  });
});

describe('the season My trip opens on', () => {
  const past = course({ state: 'archived', startsOn: '2025-08-04' });
  const older = course({ state: 'archived', startsOn: '2024-08-04' });

  test('is the one the person goes to, then one they wait for, then one not finished, then the last past', () => {
    const waits = course(next('review'));
    const unsent = course(next('send'));
    const refused = course(next('declined'));
    expect(tripOf([past, refused, unsent, waits, COURSE])).toBe(COURSE);
    expect(tripOf([past, refused, unsent, waits])).toBe(waits);
    expect(tripOf([past, refused, unsent])).toBe(unsent);
    expect(tripOf([refused, older, past])).toBe(past);
    expect(tripOf<TripCourse>([])).toBeUndefined();
  });

  test('of two the person goes to, the sooner', () => {
    const later = course({ startsOn: '2028-08-01' });
    expect(tripOf([later, COURSE])).toBe(COURSE);
  });
});

describe('the words of a step', () => {
  test('its days are written as a language writes them, without the year', () => {
    expect(daysOf('2027-08-02', '2027-08-13', 'en').replace(/\s/g, '')).toBe('2–13August');
    expect(daysOf('2027-07-30', '2027-08-13', 'ro')).toMatch(/30 iulie.*13 august/);
    expect(daysOf('2027-07-10', undefined, 'es')).toBe('10 de julio');
  });

  test('the days left are said until the season starts', () => {
    expect(daysLeftText(translator('ro'), 'ro', 220)).toBe('Mai sunt 220 de zile');
    expect(daysLeftText(translator('ro'), 'ro', 1)).toBe('Mai e 1 zi');
    expect(daysLeftText(translator('en'), 'en', null)).toBeUndefined();
  });

  test('today stands half a step after what is being done', () => {
    const step: TripStep = { step: 'ready', state: 'now', today: true };
    expect(stepText(translator('en'), 'en', step)).toEqual({
      name: 'Getting ready',
      state: 'now',
      today: 0.5,
    });
  });
});

describe('what is to prepare', () => {
  const season: TripSeason = {
    ...COURSE,
    id: '5ca1e000-0000-4000-8000-00000000000a',
    slug: 'example-summer',
    name: { en: 'Example Summer' },
    today: '2026-12-24',
    daysLeft: 220,
    team: null,
  };
  const none: TripParts = {
    trip: undefined,
    rules: undefined,
    checklist: undefined,
    surveys: [],
    events: [],
    writes: false,
  };
  const words = {
    t: translator('en'),
    locale: 'en',
    url: new URL('https://app.example.org/trip/example-summer?lang=en'),
  } as const;
  const trip = (more: Record<string, unknown>): TripParts['trip'] =>
    ({
      season: season.id,
      travel: null,
      open: true,
      contribution: { expected: { amountMinor: 100_000, currency: 'MDL' }, state: 'pending' },
      ...more,
    }) as unknown as TripParts['trip'];
  const checklist = (ticked: number) =>
    ({ id: season.id, items: 6, ticked }) as unknown as TripParts['checklist'];
  const rules = (acknowledgedAt: Date | null) =>
    ({ rules: {}, acknowledgedAt, earlierAt: null }) as unknown as TripParts['rules'];

  test('the rows keep one order, and the first thing missing is the main action', () => {
    const rows = readyRows(
      season,
      { ...none, trip: trip({}), checklist: checklist(2), rules: rules(null) },
      words,
    );
    expect(rows.map(({ key, state }) => `${key} ${state}`)).toEqual([
      'travel missing',
      'contribution open',
      'bring missing',
      'rules missing',
    ]);
    expect(firstMissing(rows)?.key).toBe('travel');
    const travelled = {
      arrivalOn: '2027-08-01',
      arrivalTime: '14:30',
      arrivalPlace: 'Example Airport',
    };
    const later = readyRows(
      season,
      { ...none, trip: trip({ travel: travelled }), checklist: checklist(2), rules: rules(null) },
      words,
    );
    expect(later[0]?.description).toBe('1 August, 14:30, Example Airport');
    expect(firstMissing(later)?.key).toBe('bring');
  });

  test('the contribution never is, since the site takes no payment, and says what it is in one line', () => {
    const rows = readyRows(
      season,
      { ...none, trip: trip({ open: false }), checklist: checklist(6) },
      words,
    );
    expect(firstMissing(rows)).toBeUndefined();
    expect(rows[1]?.description).toMatch(/^1,000 MDL, not paid$/);
  });

  test('every row leads to the page it still has, in the language of the address', () => {
    const rows = readyRows(
      season,
      { ...none, trip: trip({}), checklist: checklist(2), rules: rules(null) },
      words,
    );
    for (const row of rows) expect(row.href).toContain('lang=en');
    expect(rows[0]?.href).toMatch(/^\/travel\/example-summer/);
    expect(rows[3]?.href).toMatch(/^\/checklists\/rules/);
  });

  test('a part that is not the person’s has no row', () => {
    expect(readyRows(season, none, words)).toEqual([]);
  });
});
