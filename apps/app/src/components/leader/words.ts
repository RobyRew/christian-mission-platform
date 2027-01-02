/**
 * The words of a leader's evening (docs/slices/P1-22.md, 3.11 and 3.13): which day the note is of, by the clock of the
 * season, and how it went.
 */
import { siteDateLocale } from '@platform/content/dates';
import { dayIn } from '@platform/core/season/time';
import type { Locale, MessageKey, Translate } from '@platform/i18n';
import {
  DAY_MOODS,
  DAY_WORDS_MOST,
  type DayMood,
  type DayNote,
  type DayRefusal,
} from '@platform/season/teams/day';

import { startHour } from '../portal/words.ts';

const MOODS: Readonly<Record<DayMood, MessageKey>> = {
  good: 'teamDay.mood.good',
  mixed: 'teamDay.mood.mixed',
  hard: 'teamDay.mood.hard',
};

export function moodText(t: Translate, mood: DayMood): string {
  return t(MOODS[mood]);
}

/** The three answers, none of them chosen but the one that was given. */
export function moodChoices(t: Translate, given: string | undefined) {
  return DAY_MOODS.map((mood) => ({
    value: mood,
    label: moodText(t, mood),
    checked: mood === given,
  }));
}

/** "How was today?", and after midnight, when the day that may be written of is the one before, "How was yesterday?". */
export function askText(t: Translate, day: string, now: Date, timeZone: string): string {
  return t(dayIn(now, timeZone) === day ? 'teamDay.title' : 'teamDay.yesterday');
}

/** "Monday 3 August", as the heading of a day. */
export function dayText(day: string, locale: Locale): string {
  const text = new Intl.DateTimeFormat(siteDateLocale(locale), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
  return `${text.slice(0, 1).toLocaleUpperCase(locale)}${text.slice(1)}`;
}

/** "Sent at 20:14.", by the clock of the season. */
export function sentText(t: Translate, note: DayNote, locale: Locale, timeZone: string): string {
  return t('teamDay.sent', { time: startHour(note.at.toISOString(), timeZone, locale) });
}

export function faultText(t: Translate, refusal: DayRefusal): string {
  return t(`teamDay.fault.${refusal}`, { count: String(DAY_WORDS_MOST) });
}
