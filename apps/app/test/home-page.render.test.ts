// Today, the portal's first page (apps/app/src/pages/home.astro; docs/slices/P1-22.md, 3.11): what it is before camp,
// at camp and for somebody who waits; that it draws one orange thing; that a day without events has no hours; the tick
// of a task; and what of the season's asks follows the person's own application (docs/slices/P2-02.md, choice 11;
// docs/slices/P2-15.md). The page is drawn with the container API; the reads of the person, of the seasons, of what
// waits and of the day are stand-ins. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { DashboardSeason } from '@platform/apply/portal/dashboard';
import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';
import type { OwnEvent } from '@platform/season/events/portal';
import { TaskError } from '@platform/season/tasks/errors';
import type { TaskCard } from '@platform/season/tasks/tasks';
import type { OwnTeam, RosterEntry } from '@platform/season/teams/portal';

import { applicantRequest, asOwn } from '../src/applicant.ts';
import type { HomePage } from '../src/components/portal/load.ts';
import {
  type CampDay,
  loadCampDay,
  loadHeld,
  NO_CAMP,
  type TodaySeason,
} from '../src/components/portal/today.ts';
import { loadWaiting, type Waiting } from '../src/components/portal/waiting.ts';
import { ownTaskWrite } from '../src/components/sync/actions.ts';
import type { StepBack } from '../src/door.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import HomePageFile from '../src/pages/home.astro';
import { portalPerson } from '../src/portal/person.ts';
import { loadSettings } from '../src/settings.ts';

vi.mock('../src/applicant.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, applicantRequest: vi.fn(), asOwn: vi.fn() };
});
vi.mock('../src/components/portal/waiting.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadWaiting: vi.fn() };
});
vi.mock('../src/components/portal/today.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadCampDay: vi.fn(), loadHeld: vi.fn() };
});
vi.mock('../src/components/sync/actions.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, ownTaskWrite: vi.fn() };
});
vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, portalPerson: vi.fn() };
});
vi.mock('../src/portal/actor.ts', () => ({ portalActor: () => Promise.resolve(undefined) }));

const APP_ORIGIN = 'https://app.example.org';
const CHAT_ORIGIN = 'https://chat.example.org';
const t = translator('en');

const settings = loadSettings({
  APP_ORIGIN,
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN: 'https://example.org',
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  ORG_NAME: 'Example Mission',
});

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: Date.now(),
  handle: 'example_reader',
  verifiedEmail: undefined,
  authenticatedAt: Date.now(),
  acr: undefined,
  amr: [],
};

const APPLIED: DashboardSeason = {
  application: 'application-a',
  season: 'season-a',
  seasonSlug: 'example-season',
  seasonName: { en: 'Example Season' },
  status: 'accepted',
  next: 'accepted',
  inMission: false,
  daysLeft: 82,
  startsAt: '2027-08-02T06:00:00.000Z',
  timeZone: 'Europe/Bucharest',
  dates: [{ date: 'trainingDay', day: '2027-07-10' }],
  guardian: null,
};
const SENT: DashboardSeason = { ...APPLIED, status: 'submitted', next: 'sent' };

/** The same season as Today counts it, for the application of `applied`. */
const todayOf = (applied: DashboardSeason, over: Partial<TodaySeason> = {}): TodaySeason => ({
  id: applied.season,
  slug: applied.seasonSlug,
  name: applied.seasonName,
  state: 'preparation',
  timeZone: applied.timeZone,
  trainingDay: '2027-07-10',
  trainingHour: '10:00',
  trainingVenue: 'Example Hall',
  startsOn: '2027-08-02',
  endsOn: '2027-08-13',
  evaluationDay: '2027-08-28',
  answersOn: '2027-06-10',
  travelDueOn: null,
  contributionDueOn: null,
  application: { next: applied.next, sentOn: '2026-11-12' },
  today: '2027-05-12',
  daysLeft: applied.daysLeft,
  team: null,
  ...over,
});
/** The season on the third day of its camp. */
const CAMP: Partial<TodaySeason> = { state: 'in_mission', today: '2027-08-04', daysLeft: null };
const TEAM = { id: PLACES.teamA, name: 'Example Village', place: 'Example Village', leads: true };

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
/** The rules not read, and a packing list of six things. */
const WAITING: Waiting = {
  ...NOTHING,
  rules: 'unread',
  checklists: [
    {
      id: 'season-a',
      slug: 'example-season',
      name: { en: 'Example Season' },
      state: 'preparation',
      startsOn: '2027-08-02',
      items: 6,
      ticked: 0,
    },
  ],
};

const event = (id: string, hours: number, place: string): OwnEvent => ({
  id,
  kind: 'meeting',
  visibility: 'season',
  title: { en: `Event ${id}` },
  description: null,
  place,
  startsAt: new Date(Date.now() + hours * 3_600_000),
  endsAt: new Date(Date.now() + (hours + 1) * 3_600_000),
  allDay: false,
  timeZone: 'Europe/Bucharest',
  cancelled: false,
  seasonName: null,
  regionName: null,
});
const task = (id: string, over: Partial<TaskCard> = {}): TaskCard => ({
  id,
  team: PLACES.teamA,
  teamName: 'Example Village',
  season: 'season-a',
  title: `Task ${id}`,
  dueOn: '2027-08-04',
  state: 'todo',
  version: 3,
  overdue: false,
  dueToday: true,
  assignees: [],
  namesPeople: true,
  checks: { done: 0, all: 0 },
  mine: true,
  attachment: false,
  ...over,
});
const roster = (name: string, works: RosterEntry['function'], own: boolean): RosterEntry => ({
  person: `person-${name}`,
  givenName: name,
  familyName: 'Example',
  function: works,
  email: null,
  phone: null,
  own,
});
const announcement = (
  id: string,
  createdAt: Date,
): HomePage['dashboard']['announcements'][number] => ({
  id,
  season: 'season-a',
  seasonSlug: 'example-season',
  seasonName: { en: 'Example Season' },
  title: { en: `Title ${id}` },
  body: { en: `Words ${id}` },
  createdAt,
  emailed: false,
});

function persona(name: string): Actor {
  const found = PERSONAS.find((each) => each.name === name);
  const actor = found === undefined ? undefined : actorOf(found);
  if (actor === undefined) throw new Error(`No persona ${name}`);
  return actor;
}
const LEADER = persona('team leader of team A');

interface Shown {
  applied?: DashboardSeason | undefined;
  season?: Partial<TodaySeason>;
  waiting?: Partial<Waiting>;
  camp?: Partial<CampDay>;
  announcements?: HomePage['dashboard']['announcements'];
  /** The person leads team A and may enter its expenses. */
  leads?: boolean;
  /** Who the session is, in place of the leader or of nobody. */
  as?: Actor;
  /** The chat's service is there. */
  chat?: boolean;
  /** What holds a role of staff back, as the door says it. */
  step?: StepBack;
  path?: string;
  /** A post of this form in place of a read. */
  form?: Record<string, string>;
}

/** A form as the browser posts it, with its length, which the page asks for. */
function postOf(form: Record<string, string>): RequestInit {
  const body = new URLSearchParams(form).toString();
  return {
    method: 'POST',
    body,
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'content-length': String(body.length),
    },
  };
}

interface Drawn {
  status: number;
  html: string;
  seeOther: string | undefined;
}

/** Today as a person of an application at `applied` opens it. */
async function open(shown: Shown): Promise<Drawn> {
  const { applied, season, camp, announcements = [], leads = false, form } = shown;
  const actor = shown.as ?? (leads ? LEADER : undefined);
  const home: HomePage & { today: TodaySeason[] } = {
    dashboard: { seasons: applied === undefined ? [] : [applied], earlier: 0, announcements },
    past: [],
    actor,
    panel: false,
    today: applied === undefined ? [] : [todayOf(applied, season)],
  };
  vi.mocked(asOwn).mockResolvedValue(home);
  vi.mocked(loadWaiting).mockResolvedValue({ ...NOTHING, ...shown.waiting });
  vi.mocked(loadCampDay).mockResolvedValue({ ...NO_CAMP, ...camp });
  vi.mocked(portalPerson).mockResolvedValue({
    name: { given: 'Nadia', family: 'Example' },
    roles: actor,
    team: leads,
    leads: leads ? [PLACES.teamA] : [],
  });
  const locals: App.Locals = {
    settings: shown.chat === true ? { ...settings, chatOrigin: CHAT_ORIGIN } : settings,
    requestId: 'example-request-id',
    access: { session: SESSION, person: 'person-example', actor, decision: undefined },
    services: () => ({ pool: {} }) as unknown as AppServices,
    ...(shown.step === undefined ? {} : { stepBack: shown.step }),
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(HomePageFile, {
    request: new Request(
      new URL(shown.path ?? '/home?lang=en', APP_ORIGIN),
      form === undefined ? {} : postOf(form),
    ),
    locals,
    partial: false,
  });
  return { status: response.status, html: await response.text(), seeOther: locals.seeOther };
}

const titleOf = (html: string): string =>
  (/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? '').replace(/<[^>]+>/g, '').trim();
/** What the page draws in the colour that says "do this": its primary buttons, and the camera while it is not quiet. */
function orangeOf(html: string): number {
  const buttons = html.match(/pk-button--primary/g)?.length ?? 0;
  const camera = html.includes('class="pe-drop"') && html.includes('fi-pick--button') ? 1 : 0;
  return buttons + camera;
}

beforeEach(() => {
  vi.stubEnv('CHAT_SERVICE_SECRET', 'example-chat-service-secret-of-this-test-0001');
  vi.mocked(applicantRequest).mockResolvedValue({
    session: SESSION,
    person: 'person-example',
    email: undefined,
    locale: 'en',
    t,
  });
  vi.mocked(loadHeld).mockResolvedValue([]);
});

describe('before camp', () => {
  test('the title is the days left, and the season is drawn as a line beside what there is to do', async () => {
    const page = await open({ applied: APPLIED, waiting: WAITING });
    expect(page.status).toBe(200);
    expect(titleOf(page.html)).toBe(t('home.countdown.sentence.other', { count: '82' }));
    expect(page.html).toContain(t('portal.today.things.other', { count: '2' }));
    expect(page.html).toContain('pe-sea--high');
    expect(page.html).toContain('10:00, Example Hall');
    expect(page.html).toContain('href="/trip/example-season?lang=en"');
    // The season is the line, and no card says it again.
    expect(page.html).not.toContain('pe-season-link');
  });

  test('a date of the calendar is next in the calendar and none of the things to do', async () => {
    const page = await open({
      applied: APPLIED,
      waiting: { ...WAITING, events: [event('ahead', 100, 'Example Hall')] },
    });
    expect(page.html).toContain(t('portal.today.things.other', { count: '2' }));
    expect(page.html.indexOf('Event ahead')).toBeGreaterThan(
      page.html.indexOf(`>${t('portal.trip.next')}`.trim()),
    );
  });

  test('the eve of the mission is one day still, with its number and its sea', async () => {
    const page = await open({ applied: APPLIED, season: { today: '2027-08-01', daysLeft: 0 } });
    expect(titleOf(page.html)).toBe(t('home.countdown.sentence.one', { count: '1' }));
    expect(page.html).toContain('pe-sea--high');
  });

  test('with nothing to do it says so, with the next day that counts', async () => {
    const page = await open({ applied: APPLIED });
    expect(page.html).toContain(t('portal.today.nothing.training', { date: '10 July' }));
    const later = await open({ applied: APPLIED, season: { today: '2027-07-11' } });
    expect(later.html).toContain(t('portal.today.nothing.mission', { date: '2 August' }));
  });
});

describe('one orange thing', () => {
  test('the first thing to do has it before camp, and the camera is quiet beside it', async () => {
    const page = await open({
      applied: APPLIED,
      waiting: WAITING,
      season: { team: TEAM },
      leads: true,
    });
    expect(page.html).toContain('pe-drop--quiet');
    expect(orangeOf(page.html)).toBe(1);
  });

  test('the camera has it when there is nothing to do, and at camp', async () => {
    const free = await open({ applied: APPLIED, season: { team: TEAM }, leads: true });
    expect(free.html).not.toContain('pe-drop--quiet');
    expect(orangeOf(free.html)).toBe(1);
    const camp = await open({
      applied: APPLIED,
      season: { ...CAMP, team: TEAM },
      waiting: { ...WAITING, mine: [task('today')], tasks: [task('today')] },
      leads: true,
    });
    expect(camp.html).not.toContain('pe-drop--quiet');
    expect(orangeOf(camp.html)).toBe(1);
  });

  test('a guardian asked for has it, over the rules to read', async () => {
    const page = await open({
      applied: { ...SENT, guardian: 'again' },
      waiting: WAITING,
    });
    expect(titleOf(page.html)).toBe(t('portal.today.guardian'));
    expect(page.html).toContain('#guardian');
    // The title says it, so no row of the things to do says it again.
    expect(page.html).not.toContain(t('portal.waiting.guardian'));
    expect(page.html).toContain(t('checklists.rules.open'));
    expect(orangeOf(page.html)).toBe(1);
  });

  test('an account with nothing at all has the way to the seasons', async () => {
    const page = await open({});
    expect(page.html).toContain(t('applicationPage.own.empty'));
    expect(orangeOf(page.html)).toBe(1);
  });
});

describe('at camp', () => {
  test('the title is the weekday, with the day of how many under it', async () => {
    const page = await open({ applied: APPLIED, season: CAMP });
    expect(titleOf(page.html)).toMatch(/^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day$/);
    expect(page.html).toContain(t('portal.today.day', { date: '4 August', day: '3', days: '12' }));
    expect(page.html).not.toContain('pe-sea');
  });

  test('without an event of today no hours are drawn, and the team is there in their place', async () => {
    const team: OwnTeam = {
      team: PLACES.teamA,
      season: {
        id: 'season-a',
        slug: 'example-season',
        name: { en: 'Example Season' },
        state: 'in_mission',
      },
      name: 'Example Village',
      location: { name: 'Example Village', place: null },
      albumUrl: null,
      expectedChildren: null,
      ageGroups: [],
      function: 'leader',
      leaderWaits: false,
      secret: false,
      numbers: null,
      roster: [roster('Iris', 'assistant_leader', false), roster('Nadia', 'leader', true)],
    };
    const page = await open({ applied: APPLIED, season: CAMP, camp: { team } });
    expect(page.html).not.toContain(t('portal.today.hours'));
    const list = /<ul[^>]*aria-labelledby="home-team"[\s\S]*?<\/ul>/.exec(page.html)?.[0] ?? '';
    expect(list).toContain('Iris Example');
    // The reader is not in the list of their own team.
    expect(list).not.toContain('Nadia');
  });

  test('the events of today are its hours, and are not said again as next in the calendar', async () => {
    const now = event('games', -0.5, 'School yard');
    const page = await open({
      applied: APPLIED,
      season: CAMP,
      camp: { hours: [now] },
      waiting: { events: [now, event('ahead', 100, 'Example Hall')] },
    });
    expect(page.html).toContain(t('portal.today.hours'));
    expect(page.html.match(/Event games/g)).toHaveLength(1);
    expect(page.html).toContain('School yard');
    expect(page.html).toContain('Event ahead');
  });

  test("the leader's late work names who has it, with the way to write to them where there is a chat", async () => {
    const late = task('late', {
      mine: false,
      overdue: true,
      dueToday: false,
      dueOn: '2027-08-01',
      assignees: [
        {
          person: 'person-iris',
          givenName: 'Iris',
          familyName: 'Example',
          function: 'assistant_leader',
        },
      ],
    });
    const page = await open({
      applied: APPLIED,
      season: { ...CAMP, team: TEAM },
      camp: { late: [late] },
      leads: true,
    });
    expect(page.html).toContain(t('portal.today.late.other', { count: '3' }));
    expect(page.html).toContain('Iris');
    expect(page.html).toContain(t('tasks.new.title'));
    // No chat service is set up here.
    expect(page.html).not.toContain('pe-write');
    const shown = {
      applied: APPLIED,
      season: { ...CAMP, team: TEAM },
      camp: { late: [late] },
      chat: true,
    };
    expect((await open({ ...shown, leads: true })).html).toContain('pe-write');
    // The bar has no chat for somebody whose roles do not open it, and neither has the line.
    expect((await open({ ...shown, as: persona('applicant of season A') })).html).not.toContain(
      'pe-write',
    );
  });

  test('the way to a new task is there for whoever may make one, a leader or not', async () => {
    const drawn = async (as: Actor, leads: boolean) =>
      (await open({ applied: APPLIED, season: { ...CAMP, team: { ...TEAM, leads } }, as })).html;
    const wayOn = t('tasks.new.title');
    expect(await drawn(persona('assistant leader of team A'), false)).toContain(wayOn);
    // The function of a leader without the role, as while the role is not given yet, opens no page of new tasks.
    expect(await drawn(persona('missionary of season A'), true)).not.toContain(wayOn);
    // A role of another team is none of this one.
    const elsewhere: Actor = {
      ...LEADER,
      assignments: LEADER.assignments.map((each) => ({
        ...each,
        scope: { type: 'team', id: PLACES.teamB, season: PLACES.seasonB },
      })),
    };
    expect(await drawn(elsewhere, true)).not.toContain(wayOn);
  });

  test('of many tasks six are drawn, and the others open under "See all"', async () => {
    const mine = Array.from({ length: 30 }, (_, index) => task(`mine-${String(index)}`));
    const page = await open({ applied: APPLIED, season: CAMP, waiting: { mine } });
    const [before = '', folded = ''] = page.html.split('<details class="pe-fold"');
    expect(before.match(/data-write=/g)).toHaveLength(6);
    expect(folded).toContain(t('portal.waiting.seeAll', { count: '30' }));
    expect(folded.match(/data-write=/g)).toHaveLength(24);
  });

  test('the announcement of today stands over the day, and one of another day is news', async () => {
    const page = await open({
      applied: APPLIED,
      season: CAMP,
      announcements: [
        { ...announcement('elsewhere', new Date('2027-08-04T09:00:00Z')), season: 'season-b' },
        announcement('new', new Date('2027-08-04T06:00:00Z')),
        announcement('old', new Date('2027-07-25T06:00:00Z')),
      ],
    });
    const news = page.html.indexOf('home-news');
    expect(page.html.indexOf('id="announcement-new"')).toBeGreaterThan(0);
    expect(page.html.indexOf('id="announcement-new"')).toBeLessThan(news);
    expect(page.html.indexOf('id="announcement-old"')).toBeGreaterThan(news);
    // The word of another season the person is in is news, though it is the newest of all.
    expect(page.html.indexOf('id="announcement-elsewhere"')).toBeGreaterThan(news);
    const without = await open({
      applied: APPLIED,
      season: CAMP,
      announcements: [announcement('old', new Date('2027-07-25T06:00:00Z'))],
    });
    expect(without.html).not.toContain('pe-word');
  });

  test('a task of today is ticked here, and the answer comes back with the line that takes it back', async () => {
    const mine = [task('5eed0001-0000-4000-8000-000000000001')];
    const drawn = await open({ applied: APPLIED, season: CAMP, waiting: { mine, tasks: mine } });
    const form = /<form[^>]*data-write[\s\S]*?<\/form>/.exec(drawn.html)?.[0] ?? '';
    expect(form).toContain('action="/home?lang=en"');
    expect(form).toContain('value="task.state"');

    const id = mine[0]?.id ?? '';
    const sent = { action: 'task.state', task: id, expected: '3', state: 'done', from: 'todo' };
    vi.mocked(ownTaskWrite).mockResolvedValueOnce({ done: 'task.state', task: id });
    const answer = await open({ applied: APPLIED, season: CAMP, form: sent });
    expect(answer.seeOther).toBe(`/home?done=task.state&task=${id}&from=todo&lang=en`);
    expect(answer.html).not.toContain('<h1');

    const done = [task(id, { state: 'done', version: 4, dueToday: false })];
    const back = await open({
      applied: APPLIED,
      season: CAMP,
      waiting: { mine: done },
      path: answer.seeOther ?? '',
    });
    expect(back.html).toContain(t('tasks.done.marked', { title: `Task ${id}` }));
    expect(back.html).toMatch(/name="expected" value="4"/);
    expect(back.html).toMatch(/name="state" value="todo"/);
    // The way back names its person, as every form a device may keep: without it the write would never be sent.
    const undo = /<form[^>]*pk-done-undo[\s\S]*?<\/form>/.exec(back.html)?.[0] ?? '';
    expect(undo).toMatch(/name="sync_owner" value="person-example"/);
    expect(undo).toMatch(/name="sync_label" value="[^"]*Task /);
  });

  test('a tick that is refused draws the day again with the reason, and leads nowhere', async () => {
    const mine = [task('5eed0001-0000-4000-8000-000000000001')];
    vi.mocked(ownTaskWrite).mockRejectedValueOnce(new TaskError('stale'));
    const page = await open({
      applied: APPLIED,
      season: CAMP,
      waiting: { mine },
      form: { action: 'task.state', task: mine[0]?.id ?? '', expected: '2', state: 'done' },
    });
    expect(page.status).toBe(409);
    expect(page.seeOther).toBeUndefined();
    expect(page.html).toMatch(/role="alert"/);
    expect(page.html).toContain(t('tasks.refused.stale'));
    expect(page.html).toContain('data-write');
  });
});

describe('waiting for an answer', () => {
  test('says where the application is and by when the answer comes, with the steps and no place of the bar', async () => {
    const page = await open({ applied: SENT, waiting: WAITING });
    expect(titleOf(page.html)).toBe(t('portal.next.sent'));
    expect(page.html).toContain(t('portal.today.answerBy', { date: '10 June' }));
    expect(page.html).toContain('pe-sea--low');
    expect(page.html).toContain('href="/apply/example-season?lang=en"');
    // A season that promises no day says no day.
    const open_ = await open({ applied: SENT, season: { answersOn: null } });
    expect(open_.html).toContain(t('portal.today.answer'));
  });

  test('before the acceptance the rules are asked for, and no packing list', async () => {
    const page = await open({ applied: SENT, waiting: WAITING });
    expect(page.html).toContain(t('checklists.rules.open'));
    expect(page.html).not.toContain('/checklists?season=season-a');
    // From the acceptance on the list is there, on its one page with its season chosen.
    const accepted = await open({ applied: APPLIED, waiting: WAITING });
    expect(accepted.html).toContain('/checklists?season=season-a');
    expect(accepted.html).toContain(t('checklists.rules.open'));
  });
});

describe('a person without a season of today', () => {
  test('a draft and a decision that is no place are cards', async () => {
    const draft = await open({ applied: { ...APPLIED, status: 'draft', next: 'send' } });
    expect(titleOf(draft.html)).toBe(t('portal.page.home'));
    expect(draft.html).toContain('pe-season-link');
    expect(draft.html).toContain(t('portal.home.continue'));
    expect(orangeOf(draft.html)).toBe(1);
  });

  // Whoever has a part in the office is drawn the office's Today at the same address (src/door.ts), so this page leads
  // to none of it. It says in one line what holds a role back after the question of the door was put off.
  test('a role the second step holds back is one line that leads to the step, and nothing leads to the office', async () => {
    const mainOf = (html: string): string => /<main[\s\S]*<\/main>/.exec(html)?.[0] ?? '';
    const missing = mainOf((await open({ applied: APPLIED, step: 'missing' })).html);
    expect(missing).toContain(t('portal.waiting.step'));
    expect(missing).toMatch(
      /href="\/account\/second-factor\?returnTo=%2F(?:&#38;|&amp;|&)lang=en"/,
    );
    const unknown = mainOf((await open({ applied: APPLIED, step: 'unknown' })).html);
    expect(unknown).toContain(t('door.step.unknown'));
    expect(unknown).not.toContain(t('portal.waiting.step'));
    const none = mainOf((await open({ applied: APPLIED })).html);
    for (const said of [t('portal.waiting.step'), t('door.step.unknown')]) {
      expect(none).not.toContain(said);
    }
    for (const html of [missing, unknown, none]) expect(html).not.toContain('"/admin');
  });
});
