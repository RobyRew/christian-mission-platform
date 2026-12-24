/** The words of My trip (docs/slices/P1-22.md, 3.12): the names of its steps, their days, and the days left. */
import { siteDateLocale } from '@platform/content/dates';
import { type Locale, type MessageKey, plural, type Translate } from '@platform/i18n';
import type { Step } from '@platform/ui/dated-line';

import { shortDay } from '../portal/words.ts';

import type { TripStep, TripStepName } from './steps.ts';

const STEP_WORDS: Readonly<Record<TripStepName, MessageKey>> = {
  accepted: 'apply.status.accepted',
  sent: 'portal.trip.sent',
  read: 'portal.trip.read',
  answer: 'portal.trip.answer',
  ready: 'portal.trip.ready',
  training: 'mission.date.trainingDay',
  mission: 'portal.trip.mission',
  after: 'portal.trip.after',
};

/** A step's day, or its first and last, without the year, which the season's name says: "2–13 August". */
export function daysOf(day: string, until: string | undefined, locale: Locale): string {
  if (until === undefined) return shortDay(day, locale);
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).formatRange(new Date(`${day}T00:00:00Z`), new Date(`${until}T00:00:00Z`));
}

/** How many days are left until the season starts, as one line; nothing once it has. */
export function daysLeftText(
  t: Translate,
  locale: Locale,
  daysLeft: number | null,
): string | undefined {
  if (daysLeft === null || daysLeft === 0) return undefined;
  return t(plural(locale, 'portal.trip.left', daysLeft), { count: String(daysLeft) });
}

/** A step in words, for the dated line. */
export function stepText(t: Translate, locale: Locale, step: TripStep): Step {
  return {
    name: t(STEP_WORDS[step.step]),
    state: step.state,
    ...(step.day === undefined ? {} : { when: daysOf(step.day, step.until, locale) }),
    ...(step.today === undefined ? {} : { today: 0.5 }),
  };
}
