// docs/hardening.md, "P2-07 — events, calendar views, feeds": the rules of `app`'s side, each written from its
// sentence: the calendar file of events (status and id of an event), the route /feeds/<token>.ics and the page
// /calendar/feed drawn with the container API over stand-ins of the feed's store and of the transaction.
// Names, addresses and tokens are invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import {
  feedTokenHash,
  issueFeedLink,
  newFeedToken,
  readFeed,
  readFeedLink,
  revokeFeedLink,
} from '@platform/season/events/feed';

import { eventsFile, type FileEvent } from '../src/components/events/ics.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import FeedPage from '../src/pages/calendar/feed.astro';
import { GET as feedFile } from '../src/pages/feeds/[token].ics.ts';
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

vi.mock('@platform/season/events/feed', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    readFeed: vi.fn(),
    readFeedLink: vi.fn(),
    issueFeedLink: vi.fn(),
    revokeFeedLink: vi.fn(),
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
              events: [{ ...fileEvent(), version: 1, createdAt: new Date() }],
            }
          : null,
      ),
    );
  });

  test('answers 404 with no body for a token that is malformed, unknown or revoked, with Cache-Control no-store', async () => {
    const unknown = newFeedToken().token;
    for (const token of [
      'short',
      `${'A'.repeat(42)}B`,
      `${live.token}A`,
      `${'A'.repeat(42)}+`,
      unknown,
    ]) {
      const response = await ask(token);
      expect(response.status).toBe(404);
      expect(await response.text()).toBe('');
      expect(response.headers.get('Cache-Control')).toBe('no-store');
    }
    // A token that is not in form is turned away before anything is read.
    vi.mocked(readFeed).mockClear();
    await ask('short');
    expect(readFeed).not.toHaveBeenCalled();
  });

  test('answers a live token’s file with 200 and Cache-Control no-store', async () => {
    expect(feedTokenHash(live.token)).toEqual(live.hash);
    const response = await ask(live.token);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Content-Type')).toContain('text/calendar');
    expect(await response.text()).toContain('BEGIN:VCALENDAR');
  });
});

// ---------------------------------------------------------------------------------------------------------
// /calendar/feed
// ---------------------------------------------------------------------------------------------------------

describe('/calendar/feed', () => {
  const TOKEN = newFeedToken().token;

  async function draw(method: 'GET' | 'POST', action?: string) {
    const body = action === undefined ? undefined : new URLSearchParams({ action }).toString();
    const headers = new Headers();
    let init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers.set('content-type', 'application/x-www-form-urlencoded');
      headers.set('content-length', String(Buffer.byteLength(body, 'utf8')));
      headers.set('origin', APP_ORIGIN);
      init = { method, headers, body };
    }
    const locals: App.Locals = {
      settings: loadSettings(FULL),
      requestId: 'example-request-id',
      access: { session: SESSION, person: MEMBER.person, actor: MEMBER, decision: undefined },
      services: () => ({ pool: standIn.pool }) as unknown as AppServices,
    };
    const container = await AstroContainer.create();
    const response = await container.renderToResponse(FeedPage, {
      request: new Request(new URL('/calendar/feed', APP_ORIGIN), init),
      locals,
      partial: false,
    });
    return {
      status: response.status,
      location: response.headers.get('Location'),
      body: await response.text(),
      seeOther: locals.seeOther,
    };
  }

  beforeEach(() => {
    vi.mocked(withContext).mockImplementation((async (
      _pool: unknown,
      _context: unknown,
      work: (client: unknown) => Promise<unknown>,
    ) => work(standIn.client)) as unknown as typeof withContext);
    vi.mocked(readFeedLink).mockResolvedValue(null);
    vi.mocked(issueFeedLink).mockResolvedValue(TOKEN);
    vi.mocked(revokeFeedLink).mockResolvedValue(undefined);
  });

  test('the new link is in the body of the post that made it, with no redirect, and in no other answer', async () => {
    const made = await draw('POST', 'feed.issue');
    expect(made.status).toBe(200);
    expect(made.location).toBeNull();
    expect(made.seeOther).toBeUndefined();
    expect(made.body).toContain(`/feeds/${TOKEN}.ics`);
    expect(issueFeedLink).toHaveBeenCalledTimes(1);

    // The same page asked again, and the post that revokes, carry no token and the revoke leaves by redirect.
    const again = await draw('GET');
    expect(again.status).toBe(200);
    expect(again.body).not.toContain(TOKEN);
    const revoked = await draw('POST', 'feed.revoke');
    expect(revoked.seeOther).toContain('done=revoked');
    expect(revoked.body).not.toContain(TOKEN);
  });
});
