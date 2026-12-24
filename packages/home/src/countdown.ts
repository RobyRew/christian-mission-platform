/**
 * The countdown's figures and lines (docs/slices/P1-06.md, decision 8; SEA-09), shared by the server, which
 * draws them, and the client script, which ticks them. The remaining time counts to one instant, so it is
 * the same in every zone; only the start line names a zone.
 */
import { siteDateLocale } from '@platform/content/dates';
import { remaining } from '@platform/core/season/time';
import { plural, translate, type Locale } from '@platform/i18n';

export interface CountdownView {
  days: string;
  /** Padded to two digits, as are `minutes` and `seconds`. */
  hours: string;
  minutes: string;
  seconds: string;
  /** The width of the day box in digits: the day count's own, since the count only ever loses one. */
  dayDigits: number;
  /** For screen readers: `home.countdown.sentence.<plural>` with the day count. */
  sentence: string;
}

/** The days are the only figure while more than these remain; from here down the hours, minutes and seconds join. */
export const DAYS_ALONE = 7;

function padded(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * The time from `now` to `startsAt` as the countdown draws it, or null at or past the instant (then the
 * in-mission line takes the figures' place).
 */
export function countdownView(startsAt: Date, now: Date, locale: Locale): CountdownView | null {
  const left = remaining(startsAt, now);
  if (left === null) return null;
  const days = String(left.days);
  return {
    days,
    hours: padded(left.hours),
    minutes: padded(left.minutes),
    seconds: padded(left.seconds),
    dayDigits: days.length,
    sentence: translate(locale, plural(locale, 'home.countdown.sentence', left.days), {
      count: days,
    }),
  };
}

/** The date and the time of `startsAt` in `locale`, in `timeZone`, or in the runtime's zone without one. */
function dateAndTime(
  startsAt: Date,
  locale: Locale,
  timeZone: string | undefined,
): { date: string; time: string } {
  const zone = timeZone === undefined ? {} : { timeZone };
  // The day before the month and a 24-hour clock in every language of the site (`siteDateLocale`).
  const written = siteDateLocale(locale);
  return {
    // The season's zone when `timeZone` is given, which the server's start line names; else the runtime's.
    // time zone: in the browser the visitor's own, as `home.countdown.startsLocal` says ("your local time").
    date: new Intl.DateTimeFormat(written, { dateStyle: 'long', ...zone }).format(startsAt),
    // time zone: the date's, the visitor's own in the browser.
    time: new Intl.DateTimeFormat(written, {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      ...zone,
    }).format(startsAt),
  };
}

/** The offset of `timeZone` at `at` as `Intl` names it in `locale` (`GMT+3`). */
function zoneName(at: Date, timeZone: string, locale: Locale): string {
  const parts = new Intl.DateTimeFormat(locale, {
    timeZone,
    timeZoneName: 'shortOffset',
  }).formatToParts(at);
  return parts.find((part) => part.type === 'timeZoneName')?.value ?? timeZone;
}

/**
 * The hour of `startsAt` in `timeZone`, in `locale`, and that zone's offset at the instant (`GMT+3`): what
 * the start line below and the list of key dates of the public site (docs/slices/P1-S2.md, decision 7)
 * both write.
 */
export function startTime(
  startsAt: Date,
  timeZone: string,
  locale: Locale,
): { time: string; zone: string } {
  return {
    time: dateAndTime(startsAt, locale, timeZone).time,
    zone: zoneName(startsAt, timeZone, locale),
  };
}

/**
 * The start line the server draws: the start in the season's zone, with that zone named
 * (`home.countdown.startsZone`). The start instant already holds the hour, 10:00 when the season names none
 * (A-16).
 */
export function startLine(startsAt: Date, timeZone: string, locale: Locale): string {
  return translate(locale, 'home.countdown.startsZone', {
    date: dateAndTime(startsAt, locale, timeZone).date,
    ...startTime(startsAt, timeZone, locale),
  });
}

/**
 * The start line the client script writes: `template` (`home.countdown.startsLocal`, which the server puts
 * in a data attribute) with the date and the time of `startsAt` in the visitor's zone, or in `timeZone`
 * when one is given. A hole other than `{date}` and `{time}` is left as written.
 */
export function localStartLine(
  startsAt: Date,
  template: string,
  locale: Locale,
  timeZone?: string,
): string {
  const values: Readonly<Record<string, string>> = dateAndTime(startsAt, locale, timeZone);
  return template.replace(/\{(\w+)\}/g, (hole, name: string) => values[name] ?? hole);
}
