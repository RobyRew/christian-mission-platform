/**
 * Where an application stands, in words (docs/slices/P1-23.md, section 7; docs/slices/P1-22.md, 3.10): the title of its
 * page is the state itself, the sentence under it says by when something happens, and the dated line says what has been
 * and what comes. Pure: the page reads the application and the season, and `StatusView.astro` draws what is said here.
 *
 * "We have what you wrote" is the title until an answer is told. That somebody of the office opened the application is no
 * state of this page: beside a friend's page it would say in which order the office works (docs/slices/P1-24.md, 2.3,
 * rule 10). A parent or guardian who has to agree comes before it: without their yes nothing else happens.
 *
 * An application nobody answered before its season was over promises nothing any more: its page says that the mission is
 * over, without a day, a step or a way to change what was written.
 */
import { type OwnView, seasonText as nameOf } from '@platform/apply/application';
import { type Locale, type MessageKey, plural, type Translate } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';
import type { Step } from '@platform/ui/dated-line';

import { type ApplySeason, daysAhead } from '../apply/season.ts';
import { shortDay } from '../portal/words.ts';
import { daysOf } from '../trip-steps/words.ts';

import { dayIn } from './look.ts';
import { guardianState, type GuardianState } from './words.ts';

/** Where an application stands, as its page tells it. */
export type Standing =
  | 'draft'
  | 'sent'
  /** A parent or guardian has not agreed yet, was not reached, or said no. */
  | 'parent'
  | 'coming'
  /** The season the person was accepted to is over. */
  | 'over'
  /** The season is over, and the application was never answered. */
  | 'unanswered'
  | 'waitlisted'
  | 'declined'
  | 'withdrawn';

/** The seasons that ask for nothing more. */
const OVER: ReadonlySet<ApplySeason['state']> = new Set(['thanks', 'archived']);

export function isOver(season: Pick<ApplySeason, 'state'>): boolean {
  return OVER.has(season.state);
}

export function standingOf(
  own: Pick<OwnView, 'status'>,
  guardian: GuardianState | undefined,
  season: Pick<ApplySeason, 'state'>,
): Standing {
  switch (own.status) {
    case 'submitted':
    case 'in_review':
      if (isOver(season)) return 'unanswered';
      if (guardian !== undefined && guardian !== 'given') return 'parent';
      return 'sent';
    case 'accepted':
      return isOver(season) ? 'over' : 'coming';
    case 'waitlisted':
      return isOver(season) ? 'unanswered' : 'waitlisted';
    default:
      return own.status;
  }
}

/** The states of a parent's part in which an email of ours has not reached them. */
const UNREACHED: ReadonlySet<GuardianState> = new Set([
  'details',
  'no-email',
  'undelivered',
  'unsent',
]);

/** Where the part of a parent who has not agreed stands, in one sentence: they said no, were not reached, or wait. */
export function parentText(guardian: GuardianState | undefined): MessageKey {
  if (guardian === 'declined') return 'applicationPage.state.refused';
  return guardian !== undefined && UNREACHED.has(guardian)
    ? 'applicationPage.state.unreached'
    : 'applicationPage.state.parent';
}

/**
 * Whether the page has the card of a parent: for as long as their yes is missing and may still be given. Somebody on the
 * waiting list needs it before they can be accepted, and somebody accepted reads it when it was taken back.
 */
export function showsParent(standing: Standing, guardian: GuardianState | undefined): boolean {
  if (guardian === undefined || guardian === 'given') return false;
  return standing === 'parent' || standing === 'waitlisted' || standing === 'coming';
}

/** How many days are left until the first day of the season, or null once it has come or when it has none. */
export function daysLeft(
  season: Pick<ApplySeason, 'startsOn' | 'timeZone'>,
  now: Date,
): number | null {
  if (season.startsOn === null) return null;
  const from = Date.parse(`${dayIn(season.timeZone, now)}T00:00:00Z`);
  const left = Math.round((Date.parse(`${season.startsOn}T00:00:00Z`) - from) / 86_400_000);
  return left > 0 ? left : null;
}

/** What a page of an application is told from. */
export interface Told {
  own: Pick<OwnView, 'status' | 'submittedAt'> & {
    /** It was withdrawn by the office: the page does not say that the person did it. */
    closedByUs?: boolean | undefined;
  } & { core: { givenName?: string | undefined } };
  guardian: GuardianState | undefined;
  /**
   * By when a parent has to answer, `YYYY-MM-DD`: the last day of the link they were sent, or the day of our answer when
   * that comes first; null when no link is open.
   */
  answerBy: string | null;
  season: ApplySeason;
  now: Date;
}

/** The day a parent's link can be used until; none for a link that has ended or that was answered. */
function answerByOf(
  own: OwnView,
  guardian: GuardianState | undefined,
  timeZone: string,
): string | null {
  const { request } = own.guardian;
  return request === null || (guardian !== 'asked' && guardian !== 'waiting')
    ? null
    : dayIn(timeZone, new Date(request.expiresAt));
}

/** What the page of `own` in `season` is told from. */
export function toldOf(own: OwnView, season: ApplySeason, now: Date = new Date()): Told {
  const ended = own.status === 'withdrawn' || own.status === 'declined' || own.status === 'draft';
  const guardian = ended ? undefined : guardianState(own, now.getTime());
  const link = answerByOf(own, guardian, season.timeZone);
  const { answersOn } = daysAhead(season, now);
  const answerBy = link !== null && answersOn !== null && answersOn < link ? answersOn : link;
  return { own, guardian, answerBy, season, now };
}

/** The title of the page: the state, as the person would say it to somebody who asks. */
export function titleText(t: Translate, locale: Locale, told: Told): string {
  const { own, guardian, season, now } = told;
  switch (standingOf(own, guardian, season)) {
    case 'draft':
      return t('portal.next.send');
    case 'sent':
      return t('applicationPage.state.sent');
    case 'parent':
      return t(parentText(guardian));
    case 'coming': {
      const days = daysLeft(season, now);
      return days === null
        ? t('portal.next.accepted')
        : t(plural(locale, 'home.countdown.sentence', days), { count: String(days) });
    }
    case 'over':
      return thanksText(t, own.core.givenName);
    case 'unanswered':
      return t('applicationPage.state.ended');
    case 'waitlisted':
      return t('portal.next.waitlisted');
    case 'declined':
      return t('portal.next.declined');
    case 'withdrawn':
      return t(
        own.closedByUs === true
          ? 'applicationPage.state.closed'
          : 'applicationPage.state.withdrawn',
      );
  }
}

/** A sentence in which a day is set apart: what stands before it, the day, and what stands after it. */
export type Sentence = readonly [before: string, day: string, after: string];

/** Stands for the day while the sentence is written, so that the day can be drawn on its own. */
const DAY = '\u0000';

function around(t: Translate, key: MessageKey, day: string): Sentence {
  const [before = '', after = ''] = t(key, { day: DAY }).split(DAY);
  return [before, day, after];
}

const plain = (text: string): Sentence => [text, '', ''];

/** A day with its weekday and without its year: "Thursday 24 June". */
export function weekdayText(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** The one sentence under the title, or nothing where the title and the line say it all. */
export function leadText(t: Translate, locale: Locale, told: Told): Sentence | undefined {
  const { own, guardian, answerBy, season, now } = told;
  switch (standingOf(own, guardian, season)) {
    case 'draft':
      return plain(t('applicationPage.next.draft'));
    case 'sent': {
      const { answersOn } = daysAhead(season, now);
      return answersOn === null
        ? plain(t('portal.today.answer'))
        : around(t, 'applicationPage.answerBy', weekdayText(answersOn, locale));
    }
    case 'parent':
      return answerBy === null
        ? undefined
        : around(t, 'applicationPage.yesBy', weekdayText(answerBy, locale));
    case 'coming':
    case 'over':
    case 'unanswered':
      return undefined;
    case 'waitlisted':
      return plain(t('applicationPage.freePlace'));
    case 'declined':
      return plain(t('applicationPage.next.declined'));
    case 'withdrawn':
      return plain(
        t(own.closedByUs === true ? 'applicationPage.askUs' : 'applicationPage.changedMind'),
      );
  }
}

/**
 * The season and its days, under the title of somebody who comes: "Summer Camps 2027, 2 to 13 August". A line never ends
 * between a day and its month.
 */
export function seasonLine(
  season: Pick<ApplySeason, 'name' | 'startsOn' | 'endsOn'>,
  locale: Locale,
): string {
  const name = nameOf(season.name, locale);
  if (season.startsOn === null) return name;
  const days = daysOf(season.startsOn, season.endsOn ?? undefined, locale);
  return `${name}, ${days.replace(/(\d) (?=\p{L})/gu, '$1\u00A0')}`;
}

/** The sun stands halfway to the next step: how long somebody else takes is not known. */
const TODAY = 0.5;

/**
 * The steps of the dated line, four at most, so that they lie side by side on a phone. It ends where the course of the
 * application does; one that was not sent, was declined or was withdrawn has none. That the office reads what was sent is
 * no step: as nobody is told when it begins, it stood ahead of whoever was being read for as long as they waited.
 */
export function stepsText(t: Translate, locale: Locale, told: Told): Step[] {
  const { own, guardian, answerBy, season, now } = told;
  const standing = standingOf(own, guardian, season);
  const by = (day: string | null): Pick<Step, 'when'> =>
    day === null ? {} : { when: t('portal.today.by', { date: shortDay(day, locale) }) };
  const on = (day: string | null | undefined): Pick<Step, 'when'> =>
    day === null || day === undefined ? {} : { when: shortDay(day, locale) };
  const sentOn =
    own.submittedAt === null ? null : dayIn(season.timeZone, new Date(own.submittedAt));
  const sent = { name: t('portal.trip.sent'), ...on(sentOn) };
  const { answersOn } = daysAhead(season, now);
  const answer = (day: string | null): Step => ({
    name: t('portal.trip.answer'),
    state: 'next',
    ...by(day),
  });
  const mission = (state: Step['state']): Step => ({
    name: t('applicationPage.dates.mission'),
    state,
    ...on(season.startsOn),
  });
  // A mission that has begun without them is no step of theirs any more.
  const days = daysLeft(season, now) === null ? [] : [mission('next')];
  switch (standing) {
    case 'sent':
      return [{ ...sent, state: 'now', today: TODAY }, answer(answersOn), ...days];
    case 'parent':
      return [
        { ...sent, state: 'now', today: TODAY },
        { name: t('applicationPage.step.yes'), state: 'next', ...by(answerBy) },
        // The season's one day, as for everybody: another day here would tell a friend who is under 18, and one that
        // moves would tell when the parent answered (docs/slices/P1-24.md, 2.3, rule 10).
        answer(answersOn),
        ...days,
      ];
    case 'waitlisted':
      return [
        { ...sent, state: 'done' },
        { name: t('applicationPage.step.waits'), state: 'now', today: TODAY },
        ...days,
      ];
    case 'coming': {
      const { trainingDay } = season;
      const trained = trainingDay !== null && trainingDay < dayIn(season.timeZone, now);
      const training: Step[] =
        trainingDay === null
          ? []
          : [
              {
                name: t('applicationPage.step.training'),
                state: trained ? 'done' : 'next',
                ...on(trainingDay),
              },
            ];
      const there = season.state === 'in_mission';
      const ready: Step = {
        name: t('portal.trip.ready'),
        ...(there ? { state: 'done' as const } : { state: 'now' as const, today: TODAY }),
      };
      const missions = season.startsOn === null ? [] : [mission(there ? 'now' : 'next')];
      return [
        { name: t('apply.status.accepted'), state: 'done' },
        ...(trained ? [...training, ready] : [ready, ...training]),
        ...missions,
      ];
    }
    case 'draft':
    case 'over':
    case 'unanswered':
    case 'declined':
    case 'withdrawn':
      return [];
  }
}

/** How long ago a moment was, in whole days of the season's zone: "4 days ago", "yesterday", "today". */
export function agoText(moment: string, locale: Locale, timeZone: string, now: Date): string {
  const day = (at: Date): number => Date.parse(`${dayIn(timeZone, at)}T00:00:00Z`);
  const days = Math.round((day(new Date(moment)) - day(now)) / 86_400_000);
  return new Intl.RelativeTimeFormat(siteDateLocale(locale), { numeric: 'auto' }).format(
    Math.min(0, days),
    'day',
  );
}

/** The title of a season that is over: a thank-you by name, or without one when the name is not known. */
export function thanksText(t: Translate, given: string | undefined): string {
  return given === undefined || given === ''
    ? t('after.thanks')
    : t('applicationPage.state.over', { name: given });
}

/** The day everybody looks back together, until it has gone by in the season's own zone. */
export function lookBackOn(
  season: Pick<ApplySeason, 'evaluationDay' | 'timeZone'>,
  now: Date,
): string | null {
  const { evaluationDay, timeZone } = season;
  return evaluationDay !== null && evaluationDay >= dayIn(timeZone, now) ? evaluationDay : null;
}
