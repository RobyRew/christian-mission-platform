// The calendar as it is drawn (docs/slices/P1-23.md, section 4 and picture 33; docs/slices/P1-22.md, 3.3 and question 7): the
// office's month and its days on a phone, the sheet of a day with its programme, the sheet of an event and of a new one,
// the questions before something is cancelled, brought back or removed, an event let go on another day with its Undo, the
// addresses of before, and the day a Team Leader changes for their own team. Who may read and change what is asked in the
// database (packages/season/test/programme.integration.test.ts); here it is given, and the functions that write are
// stand-ins which say what reached them. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { PLACES } from '@platform/core/access/harness';
import { type Locale, LOCALES } from '@platform/i18n';
import { EventError } from '@platform/season/events/errors';
import type * as EventsOf from '@platform/season/events/events';
import type { EventRow } from '@platform/season/events/events';
import type * as ProgrammeOf from '@platform/season/events/programme';
import type * as SecretOf from '@platform/season/teams/secret';

import { choicesOf } from '../src/components/events/load.ts';
import type * as LoadOf from '../src/components/events/load.ts';
import { seenEvent } from '../src/components/events/office.ts';
import type * as TeamDayOf from '../src/components/events/team-day.ts';
import type * as TasksOf from '../src/components/tasks/load.ts';
import EventPage from '../src/pages/admin/events/[event].astro';
import EventsPage from '../src/pages/admin/events/index.astro';
import NewEventPage from '../src/pages/admin/events/new.astro';
import CalendarPage from '../src/pages/calendar/index.astro';
import ProgrammePage from '../src/pages/calendar/programme.astro';
import type * as PersonOf from '../src/portal/person.ts';
import type * as StaffOf from '../src/staff.ts';
import {
  ARRIVALS,
  BOARD,
  CAL_SEASONS,
  CAL_TODAY,
  calendarOf,
  CALL,
  CAMP_DAY,
  CHOICES,
  EVENTS,
  hourOf,
  LIVADA_MEETS,
  MEETING,
  OFF,
  PROGRAMME,
  recordOf,
  tasksPage,
  teamHour,
  TRAINING,
} from './support/calendar-world.ts';
import { misnamed } from './support/names.ts';
import { elementOf, linksOf, wordsOf } from './support/queue-world.ts';
import {
  actorNamed,
  DIRECTOR,
  GOER,
  LEADER,
  personOf,
  shellLocals,
  type Someone,
  THIS_YEAR,
} from './support/shell-world.ts';
import { LIVADA, MOARA, PODUL, seasonPage } from './support/tasks-world.ts';

const world = vi.hoisted(
  (): {
    who: unknown;
    calendar: unknown;
    tasks: unknown;
    arrivals: unknown;
    opened: unknown;
    /** The day of a leader's own team. */
    day: unknown;
    /** What reached the functions that write, each with its name. */
    did: [string, unknown][];
    secrets: unknown[];
    refuse: Error | undefined;
    /** The reads of the office's calendar. */
    read: unknown[];
  } => ({
    who: undefined,
    calendar: undefined,
    tasks: undefined,
    arrivals: [],
    opened: undefined,
    day: undefined,
    did: [],
    secrets: [],
    refuse: undefined,
    read: [],
  }),
);

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PersonOf>();
  return { ...actual, portalPerson: () => Promise.resolve(personOf(world.who as Someone)) };
});
vi.mock('../src/staff.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof StaffOf>();
  const client = { query: () => Promise.resolve({ rows: [] }) };
  return {
    ...actual,
    asStaff: (_: unknown, __: unknown, ___: unknown, work: (on: unknown) => unknown) =>
      Promise.resolve(work(client)),
    asStaffHolding: (
      _: unknown,
      __: unknown,
      ___: unknown,
      ____: unknown,
      work: (on: unknown) => unknown,
    ) => Promise.resolve(work(client)),
  };
});
vi.mock('../src/components/events/load.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof LoadOf>();
  return {
    ...actual,
    loadOfficeCalendar: (_: unknown, __: unknown, asked: unknown) => {
      world.read.push(asked);
      return Promise.resolve(world.calendar);
    },
    loadArrivalCounts: () => Promise.resolve(world.arrivals),
    loadEventPage: () =>
      world.opened === undefined
        ? Promise.reject(new EventError('not_found'))
        : Promise.resolve(world.opened),
    loadCalendarPage: () => Promise.resolve([]),
  };
});
vi.mock('../src/components/trip-steps/load.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadTripSeasons: () => Promise.resolve([]),
}));
vi.mock('../src/components/tasks/load.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof TasksOf>();
  return { ...actual, loadSeasonTasks: () => Promise.resolve(world.tasks) };
});
vi.mock('../src/components/events/team-day.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof TeamDayOf>();
  return {
    ...actual,
    asLeader: (_: unknown, __: unknown, work: (on: unknown) => unknown) =>
      Promise.resolve(work({})),
    loadTeamDay: () => Promise.resolve(world.day),
  };
});

/** Says that `name` was asked to write `what`, or refuses as the test wants it to. */
function writes(name: string, gives?: unknown): (_: unknown, what: unknown) => Promise<unknown> {
  return (_, what) => {
    if (world.refuse !== undefined) return Promise.reject(world.refuse);
    world.did.push([name, what]);
    return Promise.resolve(gives);
  };
}
vi.mock('@platform/season/events/events', async (importOriginal) => {
  const actual = await importOriginal<typeof EventsOf>();
  return {
    ...actual,
    eventChoices: () => Promise.resolve(CHOICES),
    readEvent: () => Promise.resolve((world.opened as { event: unknown }).event),
    addEvent: writes('add', '5eed0007-0000-4000-8000-000000000777'),
    saveEvent: writes('save'),
    moveEvent: writes('move', { from: '2027-07-14' }),
    setCancelled: writes('cancelled'),
    removeEvent: writes('remove'),
    tellEventChange: writes('tell', true),
  };
});
vi.mock('@platform/season/events/programme', async (importOriginal) => {
  const actual = await importOriginal<typeof ProgrammeOf>();
  return {
    ...actual,
    takeDay: writes('take', 4),
    addTeamHour: writes('hour.add'),
    saveTeamHour: writes('hour.save'),
    leaveOutHour: writes('hour.out'),
    takeBackHour: writes('hour.back'),
  };
});
vi.mock('@platform/season/teams/secret', async (importOriginal) => {
  const actual = await importOriginal<typeof SecretOf>();
  return { ...actual, findSecrets: () => Promise.resolve(world.secrets) };
});

const ORIGIN = 'https://app.example.org';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(`${CAL_TODAY}T09:00:00Z`), toFake: ['Date'] });
  world.who = DIRECTOR;
  world.calendar = calendarOf();
  world.tasks = tasksPage(seasonPage());
  world.arrivals = ARRIVALS;
  world.opened = undefined;
  world.day = undefined;
  world.did = [];
  world.secrets = [];
  world.refuse = undefined;
  world.read = [];
});
afterEach(() => {
  vi.useRealTimers();
});

interface Drawn {
  status: number;
  /** Where a read or a post leads, or nothing. */
  to: string | undefined;
  /** The part of the page inside its frame. */
  body: string;
}

type Form = readonly (readonly [string, string])[];

interface Ask {
  pattern?: string;
  params?: Record<string, string>;
  form?: Form;
  seasons?: readonly object[];
  locale?: Locale;
}

async function draw(page: unknown, path: string, asked: Ask = {}): Promise<Drawn> {
  const { pattern = '/calendar', params = {}, form, seasons = CAL_SEASONS, locale } = asked;
  const url = new URL(path, ORIGIN);
  if (locale !== undefined) url.searchParams.set('lang', locale);
  const locals = shellLocals(world.who as Someone, { seasons });
  if (locals.access.actor !== undefined) {
    locals.access.actor = { ...locals.access.actor, secondFactor: true };
  }
  const body =
    form === undefined
      ? undefined
      : new URLSearchParams(form.map(([name, value]) => [name, value])).toString();
  const request = new Request(
    url,
    body === undefined
      ? undefined
      : {
          method: 'POST',
          body,
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'content-length': String(Buffer.byteLength(body)),
            origin: ORIGIN,
          },
        },
  );
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(
    page as never,
    {
      request,
      routePattern: pattern,
      params,
      locals,
      partial: false,
    } as never,
  );
  const text = await response.text();
  return {
    status: response.status,
    to: locals.seeOther,
    body: elementOf(text, 'main', '') || text,
  };
}

const calendar = (query = '', asked: Ask = {}): Promise<Drawn> =>
  draw(CalendarPage, `/calendar${query}`, asked);
const post = (page: unknown, path: string, form: Form, params = {}): Promise<Drawn> =>
  draw(page, path, {
    form,
    params,
    pattern: page === EventPage ? '/admin/events/[event]' : path.replace(/\?.*$/, ''),
  });

/** The day of the month, as the grid draws it. */
const cell = (body: string, day: string): string =>
  [...elementOf(body, 'table', 'oc-grid').matchAll(/<td\b[\s\S]*?<\/td>/g)]
    .map(([found]) => found)
    .find((found) => found.includes(`datetime="${day}"`)) ?? '';
const sheetOf = (body: string): string => elementOf(body, 'dialog', 'pk-question');
const open = (event: EventRow, notice: unknown = null): void => {
  world.opened = { event: recordOf(event), choices: CHOICES, notice };
};
/** The event some days later, as it is read after it was moved. */
const movedTo = (event: EventRow, days: number): EventRow => ({
  ...event,
  startsAt: new Date(event.startsAt.getTime() + days * 86_400_000),
  endsAt: new Date(event.endsAt.getTime() + days * 86_400_000),
  version: event.version + 1,
});
/** The names and values a form posts whether or not it is filled in. */
const hidden = (markup: string): string[] =>
  [...markup.matchAll(/<input\b[^>]*type="hidden"[^>]*>/g)].map(
    ([field]) =>
      `${/name="([^"]*)"/.exec(field)?.[1] ?? ''}=${/value="([^"]*)"/.exec(field)?.[1] ?? ''}`,
  );

describe("the office's month", () => {
  test('has six weeks from Monday, each event on its day with its hour and its place', async () => {
    const { body, status } = await calendar();
    expect(status).toBe(200);
    const grid = elementOf(body, 'table', 'oc-grid');
    expect(grid.match(/<td\b/g)).toHaveLength(42);
    expect(grid).toContain('datetime="2027-06-28"');
    expect(grid).toContain('datetime="2027-08-08"');
    expect(wordsOf(cell(body, '2027-07-18'))).toContain('Team meeting 18:00, Online');
    expect(wordsOf(cell(body, '2027-07-10'))).toContain('Training day 10:00, Community Hall');
    expect(cell(body, CAL_TODAY)).toContain('aria-current="date"');
    // A team is said in words: its colour alone would not say it.
    expect(wordsOf(cell(body, '2027-07-08'))).toContain('First evening 19:00, Livada Veche');
    // The days of the mission are one band, said once.
    expect(grid.match(/<b>Mission<\/b>/g)).toHaveLength(1);
    expect(wordsOf(grid)).toContain('2 to 13 August, 7 teams');
  });

  test('strikes a cancelled event and says it in words', async () => {
    const { body } = await calendar();
    const day = cell(body, '2027-07-22');
    expect(day).toContain('oc-ev--gone');
    expect(wordsOf(day)).toContain('Visit to the hall , Cancelled');
    expect(wordsOf(elementOf(body, 'div', 'oc-list'))).toContain(
      'Visit to the hall Cancelled. It was at 20:00, Community Hall',
    );
  });

  test('says the programme of a day once, with how many things it has', async () => {
    const { body } = await calendar('?month=2027-08');
    const day = cell(body, CAMP_DAY);
    expect(wordsOf(day)).toContain('Programme 4 things, 08:00 to 18:00');
    expect(day).not.toContain('Breakfast');
    expect(linksOf(day)).toContain(`/calendar?day=${CAMP_DAY}`);
  });

  test('has on a phone the days from today with what is on each', async () => {
    const { body } = await calendar();
    const list = elementOf(body, 'div', 'oc-list');
    expect(list.indexOf('id="day-2027-07-06"')).toBeGreaterThan(-1);
    expect(list).not.toContain('id="day-2027-07-01"');
    expect(wordsOf(list)).toContain('Nothing today');
    expect(wordsOf(list)).toContain('Leaders’ call 19:00 to 20:00, Online');
    expect(linksOf(list)).toContain('/calendar?earlier=yes');
  });

  // The day was called "Deschide sâmbătă, 2 ianuarie" and "sâm. 2" stood on it: whoever said what they saw opened nothing.
  test.each(LOCALES)('calls a day by what stands on it, in %s', async (locale) => {
    const { body } = await calendar('', { locale });
    const list = elementOf(body, 'div', 'oc-list');
    expect(misnamed(list)).toEqual([]);
    const today = elementOf(list, 'a', 'class="oc-date"');
    expect(today).not.toContain('aria-label');
    const said = {
      en: 'Tue 6 July',
      ro: 'mar. 6 iulie',
      es: 'mar 6 de julio',
    };
    expect(wordsOf(today)).toBe(said[locale]);
  });

  test('leaves out what is not to be seen, and keeps it so in its links', async () => {
    const { body } = await calendar('?without=other,tasks');
    const grid = elementOf(body, 'table', 'oc-grid');
    expect(grid).not.toContain('Board');
    expect(grid).not.toContain('oc-todo');
    expect(grid).toContain('Team meeting');
    const shows = elementOf(body, 'nav', 'oc-shows');
    expect(shows).toContain('aria-label="Season: shown"');
    expect(shows).toContain('aria-label="Tasks: hidden"');
    expect(linksOf(shows)).toEqual([
      '/calendar?without=season%2Cother%2Ctasks',
      '/calendar?without=tasks',
      '/calendar?without=other',
    ]);
    expect(linksOf(cell(body, '2027-07-18'))[0]).toBe(
      '/calendar?without=other%2Ctasks&day=2027-07-18',
    );
  });

  test('has beside it what is late, what is of this week and what comes', async () => {
    const { body } = await calendar();
    const side = elementOf(body, 'aside', 'oc-side');
    expect(wordsOf(side)).toMatch(/^Late 2 Bus to Podul Vechi/);
    expect(wordsOf(side)).toContain('Sofía, 3 days late');
    expect(wordsOf(side)).toContain('Next 8 July First evening 19:00, Livada Veche');
    expect(side).not.toContain('Visit to the hall');
    expect(side).toContain('value="task.state"');
  });

  test('is given to nobody who does not keep the events', async () => {
    for (const who of [GOER, LEADER]) {
      world.who = who;
      const { body } = await calendar();
      expect(body).not.toContain('oc-grid');
      expect(body).not.toContain('Leaders’ call');
    }
    expect(world.read).toEqual([]);
  });
});

describe('an event let go on another day', () => {
  test('is posted with the version read, by a button that stands on each day', async () => {
    const { body } = await calendar();
    expect(cell(body, '2027-07-14')).toContain(`data-drag="${CALL.id}:4"`);
    expect(cell(body, '2027-07-15')).toMatch(
      /<button type="submit" form="[^"]+" name="day" value="2027-07-15"/,
    );
  });

  test('is none of what has no day to change: a date of the season, a task, a cancelled event', async () => {
    const { body } = await calendar();
    for (const day of ['2027-07-10', '2027-07-13', '2027-07-22']) {
      expect(cell(body, day), day).not.toContain('data-drag=');
    }
  });

  test('says where it is now, and Undo takes it back', async () => {
    const led = await post(EventsPage, '/admin/events?month=2027-07', [
      ['action', 'event.move'],
      ['event', `${CALL.id}:4`],
      ['day', '2027-07-15'],
    ]);
    expect(world.did).toEqual([['move', { id: CALL.id, expected: 4, day: '2027-07-15' }]]);
    expect(led.to).toBe(
      `/calendar?month=2027-07&done=event.move&moved=${CALL.id}&from=2027-07-14&to=2027-07-15`,
    );
    world.calendar = calendarOf([movedTo(CALL, 1)]);
    const { body } = await calendar(led.to?.replace('/calendar', ''));
    const line = elementOf(body, 'div', 'pk-done');
    // The line names the day Undo takes it back to.
    expect(wordsOf(line)).toContain(
      'Leaders’ call moved from Wednesday 14 July to Thursday 15 July.',
    );
    expect(hidden(line)).toEqual(['action=event.move', `event=${CALL.id}:5`, 'day=2027-07-14']);
  });

  test('is said of no event that does not stand where the address says', async () => {
    const said = (from: string, to: string, id = CALL.id): Promise<Drawn> =>
      calendar(`?month=2027-07&done=event.move&moved=${id}&from=${from}&to=${to}`);
    // A link somebody wrote: the call was not moved, and no button may move it to a day of theirs.
    for (const made of [
      await said('2020-01-01', '2027-12-24'),
      await said('2020-01-01', '2020-01-01'),
      await said('2027-07-14', '2027-07-14'),
      await said('2020-01-01', '2027-07-14', '5eed0007-0000-4000-8000-00000000dead'),
    ]) {
      expect(made.status).toBe(200);
      expect(elementOf(made.body, 'div', 'pk-done')).toBe('');
      expect(made.body).not.toContain('2020-01-01');
    }
  });

  test('is refused with its status and its words when somebody changed it', async () => {
    world.refuse = new EventError('stale');
    const { status, body, to } = await post(EventsPage, '/admin/events', [
      ['action', 'event.move'],
      ['event', `${CALL.id}:3`],
      ['day', '2027-07-15'],
    ]);
    expect(to).toBeUndefined();
    expect(status).toBe(409);
    expect(wordsOf(body)).toContain('Someone changed this event a moment ago.');
    expect(body).toContain('oc-grid');
  });
});

describe('the sheet of a day', () => {
  test('has its programme with whom each thing is for, and the ways to change it', async () => {
    const { body } = await calendar(`?day=${CAMP_DAY}`);
    const sheet = sheetOf(body);
    expect(wordsOf(sheet)).toContain('Tuesday 3 August');
    expect(wordsOf(sheet)).toContain('The day’s programme 4 things');
    expect(wordsOf(sheet)).toContain('10:00 Workshops 10:00 to 12:00 2 teams');
    expect(wordsOf(sheet)).toContain('16:00 Football 16:00 to 18:00 Podul Vechi');
    expect(linksOf(sheet)).toEqual(
      expect.arrayContaining([
        `/calendar?month=2027-08&event=${PROGRAMME[0]?.id ?? ''}&day=${CAMP_DAY}`,
        `/calendar?day=${CAMP_DAY}&add=event`,
        `/calendar?day=${CAMP_DAY}&take=yes`,
        '/calendar?day=2027-08-02',
        '/calendar?day=2027-08-04',
      ]),
    );
  });

  test('says of a date of the season where it is changed, and offers no change of it', async () => {
    const { body } = await calendar('?day=2027-07-10');
    const sheet = sheetOf(body);
    expect(wordsOf(sheet)).toContain(
      'Training day 10:00, Community Hall Change it in Season settings',
    );
    expect(linksOf(sheet).join(' ')).not.toContain(TRAINING.id);
    expect(wordsOf(sheet)).not.toContain('Nothing on this day');
  });

  test('takes the programme of another day, the one before unless it is said', async () => {
    const { body } = await calendar('?day=2027-08-04&take=yes');
    const sheet = sheetOf(body);
    expect(wordsOf(sheet)).toContain('Which day’s programme?');
    expect(sheet).toMatch(new RegExp(`<input[^>]*value="${CAMP_DAY}"[^>]*checked`));
    expect(hidden(sheet)).toEqual(expect.arrayContaining(['action=day.take', 'day=2027-08-04']));
    const led = await post(EventsPage, '/admin/events?day=2027-08-04', [
      ['action', 'day.take'],
      ['from', CAMP_DAY],
      ['day', '2027-08-04'],
    ]);
    expect(world.did).toEqual([
      ['take', { season: THIS_YEAR.id, from: CAMP_DAY, to: '2027-08-04' }],
    ]);
    const said = await calendar(led.to?.replace('/calendar', ''));
    expect(wordsOf(sheetOf(said.body))).toContain('4 things were added.');
  });
});

describe('the sheet of an event', () => {
  const NEW: Form = [
    ['action', 'event.add'],
    ['title.en', 'Supper'],
    ['title.ro', ''],
    ['title.es', ''],
    ['kind', 'meeting'],
    ['startsOn', '2027-07-15'],
    ['startTime', '19:00'],
    ['endTime', '21:00'],
    ['place', ''],
    ['visibility', 'season'],
    ['season', THIS_YEAR.id],
    ['timeZone', 'Europe/Bucharest'],
  ];

  test('of a new one asks its title, what it is, when, where and who it is for, the rest behind one line', async () => {
    const { body } = await calendar('?add=event');
    const sheet = sheetOf(body);
    const before = sheet.slice(0, sheet.indexOf('evf-more'));
    const asked = (markup: string): string[] => [
      ...new Set(
        [...markup.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)]
          .filter(([field]) => !field.includes('type="hidden"'))
          .map(([field]) => /name="([^"]*)"/.exec(field)?.[1] ?? ''),
      ),
    ];
    expect(asked(before)).toEqual([
      'title.en',
      'title.ro',
      'title.es',
      'kind',
      'startsOn',
      'startTime',
      'endTime',
      'place',
      'visibility',
      'team',
      'region',
      'role',
    ]);
    expect(asked(sheet.slice(sheet.indexOf('evf-more')))).toEqual([
      'allDay',
      'endsOn',
      'season',
      'description.en',
      'description.ro',
      'description.es',
      'timeZone',
      'tell',
    ]);
    // The season in hand and its zone are given; nothing is told unless it is asked for.
    expect(sheet).toMatch(new RegExp(`<option value="${THIS_YEAR.id}" selected`));
    expect(sheet).toMatch(/<option value="Europe\/Bucharest" selected/);
    expect(sheet).not.toMatch(/<input[^>]*name="tell"[^>]*checked/);
  });

  test('of a new one on a day of the mission is a thing of its programme, after the last one', async () => {
    const { body } = await calendar(`?day=${CAMP_DAY}&add=event`);
    const sheet = sheetOf(body);
    expect(wordsOf(sheet)).toContain('New on Tuesday 3 August');
    expect(sheet).toMatch(/<input[^>]*value="programme"[^>]*checked/);
    expect(sheet).toMatch(/<input[^>]*name="startTime"[^>]*value="18:00"/);
    expect(hidden(sheet)).toContain(`startsOn=${CAMP_DAY}`);
  });

  test('gives a thing to several teams at once', async () => {
    const teams = CHOICES.teams.slice(0, 2).map((team) => team.id);
    const form: Form = [
      ...NEW.map(([name, value]): [string, string] =>
        name === 'kind'
          ? [name, 'programme']
          : name === 'visibility'
            ? [name, 'team']
            : [name, value],
      ),
      ...teams.map((team): [string, string] => ['team', team]),
    ];
    const led = await post(NewEventPage, '/admin/events/new?day=2027-08-04', form);
    expect(world.did).toHaveLength(1);
    expect(world.did[0]?.[1]).toMatchObject({ kind: 'programme', visibility: 'team', teams });
    expect(led.to).toBe('/calendar?day=2027-08-04&done=event.add');
  });

  test('tells nobody unless the tick is there', async () => {
    await post(NewEventPage, '/admin/events/new', NEW);
    expect(world.did.map(([name]) => name)).toEqual(['add']);
    world.did = [];
    const led = await post(NewEventPage, '/admin/events/new', [...NEW, ['tell', 'yes']]);
    expect(world.did.map(([name]) => name)).toEqual(['add', 'tell']);
    expect(led.to).toContain('done=event.told');
  });

  test('asks before words that name a team still a secret are saved, and keeps what was typed', async () => {
    world.secrets = [{ kind: 'team', name: 'Livada Veche' }];
    const asked = await post(
      NewEventPage,
      '/admin/events/new',
      NEW.map(([name, value]) => [name, name === 'title.en' ? 'Supper in Livada Veche' : value]),
    );
    expect(world.did).toEqual([]);
    expect(asked.to).toBeUndefined();
    const question = sheetOf(asked.body);
    expect(wordsOf(question)).toContain('This names a team that is still a secret: Livada Veche');
    expect(hidden(question)).toEqual(
      expect.arrayContaining(['title.en=Supper in Livada Veche', 'startsOn=2027-07-15']),
    );
    await post(NewEventPage, '/admin/events/new', [...NEW, ['confirm', 'yes']]);
    expect(world.did.map(([name]) => name)).toEqual(['add']);
  });

  test('that is refused is drawn again as it was typed, each field at fault named', async () => {
    const { status, body } = await post(
      NewEventPage,
      '/admin/events/new',
      NEW.map(([name, value]) => [
        name,
        name === 'title.en' ? '' : name === 'endTime' ? '18:00' : value,
      ]),
    );
    expect(world.did).toEqual([]);
    expect(status).toBe(422);
    const sheet = sheetOf(body);
    expect(wordsOf(sheet)).toContain('Title: write it in English');
    expect(linksOf(sheet)).toEqual(expect.arrayContaining(['#new-title-en', '#new-endTime']));
    expect(sheet).toMatch(/<input[^>]*name="startTime"[^>]*value="19:00"/);
    expect(sheet).toMatch(/<input[^>]*id="new-title-en"[^>]*aria-invalid="true"/);
  });

  test('that is not there says so over the calendar, with its status', async () => {
    const { status, body } = await calendar(`?event=${BOARD.id}`);
    expect(status).toBe(404);
    expect(wordsOf(body)).toContain('This event was not found');
    expect(body).toContain('oc-grid');
    expect(sheetOf(body)).toBe('');
  });

  test('keeps what may be done with it behind a question of its own', async () => {
    open(MEETING);
    const { body } = await calendar(`?event=${MEETING.id}`);
    const sheet = sheetOf(body);
    const acts = [...sheet.matchAll(/<button\b[^>]*value="(event\.[a-zA-Z]+)"/g)].map(
      ([, act]) => act,
    );
    expect(acts).toEqual(['event.save']);
    expect(linksOf(sheet).filter((link) => link.includes('ask='))).toEqual([
      `/calendar?month=2027-07&event=${MEETING.id}&ask=cancel`,
      `/calendar?month=2027-07&event=${MEETING.id}&ask=remove`,
    ]);
    open(OFF);
    const off = sheetOf((await calendar(`?event=${OFF.id}`)).body);
    expect(linksOf(off).filter((link) => link.includes('ask='))).toEqual([
      `/calendar?month=2027-07&event=${OFF.id}&ask=restore`,
      `/calendar?month=2027-07&event=${OFF.id}&ask=remove`,
    ]);
  });
});

describe('the question before an event is cancelled, brought back or removed', () => {
  test('offers "Tell them now" with the first two and not with a removal, which tells nobody', async () => {
    const offers = async (event: EventRow, ask: string): Promise<[string[], boolean]> => {
      open(event);
      const question = sheetOf((await calendar(`?event=${event.id}&ask=${ask}`)).body);
      return [
        hidden(question).filter((field) => field.startsWith('action=')),
        /<input\b[^>]*name="tell"/.test(question),
      ];
    };
    expect(await offers(MEETING, 'cancel')).toEqual([['action=event.cancel'], true]);
    expect(await offers(OFF, 'restore')).toEqual([['action=event.restore'], true]);
    expect(await offers(MEETING, 'remove')).toEqual([['action=event.remove'], false]);
  });

  test('is asked of a post that comes without its answer, and nothing is done before', async () => {
    open(MEETING);
    const path = `/admin/events/${MEETING.id}`;
    const form: Form = [
      ['action', 'event.remove'],
      ['expected', '4'],
    ];
    const asked = await post(EventPage, path, form, { event: MEETING.id });
    expect(world.did).toEqual([]);
    expect(wordsOf(sheetOf(asked.body))).toContain('Remove “Team meeting”?');
    const led = await post(EventPage, path, [...form, ['confirm', 'yes']], { event: MEETING.id });
    expect(world.did).toEqual([['remove', { id: MEETING.id, expected: 4 }]]);
    expect(led.to).toBe('/calendar?done=event.remove');
  });

  test('is none that does not fit the event', async () => {
    open(MEETING);
    const { body } = await calendar(`?event=${MEETING.id}&ask=restore`);
    expect(sheetOf(body)).toContain('value="event.save"');
  });

  test('tells the subscribers of a public event that has not begun, once', async () => {
    open(BOARD);
    expect(linksOf(sheetOf((await calendar(`?event=${BOARD.id}`)).body))).toContain(
      `/calendar?month=2027-07&event=${BOARD.id}&ask=newsletter`,
    );
    open(BOARD, { state: 'sent', sentAt: new Date('2027-07-05T08:00:00Z'), recipients: 40 });
    const told = sheetOf((await calendar(`?event=${BOARD.id}&ask=newsletter`)).body);
    expect(told).not.toContain('ask=newsletter');
    expect(wordsOf(told)).toContain('to 40 subscribers');
    open(LIVADA_MEETS);
    expect(sheetOf((await calendar(`?event=${LIVADA_MEETS.id}`)).body)).not.toContain('newsletter');
  });
});

describe('an event the reader sees and does not keep', () => {
  const evening = seenEvent({
    ...BOARD,
    id: '5eed0007-0000-4000-8000-000000000050',
    title: { en: 'Open evening' },
    description: { en: 'Bring a friend.' },
    place: 'Community Hall',
  });

  test('is in the month and in the list, and is not moved', async () => {
    world.calendar = calendarOf([CALL, evening]);
    const { body } = await calendar();
    const day = cell(body, '2027-07-12');
    expect(wordsOf(day)).toContain('Open evening');
    expect(day).not.toContain('data-drag=');
    expect(cell(body, '2027-07-14')).toContain('data-drag=');
    expect(elementOf(body, 'div', 'oc-list')).toContain(`id="event-${evening.id}"`);
  });

  test('opens a sheet that says it and offers nothing to change', async () => {
    world.calendar = calendarOf([CALL, evening]);
    const { body, status } = await calendar(`?event=${evening.id}`);
    expect(status).toBe(200);
    const sheet = sheetOf(body);
    for (const said of ['Open evening', 'Monday 12 July', '20:00 to 21:30', 'Bring a friend.']) {
      expect(wordsOf(sheet)).toContain(said);
    }
    expect(sheet).not.toMatch(/<form|ask=/);
    // One that is not in their calendar either is not there.
    world.calendar = calendarOf([CALL]);
    expect((await calendar(`?event=${evening.id}`)).status).toBe(404);
  });
});

describe('what the form offers', () => {
  const ALL = {
    ...CHOICES,
    regions: [{ id: PLACES.regionA, name: { en: 'Coast' } }, ...CHOICES.regions],
  };

  test('is within the reach of whoever keeps the events', () => {
    const region = choicesOf(actorNamed('regional coordinator of region A'), ALL);
    expect(region.audiences).toEqual(['region', 'public']);
    expect(region.regions.map(({ id }) => id)).toEqual([PLACES.regionA]);
    const other = { ...ALL, seasons: [...ALL.seasons, { ...ALL.seasons[0], id: PLACES.seasonB }] };
    const season = choicesOf(actorNamed('coordinator of season A'), other as typeof ALL);
    expect(season.seasons.map(({ id }) => id)).toEqual([PLACES.seasonA]);
    // The control: whoever keeps them all is offered it all.
    expect(choicesOf(actorNamed('director'), other as typeof ALL)).toEqual({
      ...other,
      audiences: ['season', 'team', 'region', 'role', 'public'],
    });
  });

  test('is a new one for the people of the region, from whoever keeps those of a region alone', async () => {
    const given = choicesOf(actorNamed('regional coordinator of region A'), ALL);
    world.calendar = calendarOf(EVENTS, { choices: given });
    // On a day of the mission too, whose programme is not theirs to write.
    const { body } = await calendar(`?day=${CAMP_DAY}&add=event`);
    const sheet = sheetOf(body);
    expect(sheet).toMatch(/<input[^>]*value="region"[^>]*checked/);
    expect(sheet).toMatch(new RegExp(`<option value="${PLACES.regionA}" selected`));
    expect(sheet).toMatch(/<input[^>]*value="meeting"[^>]*checked/);
    for (const refused of ['season', 'team', 'role', 'programme']) {
      expect(sheet, refused).not.toMatch(new RegExp(`type="radio"[^>]*value="${refused}"`));
    }
  });
});

describe('a season that is over', () => {
  test('is looked at and not changed', async () => {
    const over = [{ ...CAL_SEASONS[0], state: 'archived' }];
    const month = await calendar('', { seasons: over });
    expect(month.body).not.toContain('add=event');
    expect(month.body).not.toContain('data-drag=');
    expect(month.body).not.toContain('data-drop=');
    expect(month.body).not.toContain('value="task.state"');
    const day = sheetOf((await calendar(`?day=${CAMP_DAY}`, { seasons: over })).body);
    expect(wordsOf(day)).toContain('Breakfast');
    expect(day).not.toContain('take=yes');
    world.opened = {
      event: recordOf(MEETING, { archived: true }),
      choices: CHOICES,
      notice: null,
    };
    const sheet = sheetOf((await calendar(`?event=${MEETING.id}`, { seasons: over })).body);
    expect(wordsOf(sheet)).toContain('Sunday 18 July');
    expect(sheet).not.toMatch(/<form|ask=/);
    // Nor by the address of a question.
    const asked = await calendar(`?event=${MEETING.id}&ask=remove`, { seasons: over });
    expect(sheetOf(asked.body)).not.toContain('<form');
  });
});

describe('the addresses of before', () => {
  test('lead on in one step, with the language, the season and what they name', async () => {
    const led = async (page: unknown, path: string, params = {}): Promise<string | undefined> =>
      (await draw(page, path, { params, pattern: '/admin/events' })).to;
    expect(await led(EventsPage, '/admin/events?lang=ro')).toBe('/calendar?lang=ro');
    expect(await led(NewEventPage, '/admin/events/new?day=2027-08-04')).toBe(
      '/calendar?day=2027-08-04&add=event#event-new',
    );
    expect(
      await led(EventPage, `/admin/events/${CALL.id}?done=event.save`, { event: CALL.id }),
    ).toBe(`/calendar?event=${CALL.id}&done=event.save`);
  });
});

describe("the day of a leader's own team", () => {
  const REGIONAL: Someone = {
    persona: 'regional coordinator of region A',
    given: 'Ioana',
    family: 'Exemplu',
  };
  const TEAM = {
    id: LIVADA.id,
    name: LIVADA.name,
    season: THIS_YEAR.id,
    seasonName: THIS_YEAR.name,
    timeZone: 'Europe/Bucharest',
    startsOn: '2027-08-02',
    endsOn: '2027-08-13',
  };
  const [breakfast, prayer, workshops, swim] = [
    teamHour(20, { en: 'Breakfast' }, ['08:00', '08:45'], 'all'),
    teamHour(21, { en: 'Morning prayer' }, ['09:15', '09:45'], 'changed', {
      instead: { title: { en: 'Morning prayer' }, startTime: '09:00' },
    }),
    teamHour(22, { en: 'Workshops' }, ['10:00', '12:00'], 'changed', {
      cancelled: true,
      instead: { title: { en: 'Workshops' }, startTime: '10:00' },
    }),
    teamHour(24, { en: 'Swim in the lake' }, ['16:00', '18:00'], 'own'),
  ] as const;
  const PATH = '/calendar/programme';
  const dayOf = (teams: unknown[] = [TEAM]): void => {
    world.who = LEADER;
    world.day = {
      teams,
      team: teams[0],
      day: CAMP_DAY,
      today: CAMP_DAY,
      hours: teams.length === 0 ? [] : [breakfast, prayer, workshops, swim],
    };
  };
  const drawDay = (query = '', form?: Form): Promise<Drawn> =>
    draw(ProgrammePage, `${PATH}${query}`, {
      pattern: PATH,
      ...(form === undefined ? {} : { form }),
    });

  test('says of each thing whether it is the others’ too', async () => {
    dayOf();
    const { body } = await drawDay();
    const rows = [...body.matchAll(/<a class="oc-row[\s\S]*?<\/a>/g)].map(([row]) => wordsOf(row));
    expect(rows).toEqual([
      '08:00 Breakfast 08:00 to 08:45',
      '09:15 Morning prayer 09:15 to 09:45 Changed for your team',
      '10:00 Workshops 10:00 to 12:00 Without your team',
      '16:00 Swim in the lake 16:00 to 18:00 Only for your team',
    ]);
  });

  test('names the season of a team only for somebody who leads in several', async () => {
    const second = { ...TEAM, id: MOARA.id, name: MOARA.name };
    dayOf([TEAM, second]);
    const alike = wordsOf((await drawDay()).body);
    expect(alike).toContain('Livada Veche Moara de Jos');
    dayOf([TEAM, { ...second, season: PLACES.seasonB, seasonName: { en: 'Example Camps 2026' } }]);
    expect(wordsOf((await drawDay()).body)).toContain(
      'Livada Veche, Example Camps 2027 Moara de Jos, Example Camps 2026',
    );
  });

  test('changes a thing of the others for this team alone', async () => {
    dayOf();
    const sheet = sheetOf((await drawDay(`?hour=${breakfast.id}`)).body);
    expect(sheet).toContain('value="hour.save"');
    expect(sheet).toContain('value="hour.out"');
    // Whom it is for is the office's to say, and nobody is told from here.
    expect(sheet).not.toMatch(/name="(?:visibility|team|season|tell|kind)"/);
    const led = await drawDay('', [
      ['action', 'hour.out'],
      ['hour', breakfast.id],
      ['expected', '2'],
    ]);
    expect(world.did).toEqual([['hour.out', { team: LIVADA.id, id: breakfast.id, expected: 2 }]]);
    expect(led.to).toBe(`${PATH}?team=${LIVADA.id}&day=${CAMP_DAY}&done=hour.out`);
  });

  test('asks before one of the team’s own is removed, and not before one is like the others’ again', async () => {
    dayOf();
    const back = (id: string): Form => [
      ['action', 'hour.back'],
      ['hour', id],
      ['expected', '2'],
    ];
    const asked = await drawDay('', back(swim.id));
    expect(world.did).toEqual([]);
    expect(wordsOf(sheetOf(asked.body))).toContain('Remove “Swim in the lake”?');
    await drawDay('', back(prayer.id));
    expect(world.did).toEqual([['hour.back', { team: LIVADA.id, id: prayer.id, expected: 2 }]]);
  });

  test('has nothing to change before a team is open, and does not say why', async () => {
    dayOf([]);
    const { body, status } = await drawDay();
    expect(status).toBe(200);
    expect(wordsOf(body)).toContain('Nothing to change yet');
    expect(body).not.toContain('add=event');
    expect(wordsOf(body)).not.toMatch(/secret|open|Livada/i);
    const refused = await drawDay('', [
      ['action', 'hour.add'],
      ['title.en', 'Supper'],
      ['startTime', '19:00'],
    ]);
    expect(refused.status).toBe(404);
    expect(world.did).toEqual([]);
  });

  test('is written in for the team the page was drawn for, or not at all', async () => {
    const other = { ...TEAM, id: MOARA.id, name: MOARA.name };
    const added: Form = [
      ['action', 'hour.add'],
      ['title.en', 'Supper'],
      ['startTime', '19:00'],
    ];
    dayOf([TEAM, other]);
    // Every form and link of the page names its team.
    const { body } = await drawDay(`?team=${TEAM.id}&hour=${swim.id}`);
    const posts = [...body.matchAll(/<form method="post" action="([^"]*)"/g)].map(([, to]) => to);
    expect(posts.length).toBeGreaterThan(0);
    for (const to of posts) expect(to).toContain(`team=${TEAM.id}`);
    // The team of a page that was open too long is not theirs any more, and the first of the others takes nothing of it.
    const strange = await drawDay(`?team=${PODUL.id}`, added);
    expect([strange.status, world.did]).toEqual([404, []]);
    // With several, a post that names none is of none.
    expect((await drawDay('', added)).status).toBe(404);
    expect(world.did).toEqual([]);
    await drawDay(`?team=${TEAM.id}`, added);
    expect(world.did).toMatchObject([['hour.add', { team: TEAM.id }]]);
  });

  test('leads whoever keeps the events of its season to the calendar, and nobody else', async () => {
    dayOf();
    world.who = DIRECTOR;
    expect((await drawDay(`?day=${CAMP_DAY}`)).to).toBe(`/calendar?day=${CAMP_DAY}`);
    // Whoever keeps the events of a region reaches no programme there: their team's day is changed here.
    world.who = REGIONAL;
    expect((await drawDay(`?day=${CAMP_DAY}`)).to).toBeUndefined();
    // One who leads no team that is open has nothing here.
    dayOf([]);
    world.who = REGIONAL;
    expect((await drawDay()).to).toBe('/calendar');
  });
});

test('a programme with nothing standing in it is no entry of its day', async () => {
  const gone = hourOf(60, { en: 'Games' }, '2027-08-05', ['10:00', '11:00'], { cancelled: true });
  world.calendar = calendarOf([...EVENTS, gone]);
  const { body } = await calendar('?month=2027-08');
  expect(cell(body, '2027-08-05')).not.toContain('Programme');
});
