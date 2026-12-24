/**
 * The days these pages write (docs/slices/P1-12.md, part 3): a moment as the day it falls on in the season's
 * own zone, and the season's dates in the order they come, for the status page and for the calendar file.
 */
import { formatDate } from '@platform/forms/format';
import type { Locale, MessageKey } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';

import type { ApplySeason } from '../apply/season.ts';

/** The day an ISO 8601 moment falls on in `timeZone`, in the locale's long form; empty for no moment. */
export function dayOfMoment(moment: string, locale: Locale, timeZone: string): string {
  const at = new Date(moment);
  if (Number.isNaN(at.getTime())) return '';
  return new Intl.DateTimeFormat(siteDateLocale(locale), { dateStyle: 'long', timeZone }).format(
    at,
  );
}

/** One date of a season, from its first day to its last, both `YYYY-MM-DD`. */
export interface SeasonDate {
  /** Its name in the calendar file's ids, which does not change. */
  key: 'registration-close' | 'training' | 'mission' | 'evaluation';
  label: MessageKey;
  from: string;
  to: string;
}

/**
 * The dates of a season that are set, in the order they come (ruling 49): the last day of its registration,
 * the training day, the mission, the evaluation day. A mission without a last day is its first day.
 */
export function seasonDates(season: ApplySeason): SeasonDate[] {
  const dates: SeasonDate[] = [];
  const add = (
    key: SeasonDate['key'],
    label: MessageKey,
    from: string | null,
    to: string | null = from,
  ): void => {
    if (from !== null) dates.push({ key, label, from, to: to ?? from });
  };
  add('registration-close', 'applicationPage.dates.close', season.registrationClosesOn);
  add('training', 'applicationPage.dates.training', season.trainingDay);
  add('mission', 'applicationPage.dates.mission', season.startsOn, season.endsOn);
  add('evaluation', 'applicationPage.dates.evaluation', season.evaluationDay);
  return dates.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}

/** The days of a date in words: one day, or the first and the last in the locale's way of writing a range. */
export function daysText(date: Pick<SeasonDate, 'from' | 'to'>, locale: Locale): string {
  if (date.from === date.to) return formatDate(date.from, locale);
  // A day is read and written in UTC, so that no zone moves it to the day before or after.
  const day = new Intl.DateTimeFormat(siteDateLocale(locale), {
    dateStyle: 'long',
    timeZone: 'UTC',
  });
  return day.formatRange(
    new Date(`${date.from}T00:00:00.000Z`),
    new Date(`${date.to}T00:00:00.000Z`),
  );
}
