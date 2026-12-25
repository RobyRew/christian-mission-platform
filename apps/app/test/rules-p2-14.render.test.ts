// docs/hardening.md, "P2-14 — the chat in the portal": the rules of `app`'s side, each written from its
// sentence: the hook where the chat service redeems a ticket, the frame's address, the routes' guards, and
// the Chat page and its badge drawn with the container API over stand-ins of the store and of the
// transaction. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import { issueTicket, ownGates, ownUnread } from '@platform/season/chat/store';

import { redeemFromHook } from '../src/components/chat/actions.ts';
import { frameAddress, loadChatPage } from '../src/components/chat/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import ChatPage from '../src/pages/chat.astro';
import { organisation, ROUTES } from '../src/routes.ts';
import { loadSettings } from '../src/settings.ts';

/** A connection that answers a statement with the rows `answer` holds now, and the pool that hands it out. */
const standIn = vi.hoisted(() => {
  const state = { rows: [] as unknown[], connected: 0, statements: [] as string[] };
  const client = {
    query: (text: string): Promise<{ rows: unknown[]; rowCount: number }> => {
      state.statements.push(text);
      const rows = text.includes('chat_ticket') ? state.rows : [];
      return Promise.resolve({ rows, rowCount: rows.length });
    },
    release: (): void => undefined,
  };
  const pool = {
    totalCount: 0,
    connect: (): Promise<typeof client> => {
      state.connected += 1;
      return Promise.resolve(client);
    },
    on: (): unknown => pool,
    end: (): Promise<void> => Promise.resolve(),
  };
  return { state, client, pool };
});

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});

vi.mock('@platform/season/chat/store', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, issueTicket: vi.fn(), ownGates: vi.fn(), ownUnread: vi.fn() };
});

/** The frame chooses its places by who the person is (src/portal/person.ts): here, by the actor of the request. */
vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    portalPerson: (locals: App.Locals) =>
      Promise.resolve({
        name: undefined,
        roles: locals.access.actor,
        team: false,
        leads: [],
      }),
  };
});

const APP_ORIGIN = 'https://app.example.org';
const CHAT_ORIGIN = 'https://chat.example.org';
const SECRET = 'S'.repeat(40);
const SERVICE = { origin: CHAT_ORIGIN, secret: SECRET };
const TICKET = 'A'.repeat(43);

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
};

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: 1_800_000_000_000,
  handle: 'example_reader',
  verifiedEmail: undefined,
};

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return { ...actor, secondFactor: true };
}

const pool = standIn.pool as unknown as Parameters<typeof redeemFromHook>[1];

beforeEach(() => {
  standIn.state.rows = [];
  standIn.state.connected = 0;
  standIn.state.statements = [];
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    _context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => work(standIn.client)) as unknown as typeof withContext);
  vi.mocked(issueTicket).mockResolvedValue(TICKET);
  vi.mocked(ownGates).mockResolvedValue([]);
  vi.mocked(ownUnread).mockResolvedValue(7);
});

function hookRequest(
  init: { authorization?: string | null; type?: string; body?: string } = {},
): Request {
  const headers = new Headers();
  const authorization = init.authorization === undefined ? `Bearer ${SECRET}` : init.authorization;
  if (authorization !== null) headers.set('authorization', authorization);
  headers.set('content-type', init.type ?? 'application/json');
  return new Request(`${APP_ORIGIN}/hooks/chat/ticket`, {
    method: 'POST',
    headers,
    body: init.body ?? JSON.stringify({ ticket: TICKET }),
  });
}

describe('the ticket hook', () => {
  test('answers 503 without settings, before it reads the credential or touches the database', async () => {
    const answer = await redeemFromHook(hookRequest(), pool, undefined);
    expect(answer.status).toBe(503);
    expect(withContext).not.toHaveBeenCalled();
  });

  test('answers 401 without the exact bearer, and never touches the database', async () => {
    for (const authorization of [null, '', SECRET, `Bearer ${SECRET}x`, `bearer ${SECRET}`]) {
      const answer = await redeemFromHook(hookRequest({ authorization }), pool, SERVICE);
      expect(answer.status).toBe(401);
    }
    expect(withContext).not.toHaveBeenCalled();
  });

  test('answers 400 for a body that is no JSON object with a ticket, with the bearer right', async () => {
    const bad = [
      { body: 'not json' },
      { body: '' },
      { body: JSON.stringify({ other: 1 }) },
      { body: JSON.stringify([TICKET]) },
      { type: 'text/plain' },
      { body: JSON.stringify({ ticket: TICKET, pad: 'x'.repeat(2000) }) },
    ];
    for (const init of bad) {
      const answer = await redeemFromHook(hookRequest(init), pool, SERVICE);
      expect(answer.status).toBe(400);
    }
    expect(withContext).not.toHaveBeenCalled();
  });

  test('answers 404 for an unknown ticket and 200 with the person for one the database redeems', async () => {
    const unknown = await redeemFromHook(hookRequest(), pool, SERVICE);
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: 'unknown' });
    expect(withContext).toHaveBeenCalledTimes(1);

    standIn.state.rows = [{ person_id: '5eed0114-0000-4000-8000-000000000001' }];
    const redeemed = await redeemFromHook(hookRequest(), pool, SERVICE);
    expect(redeemed.status).toBe(200);
    expect(await redeemed.json()).toEqual({ person: '5eed0114-0000-4000-8000-000000000001' });
    expect(standIn.state.statements.some((text) => text.includes('update chat_ticket'))).toBe(true);
  });
});

describe('the frame’s address', () => {
  test('carries the ticket in the fragment and nowhere else of the address', () => {
    const address = frameAddress(CHAT_ORIGIN, TICKET, 'ro');
    const url = new URL(address);
    expect(url.origin).toBe(CHAT_ORIGIN);
    expect(url.pathname).toBe('/');
    expect(url.search).toBe('');
    expect(url.hash).toBe(`#ticket=${TICKET}&lang=ro`);
    expect(address.split('#')[0]).not.toContain(TICKET);
  });
});

describe('the Chat page without the service’s settings', () => {
  test('is off, takes no ticket and touches no database', async () => {
    const page = await loadChatPage(pool, '5eed0114-0000-4000-8000-000000000001', undefined, 'en');
    expect(page).toEqual({ kind: 'off' });
    expect(withContext).not.toHaveBeenCalled();
    expect(issueTicket).not.toHaveBeenCalled();
  });

  test('is a frame with a fresh ticket in the fragment when the service is set', async () => {
    const page = await loadChatPage(pool, '5eed0114-0000-4000-8000-000000000001', SERVICE, 'es');
    expect(page).toEqual({
      kind: 'frame',
      src: `${CHAT_ORIGIN}/#ticket=${TICKET}&lang=es`,
      gates: [],
    });
    expect(issueTicket).toHaveBeenCalledTimes(1);
  });
});

describe('the routes of the chat', () => {
  test('ask chat.use in any place for the Chat tab', () => {
    expect(ROUTES['/chat']?.methods.GET).toMatchObject({
      kind: 'permission',
      permission: 'chat.use',
      anywhere: true,
    });
  });

  test('ask chat.reset_access for the organisation, to read and to post, for the panel', () => {
    for (const method of ['GET', 'POST'] as const) {
      const guard = ROUTES['/admin/chat']?.methods[method];
      expect(guard).toMatchObject({ kind: 'permission', permission: 'chat.reset_access' });
      expect(guard?.kind === 'permission' ? guard.target({}) : undefined).toEqual(organisation());
      expect(guard).not.toHaveProperty('anywhere');
    }
    expect(Object.keys(ROUTES['/admin/chat']?.methods ?? {}).sort()).toEqual(['GET', 'POST']);
  });

  test('use the webhook guard for the ticket hook, by post alone', () => {
    expect(ROUTES['/hooks/chat/ticket']?.methods).toEqual({ POST: { kind: 'webhook' } });
  });
});

interface Drawn {
  status: number;
  body: string;
}

async function draw(
  actor: Actor,
  settings: Readonly<Record<string, string>>,
  secret: string | undefined,
): Promise<Drawn> {
  vi.stubEnv('CHAT_SERVICE_SECRET', secret ?? '');
  const locals: App.Locals = {
    settings: loadSettings(settings),
    requestId: 'example-request-id',
    access: { session: SESSION, person: actor.person, actor, decision: undefined },
    services: () => ({ pool: standIn.pool }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(ChatPage, {
    request: new Request(`${APP_ORIGIN}/chat`, { headers: { 'accept-language': 'en' } }),
    locals,
    partial: false,
  });
  return { status: response.status, body: await response.text() };
}

const WITH_CHAT = { ...FULL, CHAT_ORIGIN };
const MISSIONARY = persona('missionary of season A');
const APPLICANT = persona('applicant of season A');
/** What is not read in the chat, beside its name among the views of Messages (docs/slices/P1-23.md, section 3). */
const BADGE = /Chat\s*<b aria-hidden="true">\s*7\s*<\/b>/;

describe('/chat', () => {
  test('says the chat is not available yet and draws no frame without the settings', async () => {
    const withoutOrigin = await draw(MISSIONARY, FULL, SECRET);
    expect(withoutOrigin.body).toContain('The chat is not available yet');
    expect(withoutOrigin.body).not.toContain('<iframe');
    const withoutSecret = await draw(MISSIONARY, WITH_CHAT, undefined);
    expect(withoutSecret.body).toContain('The chat is not available yet');
    expect(withoutSecret.body).not.toContain('<iframe');
    expect(issueTicket).not.toHaveBeenCalled();
  });

  test('draws the frame at the service’s origin with the ticket in the fragment when set up', async () => {
    const drawn = await draw(MISSIONARY, WITH_CHAT, SECRET);
    expect(drawn.body).not.toContain('The chat is not available yet');
    const frame = /<iframe\b[^>]*\bsrc="([^"]*)"/.exec(drawn.body)?.[1];
    expect(frame?.replaceAll('&amp;', '&')).toBe(`${CHAT_ORIGIN}/#ticket=${TICKET}&lang=en`);
  });
});

describe('the frame of the chat and a notice above it', () => {
  test('a guardian’s notice stands before the frame, which takes what is left of the window', async () => {
    vi.mocked(ownGates).mockResolvedValue([
      { season: '5eed0002-0000-4000-8000-000000000001', name: { en: 'Example Season' } },
    ] as unknown as Awaited<ReturnType<typeof ownGates>>);
    const { body } = await draw(MISSIONARY, WITH_CHAT, SECRET);
    // The layout gives its page's last child the rest of the height (portal.css, `pt--app`).
    expect(body).toMatch(/<body[^>]*class="[^"]*\bpt--app\b/);
    const notice = body.indexOf('Example Season');
    expect(notice).toBeGreaterThan(-1);
    expect(notice).toBeLessThan(body.indexOf('<iframe'));
  });
});

describe('the number of the chat among the views of Messages', () => {
  test('is drawn with the unread total when the chat is set up and the tab is drawn for the person', async () => {
    const drawn = await draw(MISSIONARY, WITH_CHAT, SECRET);
    expect(drawn.body).toMatch(BADGE);
    // And beside Messages in the menu, with what is not read in the notices.
    expect(drawn.body).toMatch(/Messages<\/span>\s*<span class="sh-count[^"]*"[^>]*>\s*7\s*</);
  });

  test('is not drawn, and not read, when the chat is not set up', async () => {
    const drawn = await draw(MISSIONARY, FULL, SECRET);
    expect(drawn.body).not.toMatch(BADGE);
    expect(ownUnread).not.toHaveBeenCalled();
  });

  test('is not drawn, and not read, for a person whose roles draw no Chat tab', async () => {
    const drawn = await draw(APPLICANT, WITH_CHAT, SECRET);
    expect(drawn.body).not.toContain('href="/chat"');
    expect(drawn.body).not.toMatch(BADGE);
    expect(ownUnread).not.toHaveBeenCalled();
    // Control: the same deployment draws the tab for the missionary.
    const control = await draw(MISSIONARY, WITH_CHAT, SECRET);
    expect(control.body).toContain('href="/chat"');
  });

  test('is drawn for no total of 0', async () => {
    vi.mocked(ownUnread).mockResolvedValue(0);
    const drawn = await draw(MISSIONARY, WITH_CHAT, SECRET);
    expect(drawn.body).not.toMatch(BADGE);
  });
});
