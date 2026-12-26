// The list of notifications (apps/app/src/components/notifications/words.ts): two announcements are told apart
// without opening them, a row whose subject is gone still says its kind, and each row stands in the group of its day.
// Every name is invented.
import { describe, expect, test, vi } from 'vitest';

import { translator } from '@platform/i18n';
import type { NotificationRow } from '@platform/email/notify/store';

import { placeOf } from '../src/components/notifications/load.ts';
import { type Subject, subjectsOf } from '../src/components/notifications/subjects.ts';
import { agoText, groupOf, rowWords } from '../src/components/notifications/words.ts';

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
    expect(first.description).toContain(t('notifications.about.announcement'));
  });

  test('one whose subject is gone says its kind', () => {
    expect(words(row('a')).label).toBe(t('notifications.kind.announcement'));
  });

  test('an event says its day and hour in its own zone', () => {
    const said = words(row('a', { kind: 'event_reminder' }), {
      text: { en: 'Evening' },
      startsAt: new Date('2027-02-11T17:00:00Z'),
      timeZone: 'Europe/Bucharest',
    });
    expect(said).toMatchObject({ label: 'Evening' });
    expect(said.description).toContain('11 Feb, 19:00');
  });

  test('a decision says the new status', () => {
    const said = words(row('a', { kind: 'application_status', detail: 'accepted' }), {
      text: { en: 'Example Season' },
    });
    expect(said.label).toContain('Accepted');
    expect(said.description).toContain('Example Season');
  });
});

describe('the time of a row', () => {
  test('groups by the day, the week and earlier', () => {
    expect(groupOf(new Date('2027-02-10T06:00:00Z'), NOW)).toBe('today');
    expect(groupOf(new Date('2027-02-09T06:00:00Z'), NOW)).toBe('week');
    expect(groupOf(new Date('2027-02-01T06:00:00Z'), NOW)).toBe('earlier');
  });

  test('says how long ago on the day itself, and the day afterwards', () => {
    expect(agoText('en', new Date('2027-02-10T10:00:00Z'), NOW)).toBe('2h ago');
    expect(agoText('ro', new Date('2027-02-10T10:00:00Z'), NOW)).toBe('acum 2 h');
    expect(agoText('en', new Date('2027-02-01T10:00:00Z'), NOW)).toBe('1 Feb, 12:00');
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
