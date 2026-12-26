// docs/hardening.md, "P2-07 — events, calendar views, feeds", and docs/slices/P1-24.md, section 6: the rules of
// `app`'s side, each written from its sentence: the calendar file of events (status, id and words of an event, a
// moment without an end, a calendar without an event), the route /feeds/<token>.ics and the page /calendar/feed
// drawn with the container API over stand-ins of the feed's store and of the transaction, and the tick "Tell them now" of
// an event's page.
// Names, addresses and tokens are invented.
import { readFileSync } from 'node:fs';

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import { translator } from '@platform/i18n';
import type { SeasonDate } from '@platform/season/events/dates';
import { EventError } from '@platform/season/events/errors';
import { eventChoices, type EventRecord, readEvent } from '@platform/season/events/events';
import {
  type FeedLink,
  feedTokenHash,
  issueFeedLink,
  newFeedToken,
  readFeed,
  readFeedLinks,
  stopFeedLink,
} from '@platform/season/events/feed';

import { emptyFile, eventsFile, type FileEvent } from '../src/components/events/ics.ts';
import TripDates from '../src/components/trip-steps/TripDates.astro';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import EventPage from '../src/pages/admin/events/[event].astro';
import FeedPage from '../src/pages/calendar/feed.astro';
import { GET as feedFile } from '../src/pages/feeds/[token].ics.ts';
import type * as WaitingModule from '../src/panel/waiting.ts';
import { loadSettings } from '../src/settings.ts';

const standIn = vi.hoisted(() => {
  const client = {
    query: (): Promise<{ rows: never[]; rowCount: number }> =>
      Promise.resolve({ rows: [], rowCount: 0 }),
    release: (): void => undefined,
  };
  const pool = {
    totalCount: 0,
    connect: (): Promise<typeof client> => Promise.resolve(client),
    query: client.query,
    on: (): unknown => pool,
    end: (): Promise<void> => Promise.resolve(),
  };
  return { client, pool };
});

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});

vi.mock('../src/panel/waiting.ts', async (importOriginal) => {
  const original = await importOriginal<typeof WaitingModule>();
  return { ...original, readWaits: () => Promise.resolve(undefined) };
});

vi.mock('@platform/season/events/events', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, eventChoices: vi.fn(), readEvent: vi.fn() };
});

vi.mock('@platform/season/events/feed', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    readFeed: vi.fn(),
    readFeedLinks: vi.fn(),
    issueFeedLink: vi.fn(),
    stopFeedLink: vi.fn(),
  };
});

const APP_ORIGIN = 'https://app.example.org';
const FULL: Readonly<Record<string, string>> = {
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
  MAIL_REPLY_TO: 'replies@example.org',
};

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return { ...actor, secondFactor: true };
}

const MEMBER = persona('director');
const SESSION: Session = {
  sub: 'user-example',
  signedInAt: 1_800_000_000_000,
  handle: 'example_reader',
  verifiedEmail: undefined,
};

// ---------------------------------------------------------------------------------------------------------
// The calendar file of events (components/events/ics.ts)
// ---------------------------------------------------------------------------------------------------------

function fileEvent(overrides: Partial<FileEvent> = {}): FileEvent {
  return {
    id: '5eed0007-0000-4000-8000-000000000101',
    kind: 'meeting',
    title: { en: 'Example gathering' },
    description: null,
    place: null,
    startsAt: new Date('2027-07-10T15:00:00Z'),
    endsAt: new Date('2027-07-10T17:00:00Z'),
    allDay: false,
    timeZone: 'Europe/Bucharest',
    cancelled: false,
    version: 1,
    updatedAt: new Date('2027-06-01T08:00:00Z'),
    ...overrides,
  };
}

const OPTIONS = { locale: 'en' as const, host: 'app.example.org', name: 'Example calendar' };

/** The unfolded lines of a calendar file. */
function linesOf(file: string): string[] {
  return file.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
}

/** A calendar file read back: the names of its components in their order, and the properties of each event. */
function parsed(file: string): { components: string[]; events: Record<string, string>[] } {
  expect(file.endsWith('\r\n') || file.endsWith('END:VCALENDAR')).toBe(true);
  const components: string[] = [];
  const events: Record<string, string>[] = [];
  const open: string[] = [];
  for (const line of linesOf(file)) {
    if (line === '') continue;
    const [, name = '', value = ''] = /^([A-Z-]+)(?:;[^:]*)?:(.*)$/.exec(line) ?? [];
    expect(name, line).not.toBe('');
    if (name === 'BEGIN') {
      open.push(value);
      components.push(value);
      if (value === 'VEVENT') events.push({});
    } else if (name === 'END') {
      expect(open.pop()).toBe(value);
    } else if (open.at(-1) === 'VEVENT') {
      Object.assign(events.at(-1) ?? {}, { [name]: value });
    }
  }
  expect(open).toEqual([]);
  return { components, events };
}

const SEASON_ID = '5eed0001-0000-4000-8000-000000000001';

/** The hour the teams of a season open, as `readFeedSeasonDates` gives it: a moment, so its end is its start. */
function teamsOpen(at: Date): SeasonDate {
  return {
    id: `season-${SEASON_ID}-teams`,
    date: 'teams',
    kind: 'other',
    title: { en: 'You find out your team' },
    description: null,
    place: null,
    startsAt: at,
    endsAt: at,
    allDay: false,
    timeZone: 'Europe/Bucharest',
    cancelled: false,
    seasonName: { en: 'Example Camps 2027' },
    regionName: null,
    version: 1,
    updatedAt: new Date('2027-06-01T08:00:00Z'),
  };
}

describe('eventsFile', () => {
  test('a cancelled event is written STATUS:CANCELLED, any other event is not', () => {
    const cancelled = linesOf(eventsFile([fileEvent({ cancelled: true })], OPTIONS));
    expect(cancelled).toContain('STATUS:CANCELLED');
    const standing = linesOf(eventsFile([fileEvent()], OPTIONS));
    expect(standing).toContain('SUMMARY:Example gathering');
    expect(standing).not.toContain('STATUS:CANCELLED');
  });

  test('the UID of an event is the same in every file, and differs by event and by host', () => {
    const uid = (file: string): string[] => linesOf(file).filter((line) => line.startsWith('UID:'));
    const first = fileEvent();
    const second = fileEvent({ id: '5eed0007-0000-4000-8000-000000000102' });
    const once = uid(eventsFile([first], OPTIONS));
    expect(once).toHaveLength(1);
    // Another file, made later, from a changed event: the same id.
    const again = uid(
      eventsFile([fileEvent({ title: { en: 'Renamed' }, cancelled: true, version: 4 })], OPTIONS),
    );
    expect(again).toEqual(once);
    expect(uid(eventsFile([second], OPTIONS))).not.toEqual(once);
    expect(uid(eventsFile([first], { ...OPTIONS, host: 'app.example.net' }))).not.toEqual(once);
  });

  test('a calendar is asked to read again after an hour, and no entry carries an alarm', () => {
    const lines = linesOf(eventsFile([fileEvent()], OPTIONS));
    expect(lines).toContain('REFRESH-INTERVAL;VALUE=DURATION:PT1H');
    expect(lines).toContain('X-PUBLISHED-TTL:PT1H');
    expect(lines).not.toContain('BEGIN:VALARM');
  });

  test('an event of a team is its kind, its hours and an address in the app, whatever the reading gave', () => {
    const team = fileEvent({
      visibility: 'team',
      title: { en: 'Meeting of Example Orchard' },
      description: { en: 'At the well of Example Orchard' },
      place: 'Example Orchard',
    });
    const page = 'https://app.example.org/calendar';
    for (const event of [team, { ...team, title: null, description: null, place: null }]) {
      const file = linesOf(eventsFile([event], { ...OPTIONS, page })).join('\n');
      expect(file).toContain('SUMMARY:Your team: meeting');
      expect(file).toContain('DESCRIPTION:The rest is in the app.');
      expect(file).toContain(`URL;VALUE=URI:${page}?month=2027-07#event-${event.id}`);
      expect(file).not.toContain('Orchard');
      expect(file).not.toContain('\nLOCATION');
    }
  });

  // The generator always writes an end and gives a calendar of nothing no component (RFC 5545, 3.6.1 and 3.6).
  test('a moment has a start and no end; an event with hours and a whole day keep both', () => {
    const at = new Date('2027-07-10T13:00:00Z');
    const moment = parsed(eventsFile([teamsOpen(at)], OPTIONS));
    expect(moment.events).toHaveLength(1);
    expect(moment.events[0]).toMatchObject({ SUMMARY: 'You find out your team' });
    expect(Object.keys(moment.events[0] ?? {})).toContain('DTSTART');
    expect(Object.keys(moment.events[0] ?? {})).not.toContain('DTEND');
    const others = parsed(
      eventsFile(
        [
          fileEvent(),
          fileEvent({
            id: '5eed0007-0000-4000-8000-000000000103',
            allDay: true,
            startsAt: new Date('2027-08-01T21:00:00Z'),
            endsAt: new Date('2027-08-13T21:00:00Z'),
          }),
        ],
        OPTIONS,
      ),
    ).events;
    expect(others.map((event) => [event['DTSTART'], event['DTEND']])).toEqual([
      ['20270710T180000', '20270710T200000'],
      ['20270802', '20270814'],
    ]);
  });

  test('a text that names the two properties loses no line', () => {
    const description = { en: `${'x'.repeat(60)} DTSTART:1\nDTEND:1 and more` };
    const [event] = parsed(eventsFile([fileEvent({ description })], OPTIONS)).events;
    expect(event?.['DESCRIPTION']).toBe(`${'x'.repeat(60)} DTSTART:1\\nDTEND:1 and more`);
    expect(event?.['DTEND']).toBe('20270710T200000');
  });

  test('a calendar without an event carries one component, a time zone', () => {
    for (const file of [
      eventsFile([], OPTIONS),
      emptyFile({ host: 'app.example.org', organisation: 'Example Mission' }),
    ]) {
      const { components, events } = parsed(file);
      expect(events).toEqual([]);
      expect(components).toEqual(['VCALENDAR', 'VTIMEZONE', 'STANDARD']);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// GET /feeds/<token>.ics
// ---------------------------------------------------------------------------------------------------------

describe('/feeds/<token>.ics', () => {
  const live = newFeedToken();

  async function ask(token: string): Promise<Response> {
    const locals = {
      services: () => ({ pool: standIn.pool }) as unknown as AppServices,
      settings: loadSettings(FULL),
      requestId: 'example-request-id',
    };
    return feedFile({
      params: { token },
      locals,
      url: new URL(`/feeds/${token}.ics`, APP_ORIGIN),
    } as unknown as Parameters<typeof feedFile>[0]);
  }

  beforeEach(() => {
    vi.mocked(withContext).mockImplementation((async (
      _pool: unknown,
      _context: unknown,
      work: (client: unknown) => Promise<unknown>,
    ) => work(standIn.client)) as unknown as typeof withContext);
    // A digest of the live token has a feed; any other has none, as the database answers for an unknown or
    // a revoked token.
    vi.mocked(readFeed).mockImplementation((_client, hash) =>
      Promise.resolve(
        Buffer.from(hash).equals(Buffer.from(live.hash))
          ? {
              locale: 'en' as const,
              events: [{ ...fileEvent(), visibility: 'season' as const, version: 1 }],
              dates: [teamsOpen(new Date('2027-07-10T13:00:00Z'))],
            }
          : null,
      ),
    );
  });

  test('a token that is malformed is a 404 with no body, and nothing is read for it', async () => {
    vi.mocked(readFeed).mockClear();
    for (const token of ['short', `${'A'.repeat(42)}B`, `${live.token}A`, `${'A'.repeat(42)}+`]) {
      const response = await ask(token);
      expect(response.status).toBe(404);
      expect(await response.text()).toBe('');
      expect(response.headers.get('Cache-Control')).toBe('no-store');
    }
    expect(readFeed).not.toHaveBeenCalled();
  });

  // Stopped, never made, of somebody suspended or erased: the database gives none of them a feed.
  test('a link that opens nothing answers an empty calendar, the same bytes and headers each time', async () => {
    const [first, second, full] = [
      await ask(newFeedToken().token),
      await ask(newFeedToken().token),
      await ask(live.token),
    ];
    expect(first.status).toBe(200);
    const body = await first.text();
    expect(parsed(body).events).toEqual([]);
    expect(await second.text()).toBe(body);
    expect([...second.headers]).toEqual([...first.headers]);
    // Nor do the headers tell it from a link that lives.
    expect([...first.headers]).toEqual([...full.headers]);
    expect(first.headers.get('ETag')).toBeNull();
  });

  test('a failure is no empty calendar: it has no body and its own status', async () => {
    vi.mocked(readFeed).mockRejectedValue(new Error('unreadable'));
    const response = await ask(live.token);
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('');
  });

  test('answers a live token’s file with 200 and Cache-Control no-store', async () => {
    expect(feedTokenHash(live.token)).toEqual(live.hash);
    const response = await ask(live.token);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Content-Type')).toContain('text/calendar');
    expect(parsed(await response.text()).events.map((event) => event['SUMMARY'])).toEqual([
      'You find out your team',
      'Example gathering',
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// /calendar/feed
// ---------------------------------------------------------------------------------------------------------

describe('/calendar/feed', () => {
  const TOKEN = newFeedToken().token;
  const IPHONE =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) Mobile/15E148 Safari/604.1';
  const ANDROID = 'Mozilla/5.0 (Linux; Android 16; Example) Mobile Safari/537.36';
  const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Safari/537.36';

  async function draw(
    options: {
      post?: Record<string, string>;
      query?: string;
      agent?: string;
    } = {},
  ) {
    const { post, query = '', agent } = options;
    const headers = new Headers(agent === undefined ? {} : { 'user-agent': agent });
    let init: RequestInit = { method: 'GET', headers };
    if (post !== undefined) {
      const body = new URLSearchParams(post).toString();
      headers.set('content-type', 'application/x-www-form-urlencoded');
      headers.set('content-length', String(Buffer.byteLength(body, 'utf8')));
      headers.set('origin', APP_ORIGIN);
      init = { method: 'POST', headers, body };
    }
    const locals: App.Locals = {
      settings: loadSettings(FULL),
      requestId: 'example-request-id',
      access: { session: SESSION, person: MEMBER.person, actor: MEMBER, decision: undefined },
      services: () => ({ pool: standIn.pool }) as unknown as AppServices,
    };
    const container = await AstroContainer.create();
    const response = await container.renderToResponse(FeedPage, {
      request: new Request(new URL(`/calendar/feed${query}`, APP_ORIGIN), init),
      locals,
      partial: false,
    });
    const body = await response.text();
    return {
      status: response.status,
      location: response.headers.get('Location'),
      body,
      main: body.slice(body.indexOf('<main')),
      seeOther: locals.seeOther,
    };
  }

  const link = (last: number, more: Partial<FeedLink> = {}): FeedLink => ({
    id: `5eed0009-0000-4000-8000-00000000000${String(last)}`,
    madeFor: 'apple',
    createdAt: new Date('2027-06-01T08:00:00Z'),
    lastReadOn: null,
    ...more,
  });
  /** The kinds of calendar the page offers, in their order: a button that makes a link, or a way on. */
  const offered = (markup: string): string[] =>
    [...markup.matchAll(/<(button|a)\b[^>]*class="cl-pick"[^>]*>/g)].map(
      ([tag]) => /value="([a-z]+)"/.exec(tag)?.[1] ?? /href="([^"]+)"/.exec(tag)?.[1] ?? '',
    );
  const text = (markup: string): string =>
    markup
      .replace(/<svg[\s\S]*?<\/svg>/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ');

  beforeEach(() => {
    vi.mocked(withContext).mockImplementation((async (
      _pool: unknown,
      _context: unknown,
      work: (client: unknown) => Promise<unknown>,
    ) => work(standIn.client)) as unknown as typeof withContext);
    vi.mocked(readFeedLinks).mockResolvedValue([]);
    vi.mocked(issueFeedLink).mockReset().mockResolvedValue(TOKEN);
    vi.mocked(stopFeedLink).mockReset().mockResolvedValue(undefined);
  });

  test('offers the four kinds of calendar, that of the device first', async () => {
    expect(offered((await draw({ agent: IPHONE })).main)).toEqual([
      'apple',
      '/calendar/feed?for=google',
      'outlook',
      'other',
    ]);
    expect(offered((await draw({ agent: WINDOWS })).main)).toEqual([
      'outlook',
      'apple',
      'google',
      'other',
    ]);
    expect(offered((await draw({ agent: ANDROID })).main)[0]).toBe('/calendar/feed?for=google');
  });

  test('on a phone Google’s way says that it takes a computer, once, and makes no link by itself', async () => {
    const { main } = await draw({ agent: ANDROID, query: '?for=google' });
    expect(text(main)).toContain('Google takes a calendar link only on a computer.');
    expect(text(main)).toContain('app.example.org/calendar/feed');
    expect(main).toContain('name="for" value="google"');
    expect(issueFeedLink).not.toHaveBeenCalled();
  });

  test('the new link is in the body of the post that made it, with no redirect, and in no other answer', async () => {
    const made = await draw({ post: { action: 'feed.issue', for: 'apple' }, agent: IPHONE });
    expect(made.status).toBe(200);
    expect(made.location).toBeNull();
    expect(made.seeOther).toBeUndefined();
    expect(made.main).toContain(`value="https://app.example.org/feeds/${TOKEN}.ics"`);
    expect(issueFeedLink).toHaveBeenCalledTimes(1);
    expect(issueFeedLink).toHaveBeenCalledWith(standIn.client, 'apple');

    // The same page asked again, and the post that stops one, carry no token; the stop leaves by redirect.
    vi.mocked(readFeedLinks).mockResolvedValue([link(1)]);
    const again = await draw();
    expect(again.status).toBe(200);
    expect(again.body).not.toContain(TOKEN);
    const stopped = await draw({ post: { action: 'feed.stop', link: link(1).id } });
    expect(stopped.seeOther).toBe('/calendar/feed?done=stopped');
    expect(stopped.body).not.toContain(TOKEN);
    expect(stopFeedLink).toHaveBeenCalledWith(standIn.client, link(1).id);
  });

  test('a stop pressed in Your settings goes back there', async () => {
    const { seeOther } = await draw({
      post: { action: 'feed.stop', link: link(1).id, from: 'me' },
    });
    expect(seeOther).toBe('/me?done=stopped#calendars');
  });

  test('each kind is handed over by the one address that takes it, and another app by the copy alone', async () => {
    const file = `app.example.org/feeds/${TOKEN}.ics`;
    const ways: Record<string, string[]> = {
      apple: [`webcal://${file}`],
      google: [
        `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(`webcal://${file}`)}`,
      ],
      outlook: ['outlook.live.com', 'outlook.office.com'].map(
        (host) =>
          `https://${host}/calendar/0/addfromweb?url=${encodeURIComponent(`https://${file}`)}&name=Example+Mission`,
      ),
      other: [],
    };
    for (const [maker, addresses] of Object.entries(ways)) {
      const { main } = await draw({ post: { action: 'feed.issue', for: maker } });
      const tags = [...main.matchAll(/<a\b[^>]*pk-button[^>]*>/g)].map(([tag]) => tag);
      expect(
        tags.map((tag) =>
          /href="([^"]*)"/.exec(tag)?.[1]?.replaceAll('&#38;', '&').replaceAll('&amp;', '&'),
        ),
      ).toEqual(addresses);
      expect(tags.filter((tag) => tag.includes('rw-btn--primary'))).toHaveLength(
        Math.min(1, addresses.length),
      );
      // The page that shows the link once stays, and what opens is not told its address.
      for (const tag of tags.filter((each) => each.includes('https:'))) {
        expect(tag).toContain('target="_blank"');
        expect(tag).toContain('noreferrer');
      }
    }
  });

  test('each link says when it was last read, and has a Stop of its own', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest' }).format(
      new Date(),
    );
    vi.mocked(readFeedLinks).mockResolvedValue([
      link(1, { lastReadOn: today }),
      link(2, { madeFor: 'google', lastReadOn: '2027-07-03' }),
      link(3, { madeFor: 'outlook' }),
      link(4, { madeFor: 'other', createdAt: new Date() }),
    ]);
    const { main } = await draw();
    const list = /<ul class="cl-list"[\s\S]*?<\/ul>/.exec(main)?.[0] ?? '';
    const rows = [...list.matchAll(/<li[\s\S]*?<\/li>/g)].map(([row]) => text(row));
    expect(rows[0]).toContain('iPhone, iPad or Mac Read today');
    expect(rows[1]).toContain('Google Calendar Last read on 3 July');
    expect(rows[2]).toContain('Outlook Not read yet. Did you finish it in Outlook?');
    expect(rows[3]).toContain('Another app Not read yet');
    expect(list.match(/name="link" value="[^"]+"/g)).toHaveLength(4);
    expect(list).toContain('aria-label="Stop: Google Calendar"');
  });

  test('with five there is nothing to choose until one is stopped, and a sixth is refused in words', async () => {
    vi.mocked(readFeedLinks).mockResolvedValue([1, 2, 3, 4, 5].map((each) => link(each)));
    const full = await draw();
    expect(offered(full.main)).toEqual([]);
    expect(text(full.main)).toContain('You have five calendars. Stop one to add another.');
    vi.mocked(issueFeedLink).mockRejectedValue(new EventError('too_many'));
    const refused = await draw({ post: { action: 'feed.issue', for: 'other' } });
    expect(refused.status).toBe(409);
    expect(refused.main).toContain('role="alert"');
    expect(refused.body).not.toContain(TOKEN);
  });

  test('a kind of calendar that is none makes no link', async () => {
    const refused = await draw({ post: { action: 'feed.issue', for: 'elsewhere' } });
    expect(refused.status).toBe(400);
    expect(issueFeedLink).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// One button, one meaning
// ---------------------------------------------------------------------------

describe('"Tell them now" on the page of an event', () => {
  const EVENT: EventRecord = {
    id: '5eed0007-0000-4000-8000-000000000102',
    kind: 'meeting',
    visibility: 'season',
    title: { en: 'Example gathering' },
    description: null,
    place: null,
    season: SEASON_ID,
    region: null,
    team: null,
    role: null,
    allDay: false,
    startsOn: '2027-07-10',
    endsOn: '2027-07-10',
    startTime: '18:00',
    endTime: '20:00',
    startsAt: new Date('2027-07-10T15:00:00Z'),
    endsAt: new Date('2027-07-10T17:00:00Z'),
    timeZone: 'Europe/Bucharest',
    cancelled: false,
    version: 4,
    seasonName: { en: 'Example Camps 2027' },
    regionName: null,
    teamName: null,
  };

  /** The forms of the page: the acts each can post, and whether the tick stands in it. */
  async function forms(event: EventRecord): Promise<{ acts: string[]; tick: boolean }[]> {
    vi.mocked(withContext).mockImplementation((async (
      _pool: unknown,
      _context: unknown,
      work: (client: unknown) => Promise<unknown>,
    ) => work(standIn.client)) as unknown as typeof withContext);
    vi.mocked(eventChoices).mockResolvedValue({
      seasons: [
        { id: SEASON_ID, name: { en: 'Example Camps 2027' }, timeZone: 'Europe/Bucharest' },
      ],
      regions: [],
      teams: [],
    });
    vi.mocked(readEvent).mockResolvedValue(event);
    const locals: App.Locals = {
      settings: loadSettings(FULL),
      requestId: 'example-request-id',
      access: { session: SESSION, person: MEMBER.person, actor: MEMBER, decision: undefined },
      services: () => ({ pool: standIn.pool }) as unknown as AppServices,
    };
    const container = await AstroContainer.create();
    const page = await container.renderToString(EventPage, {
      request: new Request(new URL(`/admin/events/${event.id}`, APP_ORIGIN)),
      params: { event: event.id },
      locals,
      partial: false,
    });
    return [...page.matchAll(/<form\b[\s\S]*?<\/form>/g)]
      .map(([form]) => ({
        acts: [...form.matchAll(/value="(event\.[a-zA-Z]+)"/g)].map(([, act = '']) => act),
        tick: /<input\b[^>]*name="tell"/.test(form),
      }))
      .filter(({ acts }) => acts.length > 0);
  }

  test('stands beside Save, Cancel and Restore, and not beside a removal, which tells nobody', async () => {
    expect(await forms(EVENT)).toEqual([
      { acts: ['event.save'], tick: true },
      { acts: ['event.cancel'], tick: true },
      { acts: ['event.remove'], tick: false },
    ]);
    expect((await forms({ ...EVENT, cancelled: true })).slice(1)).toEqual([
      { acts: ['event.restore'], tick: true },
      { acts: ['event.remove'], tick: false },
    ]);
  });

  test('its notice calls a new event no change, in any language', () => {
    for (const locale of ['en', 'ro', 'es'] as const) {
      const t = translator(locale);
      for (const said of ['about', 'kind', 'push', 'type'] as const) {
        expect(t(`notifications.${said}.event_changed`)).not.toMatch(/chang|schimb|cambi/i);
      }
    }
  });
});

describe('"Add to my calendar" leads to one page from wherever it stands', () => {
  test('under the dates of My trip, and not in the copy a phone keeps', async () => {
    const container = await AstroContainer.create();
    const draw = (kept: boolean): Promise<string> =>
      container.renderToString(TripDates, {
        props: { events: [], today: '2027-07-01', locale: 'en', kept },
      });
    const dates = await draw(false);
    expect(/<a\b[^>]*href="([^"]*)"/.exec(dates)?.[1]).toBe('/calendar/feed');
    expect(dates).toContain('<span>Add to my calendar</span>');
    expect(await draw(true)).not.toContain('/calendar/feed');
  });

  test('Today, the open team, the calendar and Your settings name the same address', () => {
    // Each of these pages needs a world of its own to be drawn: what is held here is the address its button is given.
    for (const place of [
      'pages/home.astro',
      'pages/calendar/index.astro',
      'components/reveal/Open.astro',
      'components/you/Calendars.astro',
    ]) {
      const source = readFileSync(new URL(`../src/${place}`, import.meta.url), 'utf8');
      expect(source, place).toContain('withQuery(FEED_PATH, Astro.url)');
      expect(source, place).not.toMatch(/calendarAddress|events\.ics/);
    }
  });
});
