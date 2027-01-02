/**
 * One row of the calendar as a calendar file (src/calendar-file.ts), read back line by line: the id an event
 * has in the feed too, a whole day and an instant, the escaped characters and the folded lines.
 */
import { describe, expect, test } from 'vitest';

import type { AgendaItem } from '../src/calendar.ts';
import { calendarFile } from '../src/calendar-file.ts';

const ITEM: AgendaItem = {
  id: 'event-5eed0007-0000-4000-8000-000000000001',
  kind: 'event',
  title: 'Songs, stories; and soup',
  days: ['2027-07-10'],
  day: '2027-07-10',
  block: { number: '10', weekday: 'Sat', month: 'Jul' },
  span: null,
  time: '18:00 – 20:00',
  zone: 'GMT+3',
  zoneName: 'Eastern European Time',
  allDay: false,
  instant: '2027-07-10T15:00:00.000Z',
  place: ['Example Hall', 'Exampletown'],
  map: null,
  season: null,
  seasonNamed: false,
  note: 'Meeting',
  description: `First line\nSecond line ${'înțelegere '.repeat(20)}`,
  cancelled: false,
  past: false,
};
const OPTIONS = {
  host: 'app.example.org',
  now: new Date('2027-01-01T00:00:00Z'),
  end: new Date('2027-07-10T17:00:00Z'),
};

/** The lines of a file, unfolded. */
function linesOf(file: string): string[] {
  return file.replace(/\r\n /g, '').split('\r\n');
}

describe('calendarFile', () => {
  test('holds an event between its instants, with the id of the feed and its texts escaped', () => {
    const lines = linesOf(calendarFile(ITEM, OPTIONS));
    expect(lines).toContain('UID:event-5eed0007-0000-4000-8000-000000000001@app.example.org');
    expect(lines).toContain('DTSTART:20270710T150000Z');
    expect(lines).toContain('DTEND:20270710T170000Z');
    expect(lines).toContain('SUMMARY:Songs\\, stories\\; and soup');
    expect(lines).toContain('LOCATION:Example Hall\\, Exampletown');
    expect(lines.find((line) => line.startsWith('DESCRIPTION:'))).toContain(
      'First line\\nSecond line înțelegere înțelegere',
    );
    expect(lines).toContain('STATUS:CONFIRMED');
  });

  test('no line is longer than 75 bytes, and a letter of two bytes is never cut', () => {
    const encoder = new TextEncoder();
    const file = calendarFile(ITEM, OPTIONS);
    for (const line of file.split('\r\n')) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
    expect(file).not.toContain('�');
  });

  test('a date without an instant is a whole day, which ends on the day after it', () => {
    const day = { ...ITEM, instant: null, time: null, days: ['2027-07-31'], day: '2027-07-31' };
    const lines = linesOf(calendarFile(day, { ...OPTIONS, end: null }));
    expect(lines).toContain('DTSTART;VALUE=DATE:20270731');
    expect(lines).toContain('DTEND;VALUE=DATE:20270801');
  });

  test('a key date names its season in its title', () => {
    const date = { ...ITEM, title: 'Registration closes', season: 'Example Camps 2027' };
    expect(linesOf(calendarFile(date, OPTIONS))).toContain(
      'SUMMARY:Registration closes\\, Example Camps 2027',
    );
  });

  test('a cancelled event says so', () => {
    expect(linesOf(calendarFile({ ...ITEM, cancelled: true }, OPTIONS))).toContain(
      'STATUS:CANCELLED',
    );
  });
});
