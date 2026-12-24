/**
 * The end date of an assignment on the roles screen (docs/slices/P1-02.md, decision 14 and part 2, ruling
 * 19): a calendar day typed as `YYYY-MM-DD`, which stands for the first moment of the next day in the
 * season's time zone for a season's assignment, and in UTC for the organisation and a region. The screen
 * draws an end back as that day when it is such a moment, and as a moment otherwise.
 *
 * The zone's offset is read from `Intl.DateTimeFormat`, the same rules the database's `at time zone`
 * follows; nothing here reads the clock.
 */
import { siteDateLocale } from '@platform/content/dates';
import type { Locale } from '@platform/i18n';

/** The zone of an assignment of the organisation or of a region. */
export const UTC = 'UTC';

/** A calendar day: year, month (1 to 12) and day of the month. */
export interface Day {
  year: number;
  month: number;
  day: number;
}

const DAY = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;

/** The day a text names, or `undefined` for a text of another form or a day no calendar has. */
export function parseDay(text: string): Day | undefined {
  const match = DAY.exec(text);
  if (match === null) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1) return undefined;
  const at = new Date(Date.UTC(year, month - 1, day));
  // `Date.UTC` moves 2027-02-30 to 2027-03-02; such a day is none.
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== month - 1 || at.getUTCDate() !== day) {
    return undefined;
  }
  return { year, month, day };
}

/** A day as the date field writes it. */
export function dayValue(day: Day): string {
  const pad = (value: number, width: number): string => String(value).padStart(width, '0');
  return `${pad(day.year, 4)}-${pad(day.month, 2)}-${pad(day.day, 2)}`;
}

/** The wall clock of `timeZone` at a moment, to the second. */
function wallClock(
  moment: number,
  timeZone: string,
): Day & { hour: number; minute: number; second: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(moment));
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((entry) => entry.type === type)?.value ?? Number.NaN);
  return {
    year: part('year'),
    month: part('month'),
    day: part('day'),
    hour: part('hour'),
    minute: part('minute'),
    second: part('second'),
  };
}

/** How far the wall clock of `timeZone` is ahead of UTC at a moment, in milliseconds. */
function offsetAt(moment: number, timeZone: string): number {
  const wall = wallClock(moment, timeZone);
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  return asUtc - (moment - (((moment % 1000) + 1000) % 1000));
}

/** Whether the wall clock of `timeZone` at a moment reads a day before `day`. */
function before(moment: number, timeZone: string, day: Day): boolean {
  const wall = wallClock(moment, timeZone);
  return Date.UTC(wall.year, wall.month - 1, wall.day) < Date.UTC(day.year, day.month - 1, day.day);
}

/**
 * The first moment of `day` in `timeZone`. Where the zone's clock skips its midnight, the first moment is
 * the one the skip lands on.
 */
export function startOf(day: Day, timeZone: string): Date {
  const local = Date.UTC(day.year, day.month - 1, day.day);
  let moment = local - offsetAt(local, timeZone);
  moment = local - offsetAt(moment, timeZone);
  // A midnight the clock skipped: the moment found reads the day before, and the day begins where the skip
  // ends. The search goes by quarter hours, the smallest step a zone's offset takes, for a day at most.
  for (let step = 0; step < 96 && before(moment, timeZone, day); step += 1) moment += 15 * 60_000;
  // A midnight the clock passed twice: the earlier one is the first moment of the day.
  for (let step = 0; step < 16 && !before(moment - 15 * 60_000, timeZone, day); step += 1) {
    moment -= 15 * 60_000;
  }
  return new Date(moment);
}

/** The day after `day`. */
function nextDay(day: Day): Day {
  const at = new Date(Date.UTC(day.year, day.month - 1, day.day + 1));
  return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate() };
}

/** The moment an end date stands for (ruling 19): the first moment of the next day in `timeZone`. */
export function endMoment(day: Day, timeZone: string): Date {
  return startOf(nextDay(day), timeZone);
}

/**
 * The end date a moment stands for in `timeZone`, when it is the first moment of a day there, else
 * `undefined`: an end given otherwise than by this screen is drawn as a moment.
 */
export function lastDayOf(end: Date, timeZone: string): Day | undefined {
  const moment = end.getTime();
  if (Number.isNaN(moment)) return undefined;
  const wall = wallClock(moment, timeZone);
  const day: Day = { year: wall.year, month: wall.month, day: wall.day };
  if (startOf(day, timeZone).getTime() !== moment) return undefined;
  const previous = new Date(Date.UTC(day.year, day.month - 1, day.day - 1));
  return {
    year: previous.getUTCFullYear(),
    month: previous.getUTCMonth() + 1,
    day: previous.getUTCDate(),
  };
}

/**
 * The day the end form holds for an end (ruling 38 after the review of part 2): the day of the wall clock
 * of `timeZone` at the moment just before the end. For an end that is the first moment of a day there it
 * is the day `lastDayOf` gives; for any other end, such as one set before its season's zone changed, it is
 * the day the end falls in, so that saving the form sets the end to the start of the next day there.
 * `undefined` for a moment no clock reads.
 */
export function endDayOf(end: Date, timeZone: string): Day | undefined {
  const moment = end.getTime();
  if (Number.isNaN(moment)) return undefined;
  const wall = wallClock(moment - 1, timeZone);
  return { year: wall.year, month: wall.month, day: wall.day };
}

/** A day written in the page's language, without a zone: the day is the same everywhere. */
export function dayText(locale: Locale, day: Day): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    dateStyle: 'medium',
    timeZone: UTC,
  }).format(new Date(Date.UTC(day.year, day.month - 1, day.day)));
}

/** A moment written in the page's language, on the clock of `timeZone`. */
export function momentText(locale: Locale, at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  }).format(at);
}
