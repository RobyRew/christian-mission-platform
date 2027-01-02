// Today of a person (apps/app/src/pages/home.astro; docs/slices/P1-23.md, section 7; docs/slices/P1-22.md, 3.11): what it is
// at each stage of a season, from the application over the days before camp, camp and just back to between two seasons;
// that it draws one orange thing; that a day without events has no hours; the tick of a task; and that nothing is said
// without its row. The page is drawn with the container API; the reads of the person, of the seasons, of what waits and
// of the day are stand-ins. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { DashboardSeason } from '@platform/apply/portal/dashboard';
import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';
import type { OwnEvent } from '@platform/season/events/portal';
import { TaskError } from '@platform/season/tasks/errors';
import type { TaskCard } from '@platform/season/tasks/tasks';
import type { TeamDays } from '@platform/season/teams/day';
import type { OwnTeam, RosterEntry } from '@platform/season/teams/portal';

import { applicantRequest, asOwn } from '../src/applicant.ts';
import { type After, loadAfter } from '../src/components/application/after.ts';
import { loadOwnStatus } from '../src/components/application/load.ts';
import { loadEvening } from '../src/components/leader/load.ts';
import { type BeforeCamp, loadBefore } from '../src/components/portal/before.ts';
import type { HomePage } from '../src/components/portal/load.ts';
import { ownDoor } from '../src/components/reveal/own-doors.ts';
import {
  type CampDay,
  type KeptAnswers,
  loadCampDay,
  loadHeld,
  NO_CAMP,
  type TodaySeason,
} from '../src/components/portal/today.ts';
import { loadWaiting, type Waiting } from '../src/components/portal/waiting.ts';
import { ownTaskWrite } from '../src/components/sync/actions.ts';
import { loadOwnTeams } from '../src/components/teams/load.ts';
import type { StepBack } from '../src/door.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import HomePageFile from '../src/pages/home.astro';
import { type FrameSeason, ownFrame } from '../src/panel/season.ts';
import { portalPerson } from '../src/portal/person.ts';
import { loadSettings } from '../src/settings.ts';

import { aContext, anOwn, anOwnPage, aPool, aSeason } from './support/own-status.ts';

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
vi.mock('../src/components/portal/before.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadBefore: vi.fn() };
});
vi.mock('../src/components/application/after.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadAfter: vi.fn() };
});
vi.mock('../src/components/application/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadOwnStatus: vi.fn() };
});
vi.mock('../src/components/leader/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadEvening: vi.fn() };
});
vi.mock('../src/components/teams/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadOwnTeams: vi.fn() };
});
vi.mock('../src/components/reveal/own-doors.ts', () => ({ ownDoor: vi.fn() }));
vi.mock('../src/panel/season.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, ownFrame: vi.fn() };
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
  name: { ...applied.seasonName, en: applied.seasonName['en'] ?? applied.seasonSlug },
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
  season: 'season-a',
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
  teams: [],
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

const OWN_TEAM: OwnTeam = {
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
const NO_BEFORE: BeforeCamp = {
  came: false,
  last: undefined,
  team: undefined,
  toldAt: undefined,
  events: [],
  hours: [],
  shirt: undefined,
};
/** A season as the frame knows it. */
const framed = (id: string, year: number, over: Partial<FrameSeason> = {}): FrameSeason =>
  ({
    id,
    slug: `summer-${String(year)}`,
    name: { en: `Summer ${String(year)}` },
    state: 'archived',
    featured: false,
    time_zone: 'Europe/Bucharest',
    colour: 'green',
    today: '2027-11-10',
    days: {
      registration_opens_on: `${String(year)}-02-01`,
      registration_closes_on: `${String(year)}-05-31`,
      training_day: null,
      starts_on: `${String(year)}-08-02`,
      ends_on: `${String(year)}-08-13`,
      evaluation_day: null,
    },
    ...over,
  }) as unknown as FrameSeason;

interface Shown {
  applied?: DashboardSeason | undefined;
  season?: Partial<TodaySeason>;
  waiting?: Partial<Waiting>;
  camp?: Partial<CampDay>;
  before?: Partial<BeforeCamp>;
  after?: After;
  /** The years of the person, the season that comes, and what their last answers hold. */
  years?: FrameSeason[];
  next?: FrameSeason;
  kept?: KeptAnswers;
  teams?: OwnTeam[];
  announcements?: HomePage['dashboard']['announcements'];
  /** The person leads team A and may enter its expenses. */
  leads?: boolean;
  /** Who the session is, in place of the leader or of nobody. */
  as?: Actor;
  /** The notes of the leader's team, and the day that may be written of. */
  evening?: TeamDays;
  /** The chat's service is there. */
  chat?: boolean;
  /** What holds a role of staff back, as the door says it. */
  step?: StepBack;
  path?: string;
  /** A post of this form in place of a read. */
  form?: Record<string, string>;
}

/** Travel that was not given. */
const TRAVEL = {
  season: 'season-a',
  seasonName: { en: 'Example Season' },
  seasonSlug: 'example-season',
  travel: null,
  contribution: { state: 'pending', expected: null, note: null },
} as unknown as Waiting['travel'][number];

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
  const home: HomePage & { today: TodaySeason[]; kept: KeptAnswers | undefined } = {
    dashboard: { seasons: applied === undefined ? [] : [applied], earlier: 0, announcements },
    past: [],
    actor,
    panel: false,
    today: applied === undefined ? [] : [todayOf(applied, season)],
    kept: shown.kept,
  };
  vi.mocked(asOwn).mockResolvedValue(home);
  vi.mocked(loadWaiting).mockResolvedValue({ ...NOTHING, ...shown.waiting });
  vi.mocked(loadCampDay).mockResolvedValue({ ...NO_CAMP, ...camp });
  vi.mocked(loadBefore).mockResolvedValue({ ...NO_BEFORE, ...shown.before });
  vi.mocked(loadAfter).mockResolvedValue(shown.after ?? { thanks: null, voice: undefined });
  vi.mocked(loadOwnTeams).mockResolvedValue(shown.teams ?? []);
  vi.mocked(loadEvening).mockResolvedValue(shown.evening ?? { open: null, notes: [] });
  vi.mocked(ownFrame).mockResolvedValue({
    standing: undefined,
    season: undefined,
    seasons: [],
    years: shown.years ?? [],
    next: shown.next,
  });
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
  vi.mocked(loadBefore).mockReset();
  vi.mocked(loadEvening).mockReset();
  vi.mocked(loadCampDay).mockReset();
  vi.stubEnv('CHAT_SERVICE_SECRET', 'example-chat-service-secret-of-this-test-0001');
  vi.mocked(applicantRequest).mockResolvedValue({
    session: SESSION,
    person: 'person-example',
    email: undefined,
    locale: 'en',
    t,
  });
  vi.mocked(loadHeld).mockReset();
  vi.mocked(loadHeld).mockResolvedValue([]);
  vi.mocked(loadOwnStatus).mockReset();
  vi.mocked(loadOwnStatus).mockResolvedValue(undefined);
  vi.mocked(ownDoor).mockReset();
  vi.mocked(ownDoor).mockResolvedValue(undefined);
});

describe('before camp', () => {
  test('is the days to go over the sea of the season, and the first thing asked as its one card', async () => {
    const page = await open({
      applied: APPLIED,
      waiting: { ...WAITING, travel: [TRAVEL] },
      season: { travelDueOn: '2027-07-01' },
    });
    expect(page.status).toBe(200);
    expect(titleOf(page.html)).toBe(t('home.countdown.sentence.other', { count: '82' }));
    expect(page.html).toContain('Example Season, 2');
    expect(page.html).toContain(t('applicationPage.second.travel'));
    expect(page.html).toContain('By 1 July');
    expect(page.html).toContain('href="/travel/example-season?lang=en"');
    // The others are rows under it, each to its place in My trip.
    expect(page.html.indexOf('home-waiting')).toBeGreaterThan(page.html.indexOf('home-first'));
    expect(page.html).toMatch(/href="\/trip\/example-season\?lang=en#rules"/);
    expect(page.html).toMatch(/href="\/trip\/example-season\?lang=en#bring"/);
    expect(orangeOf(page.html)).toBe(1);
    // The season is the page, and no card says it again.
    expect(page.html).not.toContain('pe-season-link');
  });

  test('the days ahead lead to their place in My trip, and none of them is a thing to do', async () => {
    const page = await open({
      applied: APPLIED,
      before: { events: [event('ahead', 100, 'Example Hall')] },
      season: { today: new Date().toISOString().slice(0, 10), startsOn: null, trainingDay: null },
    });
    expect(page.html).toMatch(/href="\/trip\/example-season\?lang=en#event-ahead"/);
    expect(page.html).not.toContain('home-first');
    expect(page.html).not.toContain('home-waiting');
  });

  test('the eve of the mission is one day still, with its number', async () => {
    const page = await open({ applied: APPLIED, season: { today: '2027-08-01', daysLeft: 0 } });
    expect(titleOf(page.html)).toBe(t('home.countdown.sentence.one', { count: '1' }));
  });

  test('a day at camp by the hour is for a first camp, and only from a programme', async () => {
    const hours = [event('one', 1, 'Yard'), event('two', 2, 'Yard'), event('three', 3, 'Yard')];
    const first = await open({ applied: APPLIED, before: { hours } });
    expect(first.html).toContain(t('portal.today.firstCamp'));
    expect(first.html).toContain('Event two');
    // Somebody who came before knows it: the page says where they were instead.
    const again = await open({
      applied: APPLIED,
      before: { hours, came: true, last: { place: 'Livada Veche', year: '2026' } },
    });
    expect(again.html).not.toContain(t('portal.today.firstCamp'));
    expect(again.html).toContain(
      t('portal.today.cameBefore', { place: 'Livada Veche', year: '2026' }),
    );
    expect((await open({ applied: APPLIED })).html).not.toContain(t('portal.today.firstCamp'));
  });

  test('that they were there "too" is said of the village of an open team alone, never while it is a secret', async () => {
    const last = { place: 'Example Village', year: '2026' };
    const too = t('portal.today.cameToo', last);
    const before = t('portal.today.cameBefore', last);
    const line = async (more: Parameters<typeof open>[0]) => {
      const { html } = await open({ applied: APPLIED, ...more });
      return [too, before].filter((each) => html.includes(each));
    };
    expect(await line({ before: { came: true, last } })).toEqual([before]);
    expect(await line({ before: { came: true, last, team: OWN_TEAM } })).toEqual([too]);
    const elsewhere = { ...OWN_TEAM, location: { ...OWN_TEAM.location, name: 'Other Village' } };
    expect(await line({ before: { came: true, last, team: elsewhere } })).toEqual([before]);
  });

  test('what is given already is a few ticks, and with nothing left to do they are the page', async () => {
    const trip = {
      ...TRAVEL,
      contribution: { state: 'paid', expected: null, note: null },
      travel: { arrivalOn: '2027-07-30', arrivalTime: '22:10' },
    } as unknown as Waiting['travel'][number];
    const given = { trips: [trip], rules: undefined, lists: [] };
    const some = await open({ applied: APPLIED, waiting: { ...WAITING, given } });
    expect(some.html).toContain(t('portal.today.have.given'));
    expect(some.html).toContain(t('portal.today.have.arrive', { when: '30 July, 22:10' }));
    expect(some.html).toContain(t('portal.today.restReady'));
    const all = await open({ applied: APPLIED, waiting: { given } });
    expect(all.html).toContain(t('portal.today.allReady'));
    expect(all.html).not.toContain(t('portal.today.restReady'));
  });

  test('the team is drawn once it is open to them, and its door while it is a secret', async () => {
    const secret = { id: 'season-a', state: 'closed', opensAt: null, slug: 'example-season' };
    vi.mocked(ownDoor).mockResolvedValue({
      ...secret,
      now: new Date(),
      timeZone: 'Europe/Bucharest',
    } as unknown as Awaited<ReturnType<typeof ownDoor>>);
    const closed = await open({ applied: APPLIED });
    expect(closed.html).toContain(t('reveal.secret'));
    expect(closed.html).not.toContain('Example Village');
    const opened = await open({
      applied: APPLIED,
      season: { team: { ...TEAM, leads: false } },
      before: { team: OWN_TEAM },
    });
    expect(opened.html).toContain('Example Village');
    expect(opened.html).not.toContain(t('reveal.secret'));
    expect(opened.html).toMatch(/href="\/team\?season=example-season&(?:amp;|#38;)?lang=en"/);
  });

  test('of a larger team two rows of faces are drawn, the person among them, and how many more there are', async () => {
    const mates = Array.from({ length: 20 }, (_, i) =>
      roster(`Mate ${String(i)}`, 'helper', false),
    );
    const large = { ...OWN_TEAM, roster: [...mates, roster('Nadia', 'helper', true)] };
    const text = (await open({ applied: APPLIED, before: { team: large } })).html;
    const faces = text.slice(text.indexOf('class="pe-faces"')).split('</ul>')[0] ?? '';
    expect(faces.match(/<li/gu)).toHaveLength(16);
    expect(faces).toContain('Mate 13');
    expect(faces).not.toContain('Mate 14');
    expect(faces).toContain(`>${t('portal.today.you')}<`);
    expect(faces).toContain('>+6<');
    // A team of two rows is drawn whole.
    const whole = (
      await open({
        applied: APPLIED,
        before: { team: { ...OWN_TEAM, roster: mates.slice(0, 16) } },
      })
    ).html;
    expect(whole).toContain('Mate 15');
    expect(whole).not.toContain('>+');
  });

  test('once the hour has come the team is the first line of the page, over what is asked', async () => {
    const doorOf = (state: string): Awaited<ReturnType<typeof ownDoor>> =>
      ({
        id: 'season-a',
        state,
        opensAt: null,
        slug: 'example-season',
        now: new Date(),
        timeZone: 'Europe/Bucharest',
      }) as unknown as Awaited<ReturnType<typeof ownDoor>>;
    const asked = { applied: APPLIED, waiting: WAITING };
    vi.mocked(ownDoor).mockResolvedValue(doorOf('ready'));
    const { html } = await open(asked);
    expect(html.split(t('reveal.ready'))).toHaveLength(2);
    expect(html.indexOf(t('reveal.ready'))).toBeLessThan(html.indexOf('id="home-first"'));
    // The control: while it is a secret it stands beside, under what is asked.
    vi.mocked(ownDoor).mockResolvedValue(doorOf('closed'));
    const closed = (await open(asked)).html;
    expect(closed.indexOf(t('reveal.secret'))).toBeGreaterThan(closed.indexOf('id="home-first"'));
    // On the first day of the camp whoever has not opened theirs reads it too.
    vi.mocked(ownDoor).mockResolvedValue(doorOf('ready'));
    expect((await open({ applied: APPLIED, season: CAMP })).html).toContain(t('reveal.ready'));
  });

  test('the day the teams are told stands among the days ahead, or as a line where they have no room for it', async () => {
    const toldAt = new Date('2027-07-20T17:00:00Z');
    vi.mocked(ownDoor).mockResolvedValue({
      id: 'season-a',
      state: 'closed',
      opensAt: toldAt,
      slug: 'example-season',
      now: new Date('2027-07-01T17:00:00Z'),
      timeZone: 'Europe/Bucharest',
    } as unknown as Awaited<ReturnType<typeof ownDoor>>);
    const day = await open({ applied: APPLIED, before: { toldAt } });
    expect(day.html).toContain(t('portal.today.teamTold'));
    expect(day.html).not.toContain(t('reveal.secret'));
    const events = [2, 3, 4, 5].map((date) => ({
      id: `event-${String(date)}`,
      kind: 'meeting',
      title: { en: `Example meeting ${String(date)}` },
      startsAt: new Date(`2027-07-0${String(date)}T17:00:00Z`),
      endsAt: new Date(`2027-07-0${String(date)}T18:00:00Z`),
      timeZone: 'Europe/Bucharest',
      allDay: false,
      place: null,
    })) as unknown as BeforeCamp['events'];
    const full = await open({ applied: APPLIED, before: { toldAt, events } });
    expect(full.html).not.toContain(t('portal.today.teamTold'));
    expect(full.html).toContain(t('reveal.secret'));
  });

  test('somebody made a leader reads that first, with the step that gives them their pages', async () => {
    const role = {
      id: 'role-a',
      role: 'team_leader',
      scope: { type: 'team', name: { en: 'Example Village' } },
    } as unknown as Waiting['roles'][number];
    const page = await open({ applied: APPLIED, waiting: { ...WAITING, roles: [role] } });
    expect(page.html).toContain(t('portal.today.leader'));
    expect(page.html).toContain(t('door.step.act'));
    expect(page.html).toContain('href="/account/second-factor?');
    expect(orangeOf(page.html)).toBe(1);
    // The door may have asked for the same step: it is said once.
    const asked = await open({
      applied: APPLIED,
      waiting: { ...WAITING, roles: [role] },
      step: 'missing',
    });
    expect(asked.html.match(/href="\/account\/second-factor\?/g)).toHaveLength(1);
    // The control: a role of the office is the step alone, and names nobody a leader.
    const office = {
      ...role,
      role: 'coordinator',
      scope: { type: 'org' },
    } as unknown as typeof role;
    expect((await open({ applied: APPLIED, waiting: { roles: [office] } })).html).not.toContain(
      t('portal.today.leader'),
    );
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

  test('an account with nothing at all has the way to the seasons, and no season is made up', async () => {
    const page = await open({});
    expect(page.html).toContain(t('applicationPage.own.empty'));
    expect(page.html).toContain('href="/apply?lang=en"');
    expect(titleOf(page.html)).toBe(t('app.between.title'));
  });
});

describe('at camp', () => {
  test('the title is the weekday, with the day of how many under it, and nothing on the sky but them', async () => {
    const page = await open({ applied: APPLIED, season: CAMP });
    expect(titleOf(page.html)).toMatch(/^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day$/);
    expect(page.html).toContain(t('portal.today.day', { date: '4 August', day: '3', days: '12' }));
  });

  test('in the evening a leader is asked how it was, first and as the one orange thing, until it is sent', async () => {
    const { html: day } = await open({ applied: APPLIED, season: { ...CAMP, team: TEAM } });
    expect(day).not.toContain('id="team-day"');

    const shown = {
      applied: APPLIED,
      season: { ...CAMP, team: TEAM },
      camp: { hours: [event('songs', 3, 'The yard')] },
      leads: true,
    };
    const asked = await open({ ...shown, evening: { open: '2027-08-04', notes: [] } });
    expect(asked.html).toContain('id="team-day"');
    expect(asked.html).toMatch(/name="back" value="today"/);
    expect(asked.html).toContain('action="/team/day?lang=en"');
    expect(asked.html.indexOf('id="team-day"')).toBeLessThan(asked.html.indexOf('Event songs'));
    expect(orangeOf(asked.html)).toBe(1);
    // The control: the camera has it by day, and again once the note is sent.
    expect(asked.html).toContain('class="pe-drop pe-drop--quiet"');
    const note = {
      day: '2027-08-04',
      mood: 'good',
      words: 'Forty-one came.',
      version: 1,
      at: new Date('2027-08-04T17:14:00Z'),
    } as const;
    const sent = await open({ ...shown, evening: { open: '2027-08-04', notes: [note] } });
    expect(sent.html).toContain('Forty-one came.');
    expect(sent.html).toContain('class="pe-drop"');
    expect(orangeOf(sent.html)).toBe(1);
  });

  test('nobody else is asked for the note, and nothing of it is read', async () => {
    const evening = { open: '2027-08-04', notes: [] };
    const member = { ...CAMP, team: { ...TEAM, leads: false } };
    const { html } = await open({ applied: APPLIED, season: member, evening });
    expect(html).not.toContain('id="team-day"');
    expect((await open({ applied: APPLIED, season: { team: TEAM }, evening })).html).not.toContain(
      'id="team-day"',
    );
    expect(loadEvening).not.toHaveBeenCalled();
  });

  test('without an event of today no hours are drawn', async () => {
    const page = await open({ applied: APPLIED, season: CAMP, camp: { team: OWN_TEAM } });
    expect(page.html).not.toContain(t('portal.today.hours'));
    expect(page.html).toContain(t('portal.today.tasks'));
  });

  test('the events of today are its hours, the place and the end with the one that is on', async () => {
    const page = await open({
      applied: APPLIED,
      season: CAMP,
      camp: { hours: [event('games', -0.5, 'School yard'), event('songs', 3, 'The yard')] },
    });
    expect(page.html).toContain(t('portal.today.hours'));
    expect(page.html.match(/Event games/g)).toHaveLength(1);
    expect(page.html).toMatch(/School yard, until \d\d:\d\d/);
    expect(page.html).toContain('The yard');
  });

  test('from the fourth hour on what is behind is one line that opens', async () => {
    const hours = [-9, -7, -5, -3, -0.5].map((at, index) =>
      event(`hour-${String(index)}`, at, 'The yard'),
    );
    const page = await open({ applied: APPLIED, season: CAMP, camp: { hours } });
    const folded = /<details class="pe-behind"[\s\S]*?<\/details>/.exec(page.html)?.[0] ?? '';
    expect(folded).toContain(t('portal.today.behind.other', { count: '4' }));
    expect(folded).toContain('Event hour-0');
    expect(folded).not.toContain('Event hour-4');
    expect(page.html).toContain('Event hour-4');
  });

  test('whom to call is whoever leads their team, by the number the team was given; a leader calls nobody orange', async () => {
    const leader = { ...roster('Radu', 'leader', false), phone: '+40700000001' };
    const team = {
      ...OWN_TEAM,
      function: 'helper' as const,
      roster: [leader, roster('Nadia', 'helper', true)],
    };
    const page = await open({ applied: APPLIED, season: CAMP, camp: { team } });
    expect(page.html).toContain('href="tel:+40700000001"');
    expect(page.html).toContain(t('teams.portal.call', { name: 'Radu' }));
    expect(orangeOf(page.html)).toBe(1);
    const silent = { ...team, roster: [{ ...leader, phone: null }] };
    expect(
      (await open({ applied: APPLIED, season: CAMP, camp: { team: silent } })).html,
    ).not.toContain('href="tel:');
  });

  test('a leader reads the cash they hold, with the way to the money of their team', async () => {
    vi.mocked(loadHeld).mockResolvedValue([
      { currency: 'MDL', handedMinor: 200_000, leftMinor: 164_000, spentMinor: 36_000 },
    ] as unknown as Awaited<ReturnType<typeof loadHeld>>);
    const page = await open({ applied: APPLIED, season: { ...CAMP, team: TEAM }, leads: true });
    expect(page.html).toContain(t('portal.today.cash'));
    expect(page.html).toMatch(/1,640/);
    const member = await open({ applied: APPLIED, season: CAMP });
    expect(member.html).not.toContain(t('portal.today.cash'));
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
    expect(page.html).toContain(t('portal.today.lateTeam'));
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

describe('while they do not go', () => {
  const asStatus = (status: 'submitted' | 'declined') => {
    const season = aSeason({ slug: 'example-season', name: { en: 'Example Season' } });
    vi.mocked(loadOwnStatus).mockResolvedValue({
      context: aContext({ season, pool: aPool(season, undefined) }),
      page: anOwnPage(anOwn({ status })),
      account: { state: 'none' },
    } as unknown as Awaited<ReturnType<typeof loadOwnStatus>>);
  };

  test('Today is their application itself, and asks for nothing of the trip', async () => {
    asStatus('submitted');
    const page = await open({ applied: SENT, waiting: WAITING });
    expect(titleOf(page.html)).toBe(t('applicationPage.state.sent'));
    expect(page.html).not.toContain(t('checklists.rules.open'));
    expect(page.html).not.toContain('#bring');
    expect(loadBefore).not.toHaveBeenCalled();
    // From the acceptance on both are asked for, in My trip.
    const accepted = await open({ applied: APPLIED, waiting: WAITING });
    expect(accepted.html).toContain('#rules');
    expect(accepted.html).toContain('#bring');
  });

  test('what waits otherwise stands under it, the parent’s consent not among it: the page has its card', async () => {
    asStatus('submitted');
    const survey = {
      survey: { id: 'survey-a', title: { en: 'Example questions' }, closesOn: null },
    } as unknown as Waiting['surveys'][number];
    const page = await open({
      applied: { ...SENT, guardian: 'again' },
      waiting: { surveys: [survey] },
    });
    expect(page.html).toContain('Example questions');
    expect(page.html).not.toContain(t('portal.waiting.guardian'));
  });

  test('an application that could not be read is a card that leads to it', async () => {
    const page = await open({ applied: { ...APPLIED, status: 'draft', next: 'send' } });
    expect(titleOf(page.html)).toBe(t('portal.page.home'));
    expect(page.html).toContain('pe-season-link');
    expect(page.html).toContain(t('portal.home.continue'));
  });
});

describe('just back', () => {
  test('is the thank-you, their own words and the day everybody looks back', async () => {
    const after = {
      thanks: { title: { en: 'Two weeks to keep' }, body: { en: 'Many songs.' } },
      voice: { season: { id: 'season-a' }, testimonial: null, guardianConsent: false },
    } as unknown as After;
    const page = await open({
      applied: APPLIED,
      season: { state: 'thanks', today: '2027-08-15', daysLeft: null },
      after,
      waiting: WAITING,
    });
    expect(titleOf(page.html)).toContain('Nadia');
    expect(page.html).toContain('Two weeks to keep');
    expect(page.html).toContain('<textarea');
    expect(loadCampDay).not.toHaveBeenCalled();
  });

  test('the morning after the last day a leader still has its note, and their own words are asked for after it', async () => {
    const after = {
      thanks: { title: { en: 'Two weeks to keep' }, body: { en: 'Many songs.' } },
      voice: { season: { id: 'season-a' }, testimonial: null, guardianConsent: false },
    } as unknown as After;
    const shown = {
      applied: APPLIED,
      season: { state: 'thanks', today: '2027-08-14', daysLeft: null, team: TEAM } as const,
      after,
    };
    const asked = await open({ ...shown, evening: { open: '2027-08-13', notes: [] } });
    expect(asked.html).toContain('id="team-day"');
    expect(asked.html).toContain('Two weeks to keep');
    expect(asked.html).not.toContain('own-voice');
    expect(orangeOf(asked.html)).toBe(1);
    // The control: by day the note is closed, and their own words are asked for.
    const day = await open(shown);
    expect(day.html).not.toContain('id="team-day"');
    expect(day.html).toContain('<textarea');
  });
});

describe('between two seasons', () => {
  const years = [
    framed('season-27', 2027, { colour: 'orange' }),
    framed('season-26', 2026, { colour: 'green' }),
  ];
  const teams = [
    {
      ...OWN_TEAM,
      function: 'helper' as const,
      season: { ...OWN_TEAM.season, id: 'season-27', slug: 'summer-2027' },
    },
  ];
  const kept: KeptAnswers = { year: '2027', helps: ['songs', 'crafts'], size: 'm' };

  test('says that there is none, the day the next opens, and the years in their own colours', async () => {
    const next = framed('season-28', 2028, { state: 'announced', colour: 'blue' });
    const page = await open({ years, teams, next, kept });
    expect(titleOf(page.html)).toBe(t('app.between.title'));
    expect(page.html).toContain(
      t('portal.today.opens', { season: 'Summer 2028', day: '1 February' }),
    );
    expect(page.html).toContain(t('portal.today.kept', { year: '2027' }));
    expect(page.html).toContain('Crafts, music, T-shirt M');
    expect(page.html).not.toContain(t('portal.today.keptFrom', { day: '1 February' }));
    for (const colour of ['orange', 'green']) {
      expect(page.html).toContain(`data-season="${colour}"`);
    }
    expect(page.html).toContain('Example Village');
    expect(page.html).toMatch(/href="\/team\?season=summer-2027&(?:amp;|#38;)?lang=en"/);
    // Nobody can apply yet, so nothing asks for it.
    expect(page.html).not.toContain('href="/apply');
    expect(orangeOf(page.html)).toBe(0);
    // Answers that say neither how they help nor a T-shirt are kept all the same, and may be sent on a day.
    const bare = await open({ years, teams, next, kept: { year: '2027', helps: [], size: null } });
    expect(bare.html).toContain(t('portal.today.keptFrom', { day: '1 February' }));
  });

  test('a year says that the person led the team, or whom they helped to lead it', async () => {
    const as = (works: OwnTeam['function']) => [{ ...teams[0], function: works } as OwnTeam];
    const helped = t('portal.today.youHelped', { name: 'Nadia' });
    const assistant = (await open({ years, teams: as('assistant_leader') })).html;
    expect(assistant).toContain(helped);
    expect(assistant).not.toContain(t('portal.today.youLed'));
    expect((await open({ years, teams: as('leader') })).html).toContain(t('portal.today.youLed'));
    // The control: whoever was of the team and led nothing.
    const helper = (await open({ years, teams })).html;
    expect(helper).not.toContain(helped);
    expect(helper).not.toContain(t('portal.today.youLed'));
  });

  test('once the next one takes applications, Come again leads to its application', async () => {
    const next = framed('season-28', 2028, { state: 'registration_open' });
    const again = await open({ years, teams, next, kept });
    expect(titleOf(again.html)).toBe('Summer 2028');
    expect(again.html).toContain('href="/apply/summer-2028?lang=en"');
    expect(again.html).toContain(t('portal.today.again', { year: '2028' }));
    expect(orangeOf(again.html)).toBe(1);
    // Somebody who sent nothing before has no answers kept, and is asked to apply.
    const first = await open({ next });
    expect(first.html).toContain(t('applicationPage.own.apply'));
    expect(first.html).not.toContain(t('portal.today.kept', { year: '2027' }));
  });
});

describe('a role that is held back', () => {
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
