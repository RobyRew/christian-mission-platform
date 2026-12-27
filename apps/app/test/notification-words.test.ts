// "For me" of Messages (apps/app/src/components/notifications/words.ts): two announcements are told apart without opening
// them, a row whose subject is gone still says its kind, a team that is ready is named by nothing, and each row stands in
// the group of its day.
// Every name is invented.
import { describe, expect, test, vi } from 'vitest';

import { type Locale, translator } from '@platform/i18n';
import type { NotificationRow } from '@platform/email/notify/store';

import { placeOf } from '../src/components/notifications/load.ts';
import { type Subject, subjectsOf } from '../src/components/notifications/subjects.ts';
import { groupOf, rowWords } from '../src/components/notifications/words.ts';

const NOW = new Date('2027-02-10T12:00:00Z');
const t = translator('en');

function row(id: string, over: Partial<NotificationRow> = {}): NotificationRow {
  return {
    id,
    kind: 'announcement',
    seasonId: null,
    subjectId: `about-${id}`,
    detail: null,
    createdAt: new Date('2027-02-10T10:00:00Z'),
    readAt: null,
    ...over,
  };
}
const words = (one: NotificationRow, subject?: Subject) => rowWords(t, 'en', one, subject, NOW);

describe('rowWords', () => {
  test('two announcements are told apart by their titles', () => {
    const first = words(row('a'), { text: { en: 'The packing list' } });
    const second = words(row('b'), { text: { en: 'The training day' } });
    expect(first.label).toBe('The packing list');
    expect(second.label).toBe('The training day');
    expect(first).toEqual({
      label: 'The packing list',
      line: t('notifications.about.announcement'),
      time: '12:00',
    });
  });

  test('one whose subject is gone says its kind, once', () => {
    expect(words(row('a'))).toEqual({
      label: t('notifications.kind.announcement'),
      time: '12:00',
    });
  });

  // A team is a secret until the office opens it (docs/slices/P1-24.md, section 2): the notice names none, even when the
  // reading found a name.
  test('a team that is ready is named by nothing', () => {
    const said = words(row('a', { kind: 'team_ready' }), { text: 'Example Team' });
    expect(said).toEqual({ label: 'Your team is ready', time: '12:00' });
  });

  test('an event says its day and hour in its own zone', () => {
    const said = words(row('a', { kind: 'event_reminder' }), {
      text: { en: 'Evening' },
      startsAt: new Date('2027-02-11T17:00:00Z'),
      timeZone: 'Europe/Bucharest',
    });
    // The hour of the event, and not the one the reader was told at beside it.
    expect(said).toEqual({
      label: 'Evening',
      line: `${t('notifications.about.event_reminder')}, 11 Feb, 19:00`,
    });
  });

  test('a decision says the new status', () => {
    const said = words(row('a', { kind: 'application_status', detail: 'accepted' }), {
      text: { en: 'Example Season' },
    });
    expect(said.label).toContain('Accepted');
    expect(said.line).toBe('Example Season');
  });
});

describe('the time of a row', () => {
  test('groups by the day, the week and earlier', () => {
    expect(groupOf(new Date('2027-02-10T06:00:00Z'), NOW)).toBe('today');
    expect(groupOf(new Date('2027-02-09T06:00:00Z'), NOW)).toBe('week');
    expect(groupOf(new Date('2027-02-01T06:00:00Z'), NOW)).toBe('earlier');
  });

  test('is the hour on the day itself, then yesterday, the weekday and the day, as in the inbox', () => {
    const time = (createdAt: string, locale: Locale = 'en'): string | undefined =>
      rowWords(t, locale, row('a', { createdAt: new Date(createdAt) }), undefined, NOW).time;
    expect(time('2027-02-10T10:00:00Z')).toBe('12:00');
    expect(time('2027-02-09T10:00:00Z')).toBe('Yesterday');
    expect(time('2027-02-09T10:00:00Z', 'ro')).toBe('Ieri');
    expect(time('2027-02-05T10:00:00Z')).toBe('Friday');
    expect(time('2027-02-01T10:00:00Z')).toBe('1 February');
    expect(time('2026-12-01T10:00:00Z')).toBe('1 December 2026');
  });
});

describe('a decision', () => {
  const decided = row('decided', { kind: 'application_status', detail: 'accepted' });
  const client = (rows: object[]) => ({
    query: () => Promise.resolve({ rows }),
  });

  test('opens the application of its own season, as the email of it does', async () => {
    const about = { id: 'about-decided', text: { en: 'Example Season' }, season: 'example-2027' };
    const found = await subjectsOf(client([about]), [decided]);
    expect(found.get('about-decided')?.season).toBe('example-2027');
    expect(placeOf('application_status', 'about-decided', found.get('about-decided'))).toBe(
      '/applications?season=example-2027',
    );
  });
});

describe('subjectsOf', () => {
  test('asks for the subjects of the kinds listed alone, each once', async () => {
    const query = vi.fn(() =>
      Promise.resolve({ rows: [{ id: 'about-a', text: { en: 'The packing list' } }] }),
    );
    const found = await subjectsOf({ query }, [row('a'), row('c', { subjectId: 'about-a' })]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('from announcement'), [['about-a']]);
    expect(found.get('about-a')).toEqual({ text: { en: 'The packing list' } });
  });

  test('asks nothing for an empty list', async () => {
    const query = vi.fn();
    expect((await subjectsOf({ query }, [])).size).toBe(0);
    expect(query).not.toHaveBeenCalled();
  });
});

test('a notification leads to the place of what it is about', () => {
  expect(placeOf('event_reminder', 'one')).toBe('/calendar#event-one');
  expect(placeOf('task_due', 'one')).toBe('/portal/team/tasks/one');
  expect(placeOf('survey_open', 'one')).toBe('/surveys/one');
  expect(placeOf('team_ready', 'one')).toBe('/portal/team');
  // By name: the bare address leads somebody signed in to Today (src/door.ts), which would open another page.
  expect(placeOf('application_status', 'one')).toBe('/applications?list=all');
});
