/**
 * The words of an opening (docs/slices/P1-24.md, section 4): the line at the title of Teams, which says whether the teams
 * are a secret, until when and who knows, and how many have opened theirs once they are not. Every day and hour is the
 * season's own.
 */
import { dayIn } from '@platform/core/season/time';
import { type Locale, plural, type Translate } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';
import type { TeamOpening } from '@platform/season/teams/opening';

import { instantDay, startHour } from '../portal/words.ts';
import { isOut } from './load.ts';
import { isPlanned, leadersKnow } from './opening-plan.ts';

const numberText = (locale: Locale, value: number): string =>
  new Intl.NumberFormat(locale).format(value);

/** The season's clock: the zone it is read in and what it says now. */
export interface SeasonClock {
  now: Date;
  timeZone: string;
}

/** "10 July at 16:00", and "10 July 2028 at 16:00" of another year: one that was mistyped is seen by its line. */
export function atText(
  t: Translate,
  locale: Locale,
  at: Date,
  { now, timeZone }: SeasonClock,
): string {
  const year = (moment: Date): string | undefined => dayIn(moment, timeZone)?.slice(0, 4);
  const iso = at.toISOString();
  return t('teams.at', {
    day:
      year(at) === year(now)
        ? instantDay(iso, timeZone, locale)
        : new Intl.DateTimeFormat(siteDateLocale(locale), {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
            timeZone,
          }).format(at),
    time: startHour(iso, timeZone, locale),
  });
}

/** The days a day of the week names one of alone. */
const WEEK = 6;

/** "since Saturday at 16:00", of an hour of this week; with its day before that. */
export function sinceText(
  t: Translate,
  locale: Locale,
  { at, now, timeZone }: SeasonClock & { at: Date },
): string {
  const time = startHour(at.toISOString(), timeZone, locale);
  const day = dayIn(at, timeZone);
  const today = dayIn(now, timeZone);
  if (day !== null && day === today) return t('teams.since.today', { time });
  const ago =
    day === null || today === null ? Infinity : (Date.parse(today) - Date.parse(day)) / 86_400_000;
  if (ago <= WEEK) {
    const weekday = new Intl.DateTimeFormat(siteDateLocale(locale), {
      weekday: 'long',
      timeZone,
    }).format(at);
    return t('teams.since.weekday', { day: weekday, time });
  }
  return t('teams.since.day', { day: instantDay(at.toISOString(), timeZone, locale), time });
}

/** What stands at the title: the sky behind it, and its line. */
export interface OpeningLine {
  sky: 'night' | 'morning';
  text: string;
  /** They are a secret: the line has a lock. */
  secret: boolean;
}

/** Who knows a team while the others do not. */
function whoKnows(t: Translate, locale: Locale, opening: TeamOpening, timeZone: string): string[] {
  if (leadersKnow(opening)) return [t('teams.secret.leaders')];
  if (opening.leadersAt !== null) {
    const clock = { now: opening.now, timeZone };
    return [t('teams.secret.leadersFrom', { at: atText(t, locale, opening.leadersAt, clock) })];
  }
  return opening.told === 0 && opening.opened === 0 ? [t('teams.secret.nobody')] : [];
}

/** How many have opened theirs, and since when they can: from the hour, or from the end of an evening. */
function openedText(t: Translate, locale: Locale, opening: TeamOpening, timeZone: string): string {
  const { opened, people, now } = opening;
  if (people > 0 && opened === people) return t('teams.opened.all');
  const counts = { count: numberText(locale, opened), of: numberText(locale, people) };
  const at = opening.opensAt ?? opening.endedAt;
  return at === null
    ? t(plural(locale, 'teams.after.card', opened), counts)
    : t(plural(locale, 'teams.opened', opened), {
        ...counts,
        since: sinceText(t, locale, { at, now, timeZone }),
      });
}

/** The line of a season that is not archived. */
export function openingLine(
  t: Translate,
  locale: Locale,
  opening: TeamOpening,
  timeZone: string,
): OpeningLine {
  if (opening.participants === 'placed') {
    return { sky: 'morning', text: t('teams.secret.none'), secret: false };
  }
  if (isOut(opening)) {
    return { sky: 'morning', text: openedText(t, locale, opening, timeZone), secret: false };
  }
  const first =
    opening.opensAt === null || !isPlanned(opening)
      ? t('teams.secret.still')
      : opening.way === 'now'
        ? t('teams.secret.soon')
        : t('teams.secret.until', {
            at: atText(t, locale, opening.opensAt, { now: opening.now, timeZone }),
          });
  return {
    sky: 'night',
    text: [first, ...whoKnows(t, locale, opening, timeZone)].join(' '),
    secret: true,
  };
}
