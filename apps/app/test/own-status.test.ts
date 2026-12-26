// What the page of an application says of it (docs/slices/P1-23.md, sections 7 and 10, step B, parcel B7): the state as its
// title, by when something happens, the steps of the dated line, and what was written in four groups. Every name, day
// and answer is invented.
import { describe, expect, test } from 'vitest';

import type { OwnView } from '@platform/apply/application';
import type { Definition } from '@platform/forms/definition';
import { LOCALES, type Locale, translator } from '@platform/i18n';

import { groupsOf, questionsOf } from '../src/components/application/groups.ts';
import {
  agoText,
  daysLeft,
  leadText,
  lookBackOn,
  parentText,
  seasonLine,
  showsParent,
  standingOf,
  stepsText,
  thanksText,
  titleText,
  toldOf,
} from '../src/components/application/state.ts';
import type { ApplySeason } from '../src/components/apply/season.ts';

import { anOwn, aSeason, asked } from './support/own-status.ts';

const NOW = new Date('2027-05-20T12:00:00Z');
const SEASON = aSeason({
  state: 'registration_open',
  registrationOpensOn: '2027-03-01',
  registrationClosesOn: '2027-05-15',
  answersOn: '2027-06-01',
  trainingDay: '2027-07-10',
  startsOn: '2027-08-02',
  endsOn: '2027-08-13',
  evaluationDay: '2027-09-04',
});
const SENT = '2027-05-16T09:00:00.000Z';

function told(own: Partial<OwnView> = {}, season: Partial<ApplySeason> = {}) {
  return toldOf(anOwn({ submittedAt: SENT, ...own }), { ...SEASON, ...season }, NOW);
}

const title = (
  own: Partial<OwnView> = {},
  season: Partial<ApplySeason> = {},
  locale: Locale = 'en',
) => titleText(translator(locale), locale, told(own, season));
const lead = (own: Partial<OwnView> = {}, season: Partial<ApplySeason> = {}) =>
  leadText(translator('en'), 'en', told(own, season))?.join('');
const steps = (own: Partial<OwnView> = {}, season: Partial<ApplySeason> = {}) =>
  stepsText(translator('en'), 'en', told(own, season));

/** A parent who was asked on the 16th and can answer until the 30th. */
const waiting = (more: Record<string, unknown> = {}): Partial<OwnView> =>
  asked(4, {
    createdAt: '2027-05-16T09:00:00.000Z',
    expiresAt: '2027-05-30T09:00:00.000Z',
    ...more,
  });

describe('the title is the state', () => {
  test('"We have what you wrote" until somebody opens it, and "We are reading" from then on', () => {
    expect(title()).toBe('We have what you wrote');
    expect(title({ status: 'in_review' })).toBe('We are reading what you wrote');
  });

  test('a parent who has not agreed comes before both, and no more once they agreed', () => {
    const states = (more: Partial<OwnView>) =>
      (['submitted', 'in_review'] as const).map((status) =>
        standingOf(anOwn({ ...more, status }), told({ ...more, status }).guardian, SEASON),
      );
    expect(states(waiting())).toEqual(['parent', 'parent']);
    const agreed = waiting();
    expect(
      states({
        ...agreed,
        guardian: { ...agreed.guardian, consentGiven: true } as OwnView['guardian'],
      }),
    ).toEqual(['sent', 'reading']);
  });

  test('an email that did not reach the parent has another title than one that did', () => {
    const reached = title(waiting());
    expect(title(waiting({ mail: 'undelivered' }))).not.toBe(reached);
    expect(title(waiting({ mail: 'lost' }))).not.toBe(reached);
  });

  test('somebody accepted reads the days that are left, and that they come once the season has begun', () => {
    expect(title({ status: 'accepted' }, { state: 'preparation' })).toContain('74');
    expect(title({ status: 'accepted' }, { state: 'in_mission', startsOn: '2027-05-18' })).toBe(
      translator('en')('portal.next.accepted'),
    );
  });

  test('a season that is over says thank you by name, and without one when there is none', () => {
    expect(title({ status: 'accepted' }, { state: 'thanks' })).toBe('Thank you, Nadia');
    expect(title({ status: 'accepted', core: {} }, { state: 'archived' })).toBe('Thank you');
    expect(thanksText(translator('ro'), '')).toBe('Îți mulțumim');
  });

  test('of a season that is over and was never answered it says so, and promises nothing', () => {
    const ended = translator('en')('applicationPage.state.ended');
    for (const state of ['thanks', 'archived'] as const) {
      for (const own of [
        { status: 'submitted' },
        { status: 'in_review' },
        { status: 'waitlisted' },
        waiting(),
      ] as const) {
        expect(title(own, { state })).toBe(ended);
        expect(lead(own, { state })).toBeUndefined();
        expect(steps(own, { state })).toEqual([]);
      }
    }
    // What was answered, or taken back, stays what it was.
    expect(title({ status: 'declined' }, { state: 'archived' })).toBe(
      title({ status: 'declined' }),
    );
    expect(title({ status: 'withdrawn' }, { state: 'thanks' })).toBe(
      title({ status: 'withdrawn' }),
    );
  });

  test('a parent whose yes is missing stands on the page until it is given, and no more once nothing waits for it', () => {
    for (const standing of ['parent', 'waitlisted', 'coming'] as const) {
      for (const guardian of ['asked', 'details', 'expired', 'declined'] as const) {
        expect(showsParent(standing, guardian), `${standing} ${guardian}`).toBe(true);
      }
      expect(showsParent(standing, 'given'), standing).toBe(false);
      expect(showsParent(standing, undefined), standing).toBe(false);
    }
    for (const standing of ['draft', 'over', 'unanswered', 'declined', 'withdrawn'] as const) {
      expect(showsParent(standing, 'asked'), standing).toBe(false);
    }
    expect(
      new Set([parentText('asked'), parentText('no-email'), parentText('declined')]).size,
    ).toBe(3);
  });

  test('every state has a title of its own, in every language', () => {
    for (const locale of LOCALES) {
      const titles = [
        ...(
          ['submitted', 'in_review', 'waitlisted', 'declined', 'withdrawn', 'draft'] as const
        ).map((status) => title({ status }, {}, locale)),
        title(waiting(), {}, locale),
        title(waiting({ mail: 'undelivered' }), {}, locale),
        title({ status: 'accepted' }, { state: 'preparation' }, locale),
        title({ status: 'accepted' }, { state: 'thanks' }, locale),
        title({ status: 'submitted' }, { state: 'thanks' }, locale),
      ];
      expect(
        titles.filter((each) => each.trim() === ''),
        locale,
      ).toEqual([]);
      expect(new Set(titles).size, locale).toBe(titles.length);
    }
  });
});

describe('by when something happens', () => {
  test('the day of the answer is said when the season has one ahead, and no other day in its place', () => {
    expect(lead()).toBe('We answer by Tuesday 1 June, by email.');
    for (const season of [{ answersOn: null }, { answersOn: '2027-05-19' }]) {
      const said = lead({}, season) ?? '';
      expect(said).not.toBe('');
      expect(said).not.toMatch(/\d/);
    }
  });

  test('the answer of a parent is asked for until their link ends', () => {
    expect(lead(waiting())).toBe('We need their yes by Sunday 30 May.');
    expect(lead(waiting({ expiresAt: '2027-05-19T09:00:00.000Z' }))).toBeUndefined();
  });

  test('somebody who comes, or came, reads no sentence: the title and the days say it', () => {
    expect(lead({ status: 'accepted' })).toBeUndefined();
    expect(lead({ status: 'accepted' }, { state: 'thanks' })).toBeUndefined();
  });
});

describe('the dated line', () => {
  const drawn = (list: ReturnType<typeof steps>) =>
    list.map(({ name, state, when }) => [name, state, when ?? '']);

  test('of somebody who waits runs from sending to the mission, with the sun at what is going on', () => {
    expect(drawn(steps())).toEqual([
      ['Sent', 'now', '16 May'],
      ['Being read', 'next', ''],
      ['Answer', 'next', 'By 1 June'],
      ['Mission', 'next', '2 August'],
    ]);
    expect(drawn(steps({ status: 'in_review' })).map(([, state]) => state)).toEqual([
      'done',
      'now',
      'next',
      'next',
    ]);
  });

  test('has the yes of a parent as a step of its own while it is waited for', () => {
    const list = drawn(steps(waiting()));
    expect(list).toHaveLength(4);
    expect(list[1]).toEqual(['Their yes', 'next', 'By 30 May']);
  });

  test('names a day for the answer only when it does not come before the yes it waits for', () => {
    const answer = (own: Partial<OwnView>, season: Partial<ApplySeason> = {}) =>
      drawn(steps(own, season)).find(([name]) => name === 'Answer');
    expect(answer(waiting())).toEqual(['Answer', 'next', 'By 1 June']);
    expect(answer(waiting(), { answersOn: '2027-05-30' })).toEqual(['Answer', 'next', 'By 30 May']);
    expect(answer(waiting(), { answersOn: '2027-05-29' })).toEqual(['Answer', 'next', '']);
    // Without a link that can still be used no day is known for the yes, and none for what comes after it.
    expect(answer(waiting({ expiresAt: '2027-05-19T09:00:00.000Z' }))).toEqual([
      'Answer',
      'next',
      '',
    ]);
  });

  test('leaves out a mission that has begun, for whoever is not in it', () => {
    const begun = { state: 'in_mission', startsOn: '2027-05-18' } as const;
    for (const own of [{}, { status: 'in_review' }, { status: 'waitlisted' }, waiting()] as const) {
      expect(steps(own).map(({ name }) => name)).toContain('Mission');
      expect(steps(own, begun).map(({ name }) => name)).not.toContain('Mission');
    }
    expect(steps({ status: 'accepted' }, begun).at(-1)).toMatchObject({
      name: 'Mission',
      state: 'now',
    });
  });

  test('of somebody who comes has the training before the getting ready once it has gone by', () => {
    const names = (trainingDay: string | null) =>
      steps({ status: 'accepted' }, { state: 'preparation', trainingDay }).map(({ name }) => name);
    expect(names('2027-07-10')).toEqual(['Accepted', 'Getting ready', 'Training', 'Mission']);
    expect(names('2027-05-01')).toEqual(['Accepted', 'Training', 'Getting ready', 'Mission']);
    expect(names(null)).toEqual(['Accepted', 'Getting ready', 'Mission']);
  });

  test('is drawn for nobody whose application has ended', () => {
    for (const status of ['draft', 'declined', 'withdrawn'] as const) {
      expect(steps({ status }), status).toEqual([]);
    }
    expect(steps({ status: 'accepted' }, { state: 'archived' })).toEqual([]);
  });
});

describe('days', () => {
  test('are counted in the season’s own zone, and end on its first day', () => {
    const late = new Date('2027-08-01T23:30:00Z');
    expect(daysLeft({ startsOn: '2027-08-02', timeZone: 'UTC' }, late)).toBe(1);
    expect(daysLeft({ startsOn: '2027-08-02', timeZone: 'Europe/Bucharest' }, late)).toBeNull();
    expect(daysLeft({ startsOn: null, timeZone: 'UTC' }, late)).toBeNull();
  });

  test('since the parent was asked are told as a person tells them', () => {
    expect(agoText('2027-05-16T09:00:00Z', 'en', 'UTC', NOW)).toBe('4 days ago');
    expect(agoText('2027-05-19T23:00:00Z', 'en', 'UTC', NOW)).toBe('yesterday');
    expect(agoText('2027-05-16T09:00:00Z', 'ro', 'UTC', NOW)).toBe('acum 4 zile');
  });

  test('of the season stand beside its name', () => {
    expect(seasonLine(SEASON, 'en')).toMatch(/^Summer Camps 2027, 2\s*–\s*13\u00A0August$/);
    expect(seasonLine({ ...SEASON, startsOn: null }, 'en')).toBe('Summer Camps 2027');
  });

  test('of looking back is named until it has gone by', () => {
    expect(lookBackOn(SEASON, NOW)).toBe('2027-09-04');
    expect(lookBackOn(SEASON, new Date('2027-09-05T00:30:00Z'))).toBeNull();
    expect(lookBackOn({ ...SEASON, evaluationDay: null }, NOW)).toBeNull();
  });
});

describe('what was written, in four groups', () => {
  const PRIVATE = 'Invented private answer';
  const wrote = (own: OwnView, locale: Locale = 'en') =>
    groupsOf({
      own,
      steps: own.minor
        ? ['about', 'contact', 'church', 'help', 'health', 'guardian', 'consents', 'review']
        : ['about', 'contact', 'church', 'help', 'health', 'consents', 'review'],
      email: 'nadia@example.org',
      locale,
      timeZone: 'UTC',
      now: NOW,
    });

  test('themselves, their church, how they help and what they agreed to, each with its line', () => {
    const lines = wrote(anOwn({ submittedAt: SENT })).map(({ key, line }) => [key, line]);
    expect(lines).toEqual([
      ['you', 'Nadia Example, 20, Example City'],
      ['church', 'Example Church'],
      ['help', 'Crafts, games, music'],
      ['agreed', 'The rules, the use of your data, pictures of you'],
    ]);
  });

  test('of what was given sealed only the day stands there', () => {
    const own = anOwn({
      ...waiting(),
      medical: { allergies: PRIVATE } as unknown as OwnView['medical'],
      sensitive: { burden: PRIVATE } as unknown as OwnView['sensitive'],
    });
    const rows = wrote(own).flatMap((group) => group.rows);
    expect(JSON.stringify(wrote(own))).not.toContain(PRIVATE);
    const health = rows.find(({ label }) => label === translator('en')('applicationPage.health'));
    expect(health?.text).toMatch(/\d{4}/);
  });

  test('the yes of a parent stands with what was agreed to, once it was given', () => {
    const agreed = (consentGiven: boolean) => {
      const own = anOwn(waiting());
      const [group] = wrote({ ...own, guardian: { ...own.guardian, consentGiven } }).filter(
        ({ key }) => key === 'agreed',
      );
      return group?.rows.map(({ text }) => text) ?? [];
    };
    const given = translator('en')('applicationPage.guardian.given');
    expect(agreed(true)).toContain(given);
    expect(agreed(false)).not.toContain(given);
  });

  test('an answer that was left out has no line', () => {
    const rows = wrote(anOwn({ submittedAt: SENT })).flatMap((group) => group.rows);
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.filter(({ text }) => text === undefined || text === '')).toEqual([]);
  });

  test('of the season’s sensitive questions it is said that they were answered, and only of those that were', () => {
    const question = (key: string, privacy: string) =>
      ({ key, class: privacy, label: { en: key } }) as unknown as Definition['questions'][number];
    const definition = {
      version: 1,
      questions: [question('song', 'C1'), question('burden', 'C3'), question('illness', 'C3')],
    } as unknown as Definition;
    const { open, sealed } = questionsOf(definition, { sealed: ['burden'] });
    expect(open.questions.map(({ key }) => key)).toEqual(['song']);
    expect(sealed.map(({ key }) => key)).toEqual(['burden']);
  });
});
