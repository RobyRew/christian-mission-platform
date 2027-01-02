// The chat panel's search and its language (docs/slices/P2-14.md; hardening review H1, P2-14.1 and P2-14.3),
// drawn with the container API, with stand-ins of the functions of packages/season/src/chat/store.ts and of
// the transaction under a context:
//
// - the search is a post, as `/admin/people`'s is: the text typed is read from the form, never from the
//   address, and no form or link of the page writes it into an address;
// - the page keeps a `lang` of its address only when it names one of the three languages.
//
// It is a part of the page of the server (docs/slices/P1-23.md, section 4), where a read of whoever keeps the server
// leads on; a Director, who restores access and does not keep the server, has it here alone.
//
// Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import { listResets, requestReset, rosterStates, searchPeople } from '@platform/season/chat/store';

import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import ChatPanelPage from '../src/pages/admin/chat.astro';
import { loadSettings } from '../src/settings.ts';

/** A connection that answers every statement with no row, and the pool that hands it out. */
const standIn = vi.hoisted(() => {
  const empty = (): Promise<{ rows: never[]; rowCount: number }> =>
    Promise.resolve({ rows: [], rowCount: 0 });
  const client = { query: empty, release: (): void => undefined };
  const pool = {
    totalCount: 0,
    connect: (): Promise<typeof client> => Promise.resolve(client),
    query: empty,
    on: (): unknown => pool,
    end: (): Promise<void> => Promise.resolve(),
  };
  return { client, pool };
});

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});

vi.mock('@platform/season/chat/store', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    rosterStates: vi.fn(),
    listResets: vi.fn(),
    searchPeople: vi.fn(),
    requestReset: vi.fn(),
  };
});

const APP_ORIGIN = 'https://app.example.org';
const PATH = '/admin/chat';

/** Every setting of `app` with invented values. */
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

const ADMIN = persona('system admin');
const DIRECTOR = persona('director');

/** The name searched for, and the one person found. */
const TYPED = 'Ilvana Trest';
const FOUND = {
  person: '5eed0114-0000-4000-8000-000000000001',
  givenName: 'Ilvana',
  familyName: 'Trestovar',
};

interface Drawn {
  status: number;
  body: string;
  seeOther: string | undefined;
}

async function draw(path: string, body?: URLSearchParams, actor: Actor = ADMIN): Promise<Drawn> {
  const url = new URL(path, APP_ORIGIN);
  const headers = new Headers({ 'accept-language': 'en' });
  let init: RequestInit = { method: 'GET', headers };
  if (body !== undefined) {
    const text = body.toString();
    headers.set('content-type', 'application/x-www-form-urlencoded');
    headers.set('content-length', String(Buffer.byteLength(text, 'utf8')));
    headers.set('origin', APP_ORIGIN);
    init = { method: 'POST', headers, body: text };
  }
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: { session: SESSION, person: actor.person, actor, decision: undefined },
    services: () => ({ pool: standIn.pool }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(ChatPanelPage, {
    request: new Request(url, init),
    locals,
    partial: false,
  });
  return { status: response.status, body: await response.text(), seeOther: locals.seeOther };
}

/** Every address the page draws: each `href` and each form's `action`, decoded. */
function addressesOf(markup: string): string[] {
  return [...markup.matchAll(/\b(?:href|action)="([^"]*)"/g)].map((found) =>
    decodeURIComponent((found[1] ?? '').replace(/&amp;/g, '&').replace(/\+/g, ' ')),
  );
}

/** The opening tag of the search form (`role="search"`). */
function searchForm(markup: string): string {
  return /<form\b[^>]*role="search"[^>]*>/.exec(markup)?.[0] ?? '';
}

beforeEach(() => {
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    _context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => work(standIn.client)) as unknown as typeof withContext);
  vi.mocked(rosterStates).mockResolvedValue([]);
  vi.mocked(listResets).mockResolvedValue([]);
  vi.mocked(searchPeople).mockResolvedValue([FOUND]);
  vi.mocked(requestReset).mockResolvedValue('5eed0114-0000-4000-8000-0000000000f1');
});

describe('the chat panel’s search', () => {
  test('is a post whose text is read from the form and drawn with 200', async () => {
    const drawn = await draw(PATH, new URLSearchParams({ action: 'search', q: TYPED }));
    expect(drawn.status).toBe(200);
    expect(drawn.seeOther).toBeUndefined();
    expect(searchPeople).toHaveBeenCalledWith(standIn.client, TYPED);
    expect(requestReset).not.toHaveBeenCalled();
    expect(drawn.body).toContain(FOUND.familyName);
    expect(searchForm(drawn.body)).toMatch(/\bmethod="post"/);
  });

  test('writes the text typed into no address of the page', async () => {
    const drawn = await draw(PATH, new URLSearchParams({ action: 'search', q: TYPED }));
    const addresses = addressesOf(drawn.body);
    expect(addresses.length).toBeGreaterThan(0);
    for (const address of addresses) {
      expect(address).not.toContain('Ilvana');
      expect(address).not.toContain('Trest');
    }
  });

  test('reads no text from the address', async () => {
    const address = `${PATH}?q=${encodeURIComponent(TYPED)}`;
    const drawn = await draw(address, undefined, DIRECTOR);
    expect(drawn.status).toBe(200);
    expect(searchPeople).not.toHaveBeenCalled();
    expect(drawn.body).not.toContain(FOUND.familyName);
    // Nor does the address carry it on to the page of the server.
    expect((await draw(address)).seeOther).toBe('/settings/server?part=chat#chat');
  });

  test('leaves a reset as it was: posted with action=reset, it comes back with ?done=reset', async () => {
    const drawn = await draw(PATH, new URLSearchParams({ action: 'reset', person: FOUND.person }));
    expect(requestReset).toHaveBeenCalledWith(standIn.client, FOUND.person);
    expect(searchPeople).not.toHaveBeenCalled();
    expect(drawn.seeOther).toBe('/settings/server?done=reset&part=chat#chat');
  });
});

describe('the chat panel’s language', () => {
  test('keeps a lang of the three in the search form’s address', async () => {
    const drawn = await draw(`${PATH}?lang=ro`, undefined, DIRECTOR);
    expect(searchForm(drawn.body)).toContain(`action="${PATH}?lang=ro"`);
  });

  test('draws no lang that is not one of the three, in no field and no address', async () => {
    const junk = `x${'y'.repeat(300)}`;
    const drawn = await draw(`${PATH}?lang=${junk}`, undefined, DIRECTOR);
    expect(drawn.status).toBe(200);
    expect(drawn.body).not.toContain(junk);
    expect(searchForm(drawn.body)).toContain(`action="${PATH}"`);
  });
});
