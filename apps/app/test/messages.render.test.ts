// Messages, one address for everybody (docs/slices/P1-23.md, sections 4 and 10), drawn with the container API and
// stand-ins of the inbox, of the notifications and of the transaction: `/messages` is the inbox for whoever passes its
// guard with the second step, and "For me" for everybody else; `/messages/for-me` is "For me" of whoever has the inbox;
// `/notifications` leads to the one that is theirs. "For me" is read when it is seen, and names no team before the
// office opens it (docs/slices/P1-24.md, section 2). Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { countMessages, inboxPeople, type InboxRow, listMessages } from '@platform/contact/inbox';
import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import { personLocale } from '@platform/apply/application';
import {
  listNotifications,
  markAllRead,
  markSeen,
  type NotificationRow,
} from '@platform/email/notify/store';

import { subjectsOf } from '../src/components/notifications/subjects.ts';
import type { AppServices } from '../src/middleware.ts';
import ForMePage from '../src/pages/messages/for-me.astro';
import MessagesPage from '../src/pages/messages/index.astro';
import NotificationsPage from '../src/pages/notifications/index.astro';
import type * as WaitingModule from '../src/panel/waiting.ts';
import type * as PersonModule from '../src/portal/person.ts';
import { loadSettings } from '../src/settings.ts';

const pool = vi.hoisted(() => ({ totalCount: 0, on: () => undefined }));

vi.mock('../src/panel/waiting.ts', async (importOriginal) => {
  const original = await importOriginal<typeof WaitingModule>();
  return { ...original, readWaits: () => Promise.resolve(undefined) };
});
// Who the person is to the frame: the roles of the request, the second factor counted as present, as the page reads them.
vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const original = await importOriginal<typeof PersonModule>();
  return {
    ...original,
    portalPerson: ({ access }: App.Locals): Promise<PersonModule.PortalPerson> =>
      Promise.resolve({
        name: { given: 'Sam', family: 'Example' },
        roles: access.actor && { ...access.actor, secondFactor: true },
        team: false,
        leads: [],
      }),
  };
});
vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});
vi.mock('@platform/contact/inbox', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, countMessages: vi.fn(), inboxPeople: vi.fn(), listMessages: vi.fn() };
});
vi.mock('@platform/email/notify/store', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    listNotifications: vi.fn(),
    markAllRead: vi.fn(),
    markSeen: vi.fn(),
    unreadCount: vi.fn(() => Promise.resolve(0)),
  };
});
vi.mock('@platform/apply/application', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, personLocale: vi.fn() };
});
vi.mock('../src/components/notifications/subjects.ts', () => ({ subjectsOf: vi.fn() }));

const APP_ORIGIN = 'https://app.example.org';
const SETTINGS = loadSettings({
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

function persona(name: string, secondFactor = true): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return { ...actor, secondFactor };
}

const DIRECTOR = persona('director');
const MISSIONARY = persona('missionary of season A');

const MESSAGE: InboxRow = {
  id: '5eed010e-0000-4000-8000-000000000001',
  kind: 'message',
  status: 'new',
  name: 'Nora Sample',
  excerpt: 'Hello from an example.',
  addressedPerson: null,
  addressedRole: 'coordinator',
  assignee: null,
  spam: false,
  createdAt: new Date('2026-11-20T09:12:00Z'),
  replies: 0,
  toAnswer: true,
  answeredBy: null,
  version: 1,
};

const told = (over: Partial<NotificationRow> & { id: string }): NotificationRow => ({
  kind: 'announcement',
  seasonId: null,
  subjectId: `about-${over.id}`,
  detail: null,
  createdAt: new Date(),
  readAt: null,
  ...over,
});
const NEWS = told({ id: 'news' });
const TEAM = told({ id: 'team', kind: 'team_ready', readAt: new Date() });

beforeEach(() => {
  vi.clearAllMocks();
  // The frame reads the season and the person in transactions too, finds nothing, and draws itself without them.
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    _context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) =>
    work({
      query: () => Promise.resolve({ rows: [], rowCount: 0 }),
    })) as unknown as typeof withContext);
  vi.mocked(personLocale).mockResolvedValue('en');
  vi.mocked(countMessages).mockResolvedValue({ toAnswer: 1, mine: 0, lastReply: null });
  vi.mocked(inboxPeople).mockResolvedValue([]);
  vi.mocked(listMessages).mockResolvedValue({ rows: [MESSAGE], total: 1 });
  vi.mocked(listNotifications).mockResolvedValue([NEWS, TEAM]);
  vi.mocked(markSeen).mockResolvedValue(1);
  vi.mocked(markAllRead).mockResolvedValue(1);
  vi.mocked(subjectsOf).mockResolvedValue(
    new Map([
      ['about-news', { text: { en: 'The packing list' } }],
      ['about-team', { text: 'Secret Team' }],
    ]),
  );
});

interface Drawn {
  status: number;
  title: string;
  main: string;
  text: string;
  to: string | undefined;
}

async function draw(
  page: typeof MessagesPage,
  path: string,
  who: Actor,
  {
    headers = {},
    body,
    method = body === undefined ? 'GET' : 'POST',
    session = false,
  }: {
    headers?: Record<string, string>;
    body?: string;
    method?: string;
    /** The request as the guard of the session leaves it: no actor on it, and the roles still to be read. */
    session?: boolean;
  } = {},
): Promise<Drawn> {
  const url = new URL(path, APP_ORIGIN);
  const sent = new Headers(headers);
  if (body !== undefined) {
    sent.set('content-type', 'application/x-www-form-urlencoded');
    sent.set('content-length', String(Buffer.byteLength(body)));
    sent.set('origin', APP_ORIGIN);
  }
  const locals: App.Locals = {
    settings: SETTINGS,
    requestId: 'example-request-id',
    access: {
      session: {
        sub: 'user-example',
        signedInAt: 1_800_000_000_000,
        handle: 'example_reader',
        verifiedEmail: undefined,
      },
      person: who.person,
      actor: session ? undefined : who,
      decision: undefined,
    },
    ...(session ? { portalActor: Promise.resolve(who) } : {}),
    services: () => ({ pool }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request: new Request(
      url,
      body === undefined ? { method, headers: sent } : { method, headers: sent, body },
    ),
    params: {},
    locals,
    partial: false,
  });
  const markup = await response.text();
  const main = /<main\b[^>]*>([\s\S]*)<\/main>/i.exec(markup)?.[1] ?? '';
  return {
    status: response.status,
    title: /<title>([^<]*)<\/title>/.exec(markup)?.[1] ?? '',
    main,
    text: main
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
    to: locals.seeOther,
  };
}

const headingOf = ({ main }: Drawn): string =>
  (/<h1\b[^>]*>([\s\S]*?)<\/h1>/.exec(main)?.[1] ?? '').replace(/<[^>]*>/g, '').trim();

describe('/messages', () => {
  test('is the inbox for whoever answers it, and "For me" for everybody else, who are read no message', async () => {
    const office = await draw(MessagesPage, '/messages', DIRECTOR);
    expect(headingOf(office)).toBe('Messages');
    expect(office.text).toContain('Nora Sample');
    expect(listNotifications).not.toHaveBeenCalled();
    expect(markSeen).not.toHaveBeenCalled();

    for (const who of [
      MISSIONARY,
      persona('editor'),
      // The office without the second step of this session: their own pages alone.
      persona('director', false),
    ]) {
      vi.clearAllMocks();
      const own = await draw(MessagesPage, '/messages', who);
      expect(own.status).toBe(200);
      // The place's name, as over the inbox; its view and the title of the document say the rest.
      expect(headingOf(own)).toBe('Messages');
      expect(own.title).toContain('For me');
      expect(own.text).toContain('The packing list');
      expect(own.text).not.toContain('Nora Sample');
      expect(listMessages).not.toHaveBeenCalled();
      expect(countMessages).not.toHaveBeenCalled();
    }
  });

  test('is the inbox of a Treasurer too, who reads what is addressed to them', async () => {
    const drawn = await draw(MessagesPage, '/messages', persona('treasurer of the organisation'));
    expect(headingOf(drawn)).toBe('Messages');
    const conditions = vi
      .mocked(withContext)
      .mock.calls.map(([, context]) => context as { actor?: { purpose?: string; conditions?: [] } })
      .filter(({ actor }) => actor?.purpose === 'inbox.manage')
      .map(({ actor }) => actor?.conditions);
    expect(conditions).toEqual([['addressed_to_actor']]);
  });

  test('is drawn for the office in the language the person saved, which the guard of the session does not read', async () => {
    vi.mocked(personLocale).mockResolvedValue('ro');
    const headers = { 'accept-language': 'en' };
    const office = await draw(MessagesPage, '/messages', DIRECTOR, { headers, session: true });
    expect(headingOf(office)).toBe('Mesaje');
    expect(office.text).toContain('Nora Sample');
    // A language in the address goes before it, here as on every page.
    const asked = await draw(MessagesPage, '/messages?lang=es', DIRECTOR, {
      headers,
      session: true,
    });
    expect(headingOf(asked)).toBe('Mensajes');
  });

  test('says that it could not be read, with the status of a failure', async () => {
    const written = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    vi.mocked(listMessages).mockRejectedValue(new Error('example'));
    vi.mocked(listNotifications).mockRejectedValue(new Error('example'));
    expect((await draw(MessagesPage, '/messages', DIRECTOR)).status).toBe(500);
    expect((await draw(MessagesPage, '/messages', MISSIONARY)).status).toBe(500);
    written.mockRestore();
  });
});

describe('"For me"', () => {
  test('is read when it is seen: what is new is drawn as new once, and marked', async () => {
    const drawn = await draw(MessagesPage, '/messages', MISSIONARY);
    expect(vi.mocked(markSeen).mock.calls.map(([, shown]) => shown)).toEqual([[NEWS, TEAM]]);
    expect(drawn.main.match(/nt-row--new/g)).toHaveLength(1);
    expect(drawn.text).toContain('Not read: The packing list');
    // Nothing new: nothing is written.
    vi.mocked(markSeen).mockClear();
    vi.mocked(listNotifications).mockResolvedValue([TEAM]);
    const again = await draw(MessagesPage, '/messages', MISSIONARY);
    expect(again.main).not.toContain('nt-row--new');
    expect(markSeen).not.toHaveBeenCalled();
  });

  test('stays as it was when a browser asks for the page ahead of the person', async () => {
    for (const headers of [
      { 'sec-purpose': 'prefetch' },
      { 'sec-purpose': 'prefetch;prerender' },
      { purpose: 'prefetch' },
    ]) {
      const drawn = await draw(MessagesPage, '/messages', MISSIONARY, { headers });
      expect(drawn.text).toContain('The packing list');
    }
    expect(markSeen).not.toHaveBeenCalled();
  });

  test('stays as it was when the head of the answer alone is asked for', async () => {
    await draw(MessagesPage, '/messages', MISSIONARY, { method: 'HEAD' });
    expect(listNotifications).toHaveBeenCalled();
    expect(markSeen).not.toHaveBeenCalled();
  });

  test('is headed by its own name for whoever applied and waits, who has no menu, with the way back to You', async () => {
    const drawn = await draw(MessagesPage, '/messages', persona('applicant of season A'));
    expect(headingOf(drawn)).toBe('For me');
    expect(drawn.main).toMatch(/<a class="pn-back" href="\/me"/);
    expect(drawn.main).not.toContain('sh-views');
  });

  test('leads each row to what it speaks of, and names no team', async () => {
    const drawn = await draw(MessagesPage, '/messages?lang=en', MISSIONARY);
    const rows = [...drawn.main.matchAll(/<a class="pk-person-main" href="([^"]*)"/g)].map(
      ([, href]) => href,
    );
    expect(rows).toEqual(['/notifications/news?lang=en', '/notifications/team?lang=en']);
    expect(drawn.text).toContain('Your team is ready');
    expect(drawn.main).not.toContain('Secret Team');
  });

  test('says that there is nothing yet, and leads to what the person is told, and where', async () => {
    vi.mocked(listNotifications).mockResolvedValue([]);
    const drawn = await draw(MessagesPage, '/messages', MISSIONARY);
    expect(drawn.text).toContain('No notifications yet');
    expect(drawn.main).toContain('href="/notifications/settings"');
    expect(drawn.main).not.toContain('/admin/');
  });
});

describe('the addresses of "For me"', () => {
  test('/messages/for-me is for whoever has the inbox, and leads anybody else to /messages', async () => {
    const office = await draw(ForMePage, '/messages/for-me', DIRECTOR);
    expect(headingOf(office)).toBe('For me');
    expect(office.text).toContain('The packing list');
    expect(markSeen).toHaveBeenCalledTimes(1);
    vi.mocked(markSeen).mockClear();
    const own = await draw(ForMePage, '/messages/for-me?lang=ro', MISSIONARY);
    expect(own.to).toBe('/messages?lang=ro');
    expect(markSeen).not.toHaveBeenCalled();
  });

  test('/notifications leads to the one that is the person’s, in one step, and reads nothing', async () => {
    const office = await draw(NotificationsPage, '/notifications?lang=es', DIRECTOR);
    expect(office.to).toBe('/messages/for-me?lang=es');
    const own = await draw(NotificationsPage, '/notifications?done=read', MISSIONARY);
    expect(own.to).toBe('/messages?done=read');
    expect(listNotifications).not.toHaveBeenCalled();
    expect(markSeen).not.toHaveBeenCalled();
  });

  test('its post marks every notification read and comes back to the list; another post changes nothing', async () => {
    const done = await draw(NotificationsPage, '/notifications', MISSIONARY, {
      body: 'action=read-all',
    });
    expect(done.to).toBe('/messages?done=read');
    expect(markAllRead).toHaveBeenCalledTimes(1);
    vi.mocked(markAllRead).mockClear();
    const refused = await draw(NotificationsPage, '/notifications', MISSIONARY, {
      body: 'action=remove',
    });
    expect(refused.status).toBe(400);
    expect(refused.to).toBeUndefined();
    expect(refused.main).toMatch(/role="alert"/);
    expect(markAllRead).not.toHaveBeenCalled();
  });
});
