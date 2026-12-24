// The order of "Waiting for you" on the dashboard (apps/app/src/components/portal/waiting-rows.ts): what is refused
// or late first, then what is due, then what is ahead by its day; and where each row leads. Every name is invented.
import { describe, expect, test } from 'vitest';

import { translator } from '@platform/i18n';

import { waitingRows } from '../src/components/portal/waiting-rows.ts';
import type { Waiting } from '../src/components/portal/waiting.ts';
import { cardDates } from '../src/components/portal/words.ts';

const NOW = new Date('2027-02-10T12:00:00Z');
const t = translator('en');

const NOTHING: Waiting = {
  travel: [],
  checklists: [],
  events: [],
  surveys: [],
  tasks: [],
  moreTasks: false,
  tasksInAll: 0,
  money: [],
  refused: 0,
};

function rows(
  waiting: Partial<Record<keyof Waiting, unknown>>,
  url = 'https://app.example.org/home',
) {
  return waitingRows({ ...NOTHING, ...waiting } as Waiting, {
    t,
    locale: 'en',
    url: new URL(url),
    now: NOW,
  });
}

const task = (
  id: string,
  dueOn: string,
  marks: { overdue?: boolean; dueToday?: boolean } = {},
) => ({
  id,
  title: `Task ${id}`,
  teamName: 'Example Village',
  dueOn,
  overdue: false,
  dueToday: false,
  ...marks,
});
const event = (id: string, startsAt: string) => ({
  id,
  title: { en: `Event ${id}` },
  place: null,
  startsAt: new Date(startsAt),
  timeZone: 'Europe/Bucharest',
});
const survey = (id: string, closesOn: string | null) => ({
  survey: { id, title: { en: `Survey ${id}` }, closesOn },
});
const checklist = (id: string, ticked: number, items: number) => ({ id, ticked, items });
const money = (confirm: number, answer: number) => ({
  team: { id: 'team-a', name: 'Example Village' },
  asks: { confirm, answer },
});

describe('waitingRows', () => {
  test('puts what is refused, late and due before what is ahead, whatever order they were read in', () => {
    const found = rows({
      events: [event('later', '2027-02-20T10:00:00Z')],
      checklists: [checklist('season-a', 4, 6)],
      surveys: [survey('open', null), survey('closing', '2027-02-12')],
      travel: [{ seasonName: { en: 'Example Season' }, seasonSlug: 'example-season' }],
      tasks: [
        task('ahead', '2027-02-15'),
        task('today', '2027-02-10', { dueToday: true }),
        task('late', '2027-02-01', { overdue: true }),
      ],
      refused: 2,
    });
    expect(found.map((row) => row.label)).toEqual([
      t('portal.waiting.refused'),
      'Task late',
      'Task today',
      t('portal.waiting.travel'),
      'Survey closing',
      'Survey open',
      t('checklists.season.title'),
      'Task ahead',
      'Event later',
    ]);
    expect(found[1]?.badge?.tone).toBe('danger');
    expect(found[2]?.badge?.tone).toBe('warn');
    expect(found[6]?.progress).toEqual({ done: 4, all: 6 });
  });

  test('an event of today is due today, in its own zone', () => {
    const [first] = rows({
      tasks: [task('ahead', '2027-02-11')],
      events: [event('evening', '2027-02-10T17:00:00Z')],
    });
    expect(first).toMatchObject({ label: 'Event evening', badge: { tone: 'warn' } });
  });

  test('lists no checklist that is whole, and no money that asks for nothing', () => {
    expect(
      rows({
        checklists: [checklist('season-a', 6, 6)],
        money: [money(0, 0)],
      }),
    ).toEqual([]);
  });

  test('says which money waits: cash to confirm, and an expense that was queried', () => {
    const found = rows({ money: [money(1, 1)] });
    expect(found.map((row) => row.label)).toEqual([
      t('portal.waiting.confirmCash'),
      t('portal.waiting.queried'),
    ]);
  });

  test('an event leads to its own place in the calendar, the language before it', () => {
    const [row] = rows(
      { events: [event('meeting', '2027-02-20T10:00:00Z')] },
      'https://app.example.org/home?lang=ro',
    );
    expect(row?.href).toBe('/calendar?lang=ro#event-meeting');
  });
});

describe('cardDates', () => {
  const dates = [
    { date: 'registrationCloses' as const, day: '2027-05-31' },
    { date: 'trainingDay' as const, day: '2027-07-10' },
  ];

  test('the day applications close is for whoever has a draft to send, and for nobody else', () => {
    expect(cardDates({ dates, next: 'send' })).toEqual(dates);
    expect(cardDates({ dates, next: 'accepted' })).toEqual(dates.slice(1));
  });
});
