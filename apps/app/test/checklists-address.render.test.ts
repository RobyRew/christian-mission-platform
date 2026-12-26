// The addresses what to bring and the rules had before My trip was one page (src/pages/checklists; docs/slices/P2-06.md;
// docs/slices/P1-23.md, section 4). Opened by whoever goes they lead there in one step, and by whoever goes with no season
// they hold the same two parts. The address of one season is what a tick posts to and what a device keeps
// (docs/slices/P3-06.md; docs/slices/P1-22.md, 3.12): its copy says no name, number or sum, and is stored only when it is
// answered 200. The pages are drawn with the container API; what they read and write are stand-ins. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';
import { ChecklistError } from '@platform/season/checklists/errors';
import type { OwnChecklist } from '@platform/season/checklists/own';

import { acknowledge, tick } from '../src/components/checklists/actions.ts';
import {
  loadChecklists,
  loadRules,
  loadSeasonChecklist,
  type RulesPage,
} from '../src/components/checklists/load.ts';
import {
  type KeptTripParts,
  loadKeptTrip,
  loadTripSeasons,
  type TripSeason,
} from '../src/components/trip-steps/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import SeasonPage from '../src/pages/checklists/[season].astro';
import ListsPage from '../src/pages/checklists/index.astro';
import RulesPageFile from '../src/pages/checklists/rules.astro';
import { loadSettings } from '../src/settings.ts';

vi.mock('../src/components/checklists/actions.ts', () => ({ tick: vi.fn(), acknowledge: vi.fn() }));
vi.mock('../src/components/checklists/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    loadSeasonChecklist: vi.fn(),
    loadChecklists: vi.fn(),
    loadRules: vi.fn(),
  };
});
vi.mock('../src/components/trip-steps/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadTripSeasons: vi.fn(), loadKeptTrip: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
const SEASON = '5eed0002-0000-4000-8000-000000000001';
const ITEM = 'iexamplebr1';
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

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return actor;
}

const ACTOR = persona('missionary of season A');

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: Date.now(),
  handle: 'example_reader',
  verifiedEmail: undefined,
  authenticatedAt: Date.now(),
  acr: undefined,
  amr: [],
};

const PAGE: OwnChecklist = {
  season: {
    id: SEASON,
    slug: 'example-season',
    name: { en: 'Example Season' },
    state: 'in_mission',
  },
  own: { rules: null, acknowledgedAt: null, earlierAt: null },
  cards: [
    {
      id: 'bexample002-1',
      tone: 'bring',
      title: 'Pack',
      titleLang: undefined,
      items: [{ key: ITEM, text: 'A water bottle', lang: undefined }],
    },
  ],
  ticked: [],
} as unknown as OwnChecklist;

const RULES: RulesPage = {
  own: {
    rules: { id: 'revision-c', number: 3, publishedAt: new Date('2027-05-20'), blocks: [] },
    acknowledgedAt: null,
    earlierAt: null,
  },
  parts: [
    {
      type: 'card',
      card: {
        id: 'bexample003-1',
        tone: 'do',
        title: 'We always',
        titleLang: undefined,
        items: [{ key: 'iexamplebr3', text: 'Stay in pairs', lang: undefined }],
      },
    },
  ],
  values: undefined,
};
const TRIP = {
  id: SEASON,
  slug: 'example-season',
  name: { en: 'Example Season' },
  timeZone: 'Europe/Chisinau',
  state: 'preparation',
  trainingDay: null,
  startsOn: '2027-08-02',
  endsOn: '2027-08-13',
  evaluationDay: null,
  travelDueOn: null,
  contributionDueOn: null,
  application: { next: 'accepted', sentOn: '2026-11-05' },
  today: '2027-06-17',
  daysLeft: 46,
  team: null,
} as TripSeason;
const KEPT: KeptTripParts = {
  list: PAGE,
  rules: RULES,
  dates: [
    {
      id: '5ca1e000-0000-4000-8000-0000000000e1',
      season: SEASON,
      kind: 'meeting',
      visibility: 'season',
      title: { en: 'Example Evening' },
      description: { en: 'Ask Pavel on +40700000001.' },
      place: 'Example Hall',
      startsAt: new Date(Date.now() + 86_400_000),
      endsAt: new Date(Date.now() + 90_000_000),
      allDay: false,
      timeZone: 'Europe/Chisinau',
      cancelled: false,
      seasonName: { en: 'Example Season' },
      regionName: null,
    } as unknown as KeptTripParts['dates'][number],
  ],
  days: TRIP,
};

type Page = Parameters<AstroContainer['renderToResponse']>[0];

async function open(
  address: string,
  init: RequestInit = {},
  page: Page = SeasonPage,
): Promise<{ status: number; html: string; seeOther: string | undefined }> {
  const locals: App.Locals = {
    settings,
    requestId: 'example-request-id',
    access: { session: SESSION, person: ACTOR.person, actor: ACTOR, decision: undefined },
    services: () => ({ pool: {} }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request: new Request(new URL(address, APP_ORIGIN), init),
    params: page === SeasonPage ? { season: SEASON } : {},
    locals,
    partial: false,
  });
  return { status: response.status, html: await response.text(), seeOther: locals.seeOther };
}

const ADDRESS = `/checklists/${SEASON}`;
const OPENED = { headers: { 'sec-fetch-mode': 'navigate' } };
const READ_BY_THE_WORKER = { headers: { 'sec-fetch-mode': 'cors' } };

function post(body: Record<string, string>, address = `${ADDRESS}?lang=en`, page?: Page) {
  const text = new URLSearchParams(body).toString();
  return open(
    address,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': String(text.length),
        'sec-fetch-mode': 'navigate',
      },
      body: text,
    },
    page,
  );
}
const titleOf = (html: string) => /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1]?.trim();
const goes = () => vi.mocked(loadTripSeasons).mockResolvedValue([TRIP]);

beforeEach(() => {
  vi.mocked(tick).mockReset();
  vi.mocked(acknowledge).mockReset();
  vi.mocked(loadSeasonChecklist).mockReset();
  vi.mocked(loadSeasonChecklist).mockResolvedValue(PAGE);
  vi.mocked(loadKeptTrip).mockReset();
  vi.mocked(loadKeptTrip).mockResolvedValue(KEPT);
  vi.mocked(loadRules).mockReset();
  vi.mocked(loadRules).mockResolvedValue(RULES);
  vi.mocked(loadChecklists).mockReset();
  vi.mocked(loadChecklists).mockResolvedValue({
    own: RULES.own,
    seasons: [
      {
        ...PAGE.season,
        id: 'archived-season',
        state: 'archived',
        startsOn: null,
        items: 1,
        ticked: 0,
      },
      { ...PAGE.season, startsOn: null, items: 1, ticked: 0 },
    ],
  });
  vi.mocked(loadTripSeasons).mockReset();
  vi.mocked(loadTripSeasons).mockResolvedValue([]);
});

describe('/checklists/[season]', () => {
  test('opened by whoever goes, leads to what to bring in My trip', async () => {
    goes();
    const opened = await open(`${ADDRESS}?lang=ro`, OPENED);
    expect(opened.seeOther).toBe('/trip/example-season?lang=ro#bring');
    expect(loadSeasonChecklist).not.toHaveBeenCalled();
  });

  test('opened by whoever goes with no season, leads to the page of the lists with it chosen', async () => {
    const opened = await open(`${ADDRESS}?lang=ro`, OPENED);
    expect(opened.seeOther).toBe(`/checklists?season=${SEASON}&lang=ro#bring`);
  });

  test('whoever waits for an answer goes with no season yet: they are led to the page of the lists too', async () => {
    vi.mocked(loadTripSeasons).mockResolvedValue([
      { ...TRIP, application: { next: 'sent', sentOn: '2026-11-05' } },
    ]);
    expect((await open(ADDRESS, OPENED)).seeOther).toBe(`/checklists?season=${SEASON}#bring`);
    expect((await open('/checklists', {}, ListsPage)).seeOther).toBeUndefined();
  });

  test('read by the service worker, is My trip as a device keeps it', async () => {
    goes();
    const kept = await open(`${ADDRESS}?lang=en`, READ_BY_THE_WORKER);
    expect([kept.seeOther, kept.status]).toEqual([undefined, 200]);
    expect(titleOf(kept.html)).toContain(t('portal.place.trip'));
    for (const text of ['A water bottle', 'Example Evening', 'Example Hall', 'Stay in pairs']) {
      expect(kept.html).toContain(text);
    }
    expect(kept.html).toContain(t('portal.trip.signal'));
    // What the service worker reads of it (src/portal/worker.ts).
    expect(kept.html).toContain('data-kept-trip="example-season"');
    expect(kept.html).toContain(`data-tick="${SEASON}:${ITEM}"`);
    expect(kept.html).toContain(`value="1" data-tick-next="${SEASON}:${ITEM}"`);
    expect(kept.html).toContain(`aria-pressed="false" data-tick-press="${SEASON}:${ITEM}"`);
  });

  test('the copy says no name, no number and nothing that would be of the day it was kept', async () => {
    goes();
    const { html } = await open(`${ADDRESS}?lang=en`, READ_BY_THE_WORKER);
    const text = html.replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ');
    expect(text).not.toContain('Pavel');
    expect(text).not.toContain('+40700000001');
    expect(text).not.toContain('Iris');
    expect(text).not.toMatch(/\d+ of \d+/);
    expect(text).not.toContain(t('checklists.rules.state.todo'));
    // It confirms nothing: that asks for a signal.
    expect(html).not.toContain('value="acknowledge"');
  });

  test('a copy that could not be read whole is no 200, so that no device keeps it', async () => {
    vi.mocked(loadKeptTrip).mockRejectedValue(new Error('example'));
    expect((await open(ADDRESS, READ_BY_THE_WORKER)).status).toBe(500);
    vi.mocked(loadKeptTrip).mockRejectedValue(new ChecklistError('not_found'));
    const missing = await open(ADDRESS, READ_BY_THE_WORKER);
    expect(missing.status).toBe(404);
    expect(missing.html).toContain(t('checklists.season.missing'));
  });

  test('a tick comes back to its item, in My trip or on the page of the lists', async () => {
    vi.mocked(tick).mockResolvedValue({ state: 'done', value: { item: ITEM, done: true } });
    const elsewhere = await post({ action: 'item', item: ITEM, done: '1' });
    expect(elsewhere.seeOther).toBe(`/checklists?season=${SEASON}&lang=en#item-${ITEM}`);
    goes();
    const done = await post({ action: 'item', item: ITEM, done: '1' });
    expect(done.seeOther).toBe(`/trip/example-season?lang=en#item-${ITEM}`);
  });

  test('a refused tick is answered with its status and sentence, over the list', async () => {
    vi.mocked(tick).mockRejectedValue(new ChecklistError('not_on_list'));
    const refused = await post({ action: 'item', item: 'gone', done: '1' });
    expect(refused.seeOther).toBeUndefined();
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.html).toContain('role="alert"');
    expect(refused.html).toContain('A water bottle');
  });
});

describe('/checklists', () => {
  test('leads whoever goes to what to bring in My trip, for the season asked for or the next', async () => {
    goes();
    expect((await open('/checklists?lang=es', {}, ListsPage)).seeOther).toBe(
      '/trip/example-season?lang=es#bring',
    );
    expect((await open(`/checklists?season=${SEASON}`, {}, ListsPage)).seeOther).toBe(
      '/trip/example-season#bring',
    );
    expect(loadChecklists).not.toHaveBeenCalled();
  });

  test('holds what to bring and the rules for whoever goes with no season, the archived ones last', async () => {
    const page = await open('/checklists?lang=en', {}, ListsPage);
    expect([page.seeOther, page.status]).toEqual([undefined, 200]);
    expect(page.html).toContain('A water bottle');
    expect(page.html).toContain('Stay in pairs');
    expect(vi.mocked(loadSeasonChecklist).mock.calls[0]?.[2]).toBe(SEASON);
    expect(page.html).toContain('href="/checklists?season=archived-season&amp;lang=en"');
  });

  test('a failure is a 500 with the sentence of a failed read', async () => {
    vi.mocked(loadChecklists).mockRejectedValue(new Error('example'));
    const page = await open('/checklists?lang=en', {}, ListsPage);
    expect(page.status).toBe(500);
    expect(page.html).toContain(t('error.server.text'));
  });
});

describe('for whoever went with a season that is archived', () => {
  const PAST = { ...TRIP, id: 'archived-season', slug: 'example-past', state: 'archived' };
  beforeEach(() => vi.mocked(loadTripSeasons).mockResolvedValue([PAST]));

  test('/checklists with no season named holds the list of the season of now, not of the year that was', async () => {
    const page = await open('/checklists?lang=en', {}, ListsPage);
    expect([page.seeOther, page.status]).toEqual([undefined, 200]);
    expect(vi.mocked(loadSeasonChecklist).mock.calls[0]?.[2]).toBe(SEASON);
    // The control: the year that was, named, is in My trip.
    expect((await open('/checklists?season=archived-season', {}, ListsPage)).seeOther).toBe(
      '/trip/example-past#bring',
    );
  });

  test('/checklists/rules leads to the page of the lists, and back to the year a confirmation came from', async () => {
    expect((await open('/checklists/rules', {}, RulesPageFile)).seeOther).toBe('/checklists#rules');
    expect((await open('/checklists/rules?season=example-past', {}, RulesPageFile)).seeOther).toBe(
      '/trip/example-past#rules',
    );
  });
});

describe('/checklists/rules', () => {
  test('leads to the rules, in My trip or on the page of the lists', async () => {
    expect((await open('/checklists/rules?lang=ro', {}, RulesPageFile)).seeOther).toBe(
      '/checklists?lang=ro#rules',
    );
    goes();
    expect((await open('/checklists/rules?lang=ro', {}, RulesPageFile)).seeOther).toBe(
      '/trip/example-season?lang=ro#rules',
    );
  });

  test('a confirmation is written and comes back to the rules, in the season it was made in', async () => {
    const past = { ...TRIP, id: 'season-b', slug: 'example-past', state: 'archived' };
    vi.mocked(loadTripSeasons).mockResolvedValue([TRIP, past]);
    vi.mocked(acknowledge).mockResolvedValue({ acknowledgedAt: new Date() });
    const done = await post(
      { action: 'acknowledge', revision: 'revision-c' },
      '/checklists/rules?season=example-past&lang=en',
      RulesPageFile,
    );
    expect(vi.mocked(acknowledge).mock.calls[0]?.[2].get('revision')).toBe('revision-c');
    expect(done.seeOther).toBe('/trip/example-past?done=acknowledged&lang=en#rules');
  });

  test('a confirmation of a version that is no longer the one is refused over the rules of now', async () => {
    goes();
    vi.mocked(acknowledge).mockRejectedValue(new ChecklistError('stale'));
    const refused = await post(
      { action: 'acknowledge', revision: 'revision-b' },
      '/checklists/rules?season=example-season&lang=en',
      RulesPageFile,
    );
    expect([refused.seeOther, refused.status]).toEqual([undefined, 409]);
    expect(refused.html).toContain('role="alert"');
    expect(refused.html).toContain('Stay in pairs');
    expect(refused.html).toContain('name="revision" value="revision-c"');
  });
});
