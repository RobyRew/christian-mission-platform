// The things to do on Today (apps/app/src/components/portal/waiting-rows.ts; docs/slices/P1-22.md, 3.11): the second
// step and what is late first, then what is due, then what is ahead by its day; what of it follows the state of the
// person's application; where each row leads and the words of its button; how many things they are; and the next dates
// of the calendar, which are none of them. Every name is invented.
import { describe, expect, test } from 'vitest';

import type { DashboardSeason } from '@platform/apply/portal/dashboard';
import { translator } from '@platform/i18n';
import type { OwnEvent } from '@platform/season/events/portal';

import { eventRows, thingsToDo, waitingRows } from '../src/components/portal/waiting-rows.ts';
import { contributionsToGive, type Waiting } from '../src/components/portal/waiting.ts';
import { cardDates } from '../src/components/portal/words.ts';

const NOW = new Date('2027-02-10T12:00:00Z');
const t = translator('en');

const NOTHING: Waiting = {
  roles: [],
  travel: [],
  contributions: [],
  rules: null,
  checklists: [],
  events: [],
  surveys: [],
  tasks: [],
  mine: [],
  moreTasks: false,
  tasksInAll: 0,
  money: [],
  refused: [],
};

function rows(
  waiting: Partial<Record<keyof Waiting, unknown>>,
  url = 'https://app.example.org/home',
  seasons: readonly DashboardSeason[] = [],
  travelBy?: ReadonlyMap<string, string>,
) {
  return waitingRows({ ...NOTHING, ...waiting } as Waiting, {
    t,
    locale: 'en',
    url: new URL(url),
    seasons,
    travelBy,
  });
}

/** The person's application to a season a hundred days ahead. */
const applied = (
  id: string,
  next: DashboardSeason['next'],
  over: Partial<DashboardSeason> = {},
): DashboardSeason => ({
  application: `application-${id}`,
  season: id,
  seasonSlug: `slug-${id}`,
  seasonName: { en: 'Example Season' },
  status: 'submitted',
  next,
  timeZone: 'Europe/Bucharest',
  startsAt: '2027-05-21T06:00:00.000Z',
  daysLeft: 100,
  inMission: false,
  dates: [],
  guardian: null,
  ...over,
});
/** A staff role that waits for the second step, held for a team or for the organisation. */
const role = (type: 'team' | 'org', begins?: Date) => ({
  id: `role-${type}`,
  role: 'example',
  scope: { type, name: { en: 'Example Village' } },
  ...(begins === undefined ? {} : { begins }),
});
/** A write a device sent that was refused, and the page it is put right on. */
const unsaved = (over: Record<string, unknown> = {}, path = '/portal/tasks/task-a') => ({
  write: { kind: 'task', label: 'Confirm the hall', reason: 'tasks.stale', ...over },
  path,
});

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
const event = (id: string, startsAt: string, place: string | null = null): OwnEvent => ({
  id,
  kind: 'meeting',
  visibility: 'season',
  title: { en: `Event ${id}` },
  description: null,
  place,
  startsAt: new Date(startsAt),
  endsAt: new Date(new Date(startsAt).getTime() + 3_600_000),
  allDay: false,
  timeZone: 'Europe/Bucharest',
  cancelled: false,
  seasonName: null,
  regionName: null,
});
/** Travel that was not given, for one season. */
const travel = (id: string, name: string) => ({
  season: id,
  seasonName: { en: name },
  seasonSlug: `slug-${id}`,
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
  test('puts what is late, due and not saved before what is ahead, whatever order they were read in', () => {
    const found = rows({
      checklists: [checklist('season-a', 4, 6)],
      surveys: [survey('open', null), survey('closing', '2027-02-12')],
      travel: [travel('season-a', 'Example Season')],
      tasks: [
        task('ahead', '2027-02-15'),
        task('today', '2027-02-10', { dueToday: true }),
        task('late', '2027-02-01', { overdue: true }),
      ],
      refused: [unsaved()],
    });
    expect(found.map((row) => row.label)).toEqual([
      'Task late',
      'Task today',
      'Confirm the hall',
      t('portal.waiting.travel'),
      'Survey closing',
      'Survey open',
      t('checklists.title'),
      'Task ahead',
    ]);
    // What is late is amber with its word, as what is due today (docs/slices/P1-22.md, 3.0); red is a refused write's.
    expect(found.map((row) => row.badge)).toEqual([
      { text: t('portal.waiting.overdue'), tone: 'warn' },
      { text: t('tasks.due.today'), tone: 'warn' },
      { text: t('portal.waiting.unsaved'), tone: 'danger' },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(found[6]?.progress).toEqual({ done: 4, all: 6 });
    // The first of the list is drawn with its button, so each row has the words of its own, short enough for one.
    for (const row of found) {
      expect(row.act?.length ?? 0, row.label).toBeGreaterThan(0);
      expect(row.act?.length ?? 0, row.label).toBeLessThanOrEqual(18);
    }
  });

  test('travel names its last day, and its season only beside another one', () => {
    const by = new Map([['season-a', '2027-07-20']]);
    const described = (trips: unknown[], days?: ReadonlyMap<string, string>) =>
      rows({ travel: trips }, undefined, [], days).map((row) => row.description);
    expect(described([travel('season-a', 'Summer')])).toEqual([undefined]);
    expect(described([travel('season-a', 'Summer')], by)).toEqual(['By 20 July']);
    expect(described([travel('season-a', 'Summer'), travel('season-b', 'Winter')], by)).toEqual([
      'Summer. By 20 July',
      'Winter',
    ]);
  });

  test('a contribution names its sum and its last day, and leads to where it is said', () => {
    const asked = (id: string, name: string, amountMinor = 100_000) => ({
      ...travel(id, name),
      open: true,
      contribution: { state: 'pending', expected: { amountMinor, currency: 'RON' }, note: null },
    });
    const found = (trips: unknown[], days?: ReadonlyMap<string, string>) =>
      waitingRows({ ...NOTHING, contributions: trips } as Waiting, {
        t,
        locale: 'en',
        url: new URL('https://app.example.org/home?lang=ro'),
        seasons: [],
        contributionBy: days,
      });
    const by = new Map([['season-a', '2027-06-30']]);
    expect(found([asked('season-a', 'Summer')], by)).toEqual([
      {
        label: 'Give your contribution',
        description: '1,000 RON, by 30 June',
        href: '/travel?lang=ro#trip-slug-season-a-contribution',
        act: 'Open',
      },
    ]);
    expect(found([asked('season-a', 'Summer')])[0]?.description).toBe('1,000 RON');
    expect(
      found([asked('season-a', 'Summer'), asked('season-b', 'Winter')], by).map(
        (row) => row.description,
      ),
    ).toEqual(['Summer. 1,000 RON, by 30 June', 'Winter. 1,000 RON']);
  });

  test('names one write that was not saved, says why, and leads to where it is written again', () => {
    expect(rows({ refused: [unsaved()] }, 'https://app.example.org/home?lang=ro')).toEqual([
      {
        label: 'Confirm the hall',
        description: t('sync.refused.stale'),
        badge: { text: t('portal.waiting.unsaved'), tone: 'danger' },
        href: '/portal/tasks/task-a?lang=ro',
        act: t('portal.today.act.unsaved'),
      },
    ]);
    // A write with no line of its own is called by its kind, and one with no reason says none.
    const [row] = rows({ refused: [unsaved({ kind: 'expense', label: null, reason: null })] });
    expect(row).toMatchObject({ label: t('sync.kind.expense'), description: undefined });
  });

  test('counts several writes that were not saved in one row, which leads to their list', () => {
    const found = rows({ refused: [unsaved(), unsaved(), unsaved()] });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ label: '3 changes were not saved', href: '/portal/sync' });
  });

  test('the second step stands first, says what it opens and names it as the page to come back to', () => {
    const late = task('late', '2027-02-01', { overdue: true });
    const url = 'https://app.example.org/home?lang=es';
    const [leader, ...others] = rows({ roles: [role('team')], tasks: [late] }, url);
    expect(leader).toMatchObject({
      label: t('portal.waiting.step'),
      description: t('portal.waiting.step.money'),
    });
    const to = new URL(leader?.href ?? '', 'https://app.example.org');
    expect(to.pathname).toBe('/account/second-factor');
    expect(to.searchParams.get('returnTo')).toBe('/portal/money?lang=es');
    expect(to.searchParams.get('lang')).toBe('es');
    expect(others.map((row) => row.label)).toEqual(['Task late']);

    // A role of the organisation opens the office, which starts at the door, beside a team's too.
    const [staff] = rows({ roles: [role('team'), role('org')] });
    expect(staff?.description).toBe(t('portal.waiting.step.panel'));
    expect(staff?.href).toBe('/account/second-factor?returnTo=%2F');
  });

  test('a role that has not begun asks for no second step yet', () => {
    expect(rows({ roles: [role('team', new Date('2027-05-01T00:00:00Z'))] })).toEqual([]);
  });

  test('a guardian who has not consented is said, with the way to ask again while the page offers it', () => {
    const season = (guardian: DashboardSeason['guardian'], over: Partial<DashboardSeason> = {}) =>
      rows({}, undefined, [applied('season-a', 'sent', { guardian, ...over })]);
    expect(season('again')).toEqual([
      {
        label: t('portal.waiting.guardian'),
        description: t('applicationPage.guardian.ask'),
        href: '/apply/slug-season-a#guardian',
        act: t('applicationPage.guardian.ask'),
      },
    ]);
    // Not asked yet, or asked as often as they may be for now.
    for (const each of ['unasked', 'asked'] as const) {
      const [row] = season(each);
      expect(row?.label, each).toBe(t('portal.waiting.guardian'));
      expect(row?.description, each).toBeUndefined();
    }
    expect(season(null)).toEqual([]);
    // An application nobody decided asks a guardian for nothing once its season started.
    expect(season('again', { daysLeft: null })).toEqual([]);
    expect(season('again', { startsAt: null, daysLeft: null })).toHaveLength(1);
  });

  test('the packing list waits from the day of the acceptance, and for staff with no application', () => {
    const waiting = { checklists: [checklist('season-a', 0, 6)] };
    const labels = (seasons: DashboardSeason[]) =>
      rows(waiting, undefined, seasons).map((row) => row.label);
    for (const next of ['send', 'closed', 'sent', 'review', 'waitlisted', 'declined'] as const) {
      expect(labels([applied('season-a', next)]), next).toEqual([]);
    }
    expect(labels([applied('season-a', 'accepted')])).toEqual([t('checklists.title')]);
    // An application to another season says nothing of this one.
    expect(labels([applied('season-b', 'sent')])).toEqual([t('checklists.title')]);
    expect(labels([])).toEqual([t('checklists.title')]);
  });

  test('the packing list leads to the one page of the lists, with its season chosen', () => {
    const [row] = rows(
      { checklists: [checklist('season-a', 0, 6)] },
      'https://app.example.org/home?lang=ro',
    );
    expect(row?.href).toBe('/checklists?season=season-a&lang=ro');
  });

  test('two packing lists are told apart by their seasons, and one alone needs no name', () => {
    const named = (id: string, name: string) => ({ ...checklist(id, 0, 6), name: { en: name } });
    const described = (checklists: unknown[]) => rows({ checklists }).map((row) => row.description);
    const [summer, winter] = [named('season-a', 'Summer'), named('season-b', 'Winter')];
    expect(described([summer, winter])).toEqual(['Summer', 'Winter']);
    expect(described([summer])).toEqual([undefined]);
    // The list that is whole draws no row, and leaves the other alone.
    expect(described([summer, { ...winter, ticked: 6 }])).toEqual([undefined]);
  });

  test('the rules wait from the day the application is sent until the season starts, while they are not read', () => {
    const labels = (rules: Waiting['rules'], seasons: DashboardSeason[]) =>
      rows({ rules }, undefined, seasons).map((row) => row.label);
    const open = t('checklists.rules.open');
    for (const next of ['sent', 'review', 'waitlisted', 'accepted'] as const) {
      expect(labels('unread', [applied('season-a', next)]), next).toEqual([open]);
      expect(labels(null, [applied('season-a', next)]), next).toEqual([]);
    }
    for (const next of ['send', 'closed', 'declined', 'withdrawn'] as const) {
      expect(labels('unread', [applied('season-a', next)]), next).toEqual([]);
    }
    expect(labels('unread', [])).toEqual([]);
    expect(labels('unread', [applied('season-a', 'accepted', { daysLeft: null })])).toEqual([]);

    const [changed] = rows({ rules: 'changed' }, undefined, [applied('season-a', 'accepted')]);
    expect(changed).toMatchObject({
      description: t('checklists.rules.state.changed'),
      href: '/checklists/rules',
    });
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

  test('a date of the calendar asks nothing of anybody and is no thing to do', () => {
    expect(rows({ events: [event('evening', '2027-02-10T17:00:00Z')] })).toEqual([]);
  });
});

describe('contributionsToGive', () => {
  test('are those with a sum nobody marked as given, of a season ahead; a voluntary one asks nothing', () => {
    const trip = (season: string, state: string, expected: unknown, open = true) => ({
      season,
      open,
      contribution: { state, expected, note: null },
    });
    const sum = { amountMinor: 100_000, currency: 'RON' };
    const trips = [
      trip('asked', 'pending', sum),
      trip('voluntary', 'pending', null),
      trip('paid', 'paid', sum),
      trip('scholarship', 'scholarship', sum),
      trip('waived', 'waived', sum),
      trip('under way', 'pending', sum, false),
    ] as unknown as Waiting['contributions'];
    expect(contributionsToGive(trips).map(({ season }) => season)).toEqual(['asked']);
  });
});

describe('thingsToDo', () => {
  test('counts what the rows stand for: the tasks behind "All my tasks" too, and not that row', () => {
    const waiting = {
      ...NOTHING,
      tasks: [task('one', '2027-02-15'), task('two', '2027-02-16')],
      moreTasks: true,
      tasksInAll: 7,
      travel: [travel('season-a', 'Summer')],
    } as unknown as Waiting;
    const found = rows(waiting);
    expect(found).toHaveLength(4);
    expect(thingsToDo(found, waiting)).toBe(8);
    expect(thingsToDo(rows({}), NOTHING)).toBe(0);
  });
});

describe('eventRows', () => {
  const of = (events: OwnEvent[], url = 'https://app.example.org/home') =>
    eventRows(events, { t, locale: 'en', url: new URL(url), now: NOW });

  test('an event leads to its own place in the calendar, the language before it', () => {
    const [row] = of(
      [event('meeting', '2027-02-20T10:00:00Z', 'Hall')],
      'https://app.example.org/home?lang=ro',
    );
    expect(row).toMatchObject({
      label: 'Event meeting',
      description: 'Hall',
      href: '/calendar?lang=ro#event-meeting',
    });
    expect(row?.detail).toContain('20 Feb');
  });

  test('an event of today says so in a word, by the day of its own zone, and is not marked as late work', () => {
    // 23:30 in London is the day after in Bucharest, where the event is.
    const [today, tomorrow] = of([
      event('evening', '2027-02-10T17:00:00Z'),
      event('night', '2027-02-10T22:30:00Z'),
    ]);
    expect(today).toMatchObject({ detail: t('portal.waiting.today') });
    expect(today).not.toHaveProperty('badge');
    expect(tomorrow?.detail).toContain('11 Feb');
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
