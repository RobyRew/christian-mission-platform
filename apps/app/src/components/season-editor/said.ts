/**
 * The days of the season's line in words (./DatesLine.astro), for the server and for the script that writes them again
 * after a change. `dates` is the locale of dates, `siteDateLocale` of the page's.
 */

/** The longest texts of a day and of a period that stand on one line of their fields (./line.ts). */
const DAY = 11;
const LINE = 19;

const at = (day: string): Date => new Date(`${day}T00:00:00Z`);

const inWords = (dates: string, month: 'long' | 'short'): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat(dates, { day: 'numeric', month, timeZone: 'UTC' });

/** "24 June". */
export function daySaid(dates: string, day: string): string {
  return inWords(dates, 'long').format(at(day));
}

/** What stands between two days of a period: the word where a language has one, else a dash. */
const between = (dates: string, digits: boolean): string =>
  dates.startsWith('en') ? ' to ' : digits ? '–' : ' – ';

/**
 * "2 to 13 August", "1 March to 31 May". What stands between the two is written here: the spaces around the dash are
 * not the same in every browser and on the server, and the words would move when the script draws the line again.
 */
const spanSaid = (dates: string, month: 'long' | 'short', from: string, to: string): string =>
  inWords(dates, month)
    .formatRange(at(from), at(to))
    .replace(/(\d?)\s*[–-]\s*/, (_, digit: string) => digit + between(dates, digit !== ''));

/**
 * The days of one date of the line in its field, first and last: one that is empty is left out, and two that cross are
 * both said. The months are whole while that leaves them one line in the field.
 */
export function daysSaid(dates: string, days: readonly string[]): string {
  const [from, to] = days.filter((day) => day !== '');
  if (from === undefined) return '';
  const single = to === undefined || to === from;
  const said = (month: 'long' | 'short'): string => {
    if (single) return inWords(dates, month).format(at(from));
    if (from < to) return spanSaid(dates, month, from, to);
    const [first, last] = [from, to].map((day) => inWords(dates, month).format(at(day)));
    return `${first ?? ''}${between(dates, false)}${last ?? ''}`;
  };
  const whole = said('long');
  return whole.length > (single ? DAY : LINE) ? said('short') : whole;
}

/** The name of the month a day is in, whole or short, as it stands alone. */
export function monthSaid(dates: string, day: string, short: boolean): string {
  return new Intl.DateTimeFormat(dates, {
    month: short ? 'short' : 'long',
    timeZone: 'UTC',
  }).format(at(day));
}
