/**
 * One row of the calendar as a calendar file (RFC 5545), for "Add to my calendar" on a date: a public event
 * or a key date, as the agenda gives it; or the days of a season in one file, for "Add the dates to my calendar"
 * on Get ready. The whole list is a file and a feed of `app` (`/events.ics`), which takes the released generator;
 * a few entries of a few lines need none of it here.
 *
 * An event has the id the feed gives it (`event-<id>@<host of app>`), so a calendar that is subscribed too
 * holds it once. A date without an hour is written as a whole day, one with an instant in UTC. A key date
 * names its season in its title, since in somebody's own calendar "Registration closes" says of what no more.
 */
import type { AgendaItem } from './calendar.ts';

const encoder = new TextEncoder();

/** A text as a property holds it: the characters with a meaning escaped, each line break as `\n`. */
function escaped(text: string): string {
  return text.replace(/[\\;,]/g, (character) => `\\${character}`).replace(/\r\n?|\n/g, '\\n');
}

/** A line cut after at most 75 bytes, each next piece after a space, no character cut in two (§3.1). */
function folded(line: string): string {
  const pieces: string[] = [];
  let piece = '';
  let size = 0;
  for (const character of line) {
    const bytes = encoder.encode(character).length;
    if (size + bytes > 75) {
      pieces.push(piece);
      piece = ' ';
      size = 1;
    }
    piece += character;
    size += bytes;
  }
  pieces.push(piece);
  return pieces.join('\r\n');
}

/** An instant as `20270710T150000Z`. */
function instantText(at: Date): string {
  return at.toISOString().replace(/[-:]|\.\d{3}/g, '');
}

/** A day `YYYY-MM-DD`, moved by `step` days, as `20270710`. */
function dayText(day: string, step = 0): string {
  const at = new Date(Date.parse(`${day}T00:00:00.000Z`) + step * 86_400_000);
  return at.toISOString().slice(0, 10).replaceAll('-', '');
}

interface EntryOptions {
  /** What makes the id of an entry, `<id>@<host>`. */
  host: string;
  /** The moment the entry is stamped at. */
  now: Date;
  /** The last instant of the entry, when it has one. */
  end: Date | null;
}

/** The lines of one entry. */
function entryOf(item: AgendaItem, options: EntryOptions): string[] {
  const last = item.days.at(-1) ?? item.day;
  const when =
    item.instant === null
      ? [`DTSTART;VALUE=DATE:${dayText(item.day)}`, `DTEND;VALUE=DATE:${dayText(last, 1)}`]
      : [
          `DTSTART:${instantText(new Date(item.instant))}`,
          ...(options.end === null ? [] : [`DTEND:${instantText(options.end)}`]),
        ];
  const title = item.season === null ? item.title : `${item.title} · ${item.season}`;
  return [
    'BEGIN:VEVENT',
    `UID:${item.id}@${options.host}`,
    `DTSTAMP:${instantText(options.now)}`,
    ...when,
    `SUMMARY:${escaped(title)}`,
    ...(item.place.length === 0 ? [] : [`LOCATION:${escaped(item.place.join(', '))}`]),
    ...(item.description === null || item.description === ''
      ? []
      : [`DESCRIPTION:${escaped(item.description)}`]),
    `STATUS:${item.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    'END:VEVENT',
  ];
}

/** The file that holds `entries`. */
function fileOf(entries: readonly string[][]): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Christian mission platform//Calendar//EN',
    'METHOD:PUBLISH',
    ...entries.flat(),
    'END:VCALENDAR',
    '',
  ]
    .map((line) => folded(line))
    .join('\r\n');
}

/** The file of `item`, stamped at `now`; `host` makes its id and `end` is its last instant, when it has one. */
export function calendarFile(item: AgendaItem, options: EntryOptions): string {
  return fileOf([entryOf(item, options)]);
}

/** One file with an entry for each of `items`, the days of a season: each under the id its own file gives it. */
export function daysFile(
  items: readonly AgendaItem[],
  options: Pick<EntryOptions, 'host' | 'now'>,
): string {
  return fileOf(items.map((item) => entryOf(item, { ...options, end: null })));
}
