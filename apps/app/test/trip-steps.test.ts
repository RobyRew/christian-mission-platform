// My trip as data (src/components/trip-steps; docs/slices/P1-22.md, 3.10 to 3.12): which season it opens on, the steps
// of its line and where today stands on it, what is missing, the dates of a season, and where the addresses its parts had
// lead. Every name is invented.
import { describe, expect, test } from 'vitest';

import { translator } from '@platform/i18n';
import type { SeasonDate } from '@platform/season/events/dates';
import type { OwnEvent } from '@platform/season/events/portal';

import { datesOf, type TripParts } from '../src/components/trip-steps/load.ts';
import { firstMissing, missingRows } from '../src/components/trip-steps/rows.ts';
import {
  ahead,
  goesNow,
  goesWith,
  stepsOf,
  type TripCourse,
  tripOf,
  type TripStep,
  viewOf,
} from '../src/components/trip-steps/steps.ts';
import { chipsOf, daysLeftText, daysOf, stepText } from '../src/components/trip-steps/words.ts';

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

  test('the first step has the day they were accepted, where the application remembers it', () => {
    const [accepted] = stepsOf(course({ acceptedOn: '2026-11-21' }), '2026-12-24');
    expect(accepted).toEqual({ step: 'accepted', state: 'done', day: '2026-11-21' });
    expect(stepsOf(COURSE, '2026-12-24')[0]).toEqual({ step: 'accepted', state: 'done' });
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
      'answer next',
      'training next',
      'mission next',
    ]);
    expect(states(stepsOf(course(next('waitlisted')), '2026-12-24'))[1]).toBe('answer now');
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
    const waits = course(next('sent'));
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

describe('the last step', () => {
  test('is called by what happens on its day, and by its place in the year without one', () => {
    const t = translator('en');
    expect(stepText(t, 'en', { step: 'after', state: 'next', day: '2027-08-28' }).name).toBe(
      t('after.lookBack'),
    );
    expect(stepText(t, 'en', { step: 'after', state: 'next' }).name).toBe(t('portal.trip.after'));
  });
});

describe('what is missing', () => {
  const season = {
    slug: 'example-summer',
    travelDueOn: '2027-07-01',
    contributionDueOn: '2027-07-15',
  };
  const NONE = { trip: undefined, rules: undefined, surveys: [] };
  const words = {
    t: translator('en'),
    locale: 'en',
    url: new URL('https://app.example.org/trip/example-summer?lang=en'),
  } as const;
  const trip = (more: Record<string, unknown>): TripParts['trip'] =>
    ({
      travel: null,
      open: true,
      contribution: { expected: { amountMinor: 100_000, currency: 'MDL' }, state: 'pending' },
      ...more,
    }) as unknown as TripParts['trip'];
  const given = { arrivalOn: '2027-08-01', arrivalTime: '14:30', arrivalPlace: 'Example Airport' };
  const rules = (acknowledgedAt: Date | null, earlierAt: Date | null = null): TripParts['rules'] =>
    ({ own: { rules: {}, acknowledgedAt, earlierAt } }) as unknown as TripParts['rules'];
  const survey = {
    survey: { id: 'survey-a', title: { en: 'After the training' }, closesOn: '2027-07-20' },
  } as unknown as TripParts['surveys'][number];

  test('stands in one order, each with its day, and the first given here is the main action', () => {
    const rows = missingRows(
      season,
      { trip: trip({}), rules: rules(null), surveys: [survey] },
      words,
    );
    expect(rows.map(({ key }) => key)).toEqual([
      'travel',
      'contribution',
      'rules',
      'survey-survey-a',
    ]);
    expect(rows.map(({ description }) => description)).toEqual([
      'By 1 July',
      '1,000 MDL, by 15 July. Give it as the team tells you: nothing is paid on this site.',
      undefined,
      expect.stringContaining('20 July'),
    ]);
    expect(firstMissing(rows)?.key).toBe('travel');
  });

  test('what was given is missing no more: the rules come next, and their button stands with them', () => {
    const rows = missingRows(
      season,
      { ...NONE, trip: trip({ travel: given }), rules: rules(null) },
      words,
    );
    expect(rows.map(({ key }) => key)).toEqual(['contribution', 'rules']);
    expect(firstMissing(rows)).toMatchObject({ key: 'rules', href: '#rules', action: undefined });
    expect(missingRows(season, { ...NONE, rules: rules(new Date()) }, words)).toEqual([]);
  });

  test('rules that changed since they were read are to be read again, and say so', () => {
    const [row] = missingRows(season, { ...NONE, rules: rules(null, new Date()) }, words);
    expect(row).toMatchObject({ key: 'rules', description: 'Changed since you read them' });
  });

  test('the contribution is no action, since the site takes no payment', () => {
    const rows = missingRows(season, { ...NONE, trip: trip({ open: false }) }, words);
    expect(rows.map(({ key, href }) => [key, href])).toEqual([['contribution', undefined]]);
    expect(firstMissing(rows)).toBeUndefined();
  });

  test('a contribution that is voluntary, given or excused is never missing', () => {
    const of = (contribution: Record<string, unknown>) =>
      missingRows(season, { ...NONE, trip: trip({ travel: given, contribution }) }, words);
    expect(of({ expected: null, state: 'pending' })).toEqual([]);
    for (const state of ['paid', 'waived']) {
      expect(of({ expected: { amountMinor: 100, currency: 'MDL' }, state }), state).toEqual([]);
    }
  });

  test('a day the season does not promise, or that has gone by, is not said', () => {
    expect(ahead('2027-07-01', '2027-07-01')).toBe('2027-07-01');
    expect(ahead('2027-07-01', '2027-07-02')).toBeNull();
    const bare = { ...season, travelDueOn: null, contributionDueOn: null };
    const rows = missingRows(bare, { ...NONE, trip: trip({}) }, words);
    expect(rows[0]?.description).toBeUndefined();
    expect(rows[1]?.description).toMatch(/^1,000 MDL\. /);
  });

  test('travel leads to its form in the language of the address', () => {
    const [row] = missingRows(season, { ...NONE, trip: trip({}) }, words);
    expect(row?.href).toBe('/travel/example-summer?lang=en');
  });
});

describe('the dates of a season', () => {
  const event = (id: string, season: string | null) => ({ id, season }) as unknown as OwnEvent;
  const day = (id: string) => ({ id, date: 'training' }) as unknown as SeasonDate;
  const calendar = [
    event('of-the-season', 'season-a'),
    event('of-another', 'season-b'),
    event('of-a-region', null),
    day('season-season-a-training'),
    day('season-season-b-training'),
  ];

  test('are its own, and those of no season stand with the one the person goes to next', () => {
    const ids = (id: string, nearest: boolean) =>
      datesOf(calendar, id, nearest).map((each) => each.id);
    expect(ids('season-a', true)).toEqual([
      'of-the-season',
      'of-a-region',
      'season-season-a-training',
    ]);
    expect(ids('season-b', false)).toEqual(['of-another', 'season-season-b-training']);
  });
});

describe('the season an address of before leads to', () => {
  const at = (id: string, more: Partial<TripCourse> = {}) => ({
    ...course(more),
    id,
    slug: `summer-${id}`,
    today: '2026-12-24',
  });
  const goes = at('a');
  const past = at('b', { state: 'archived', startsOn: '2025-08-04' });
  const waits = at('c', next('sent'));

  test('is the one it names, by its id or its slug, and with none named the one they go to next', () => {
    expect(goesWith([past, goes, waits])).toBe(goes);
    expect(goesWith([past, goes, waits], 'b')).toBe(past);
    expect(goesWith([past, goes, waits], 'summer-b')).toBe(past);
  });

  test('is none for a season they wait for, one that is not theirs, and somebody who goes nowhere', () => {
    expect(goesWith([goes, waits], 'c')).toBeUndefined();
    expect(goesWith([goes], 'z')).toBeUndefined();
    expect(goesWith([waits])).toBeUndefined();
  });

  test('with none named is no year that is archived, for a page that holds more than one season', () => {
    const thanked = at('d', { state: 'thanks' });
    expect(goesNow([past, goes, waits])).toBe(goes);
    expect(goesNow([past, thanked])).toBe(thanked);
    expect(goesNow([past, waits])).toBeUndefined();
    // The control: My trip opens on the year that was.
    expect(goesWith([past, waits])).toBe(past);
  });
});

describe('the chips of the seasons', () => {
  const season = (slug: string, startsOn: string | null) => ({
    slug,
    name: { en: `Example ${slug}` },
    startsOn,
  });

  test('say the year, and the name where two share one or there is none', () => {
    const labels = (locale: 'en' | 'ro') =>
      chipsOf(
        [season('a', '2027-08-02'), season('b', '2026-08-02'), season('c', '2026-12-02')],
        locale,
      ).map(({ label, lang }) => [label, lang]);
    expect(labels('en')).toEqual([
      ['2027', undefined],
      ['Example b', undefined],
      ['Example c', undefined],
    ]);
    expect(labels('ro')[1]).toEqual(['Example b', 'en']);
    expect(chipsOf([season('d', null)], 'en')[0]?.label).toBe('Example d');
  });
});
