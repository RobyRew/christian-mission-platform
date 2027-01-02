// docs/slices/P1-22.md, 3.1, "The second step": what was typed in a form whose act asks a fresh sign-in is held
// sealed for the person, the browser and the page of the form, given once, never with a secret or a file; and a post
// refused for its old sign-in alone is answered with its own page, the post itself reaching no page.
//
// The database is a stand-in that keeps the rows in memory; its own rules (15 minutes, five an account, who may
// reach it) are packages/db/test/held-forms.integration.test.ts. Every value is invented.
import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { type HeldRow, keepHeldForm, takeHeldForm } from '@platform/db/held-forms';
import { LOGTO_ACR } from '@robyrew/astro-logto';
import type { APIContext, MiddlewareHandler, MiddlewareNext } from 'astro';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import type { Session } from '../src/guard.ts';
import {
  accountMarkOf,
  hasTyped,
  HELD_FORMS,
  heldFields,
  heldForm,
  type Holder,
  holdForm,
  markOf,
  openFields,
  sealFields,
} from '../src/held-form.ts';
import { onRequest } from '../src/middleware.ts';
import { ROUTES } from '../src/routes.ts';
import { loadSettings } from '../src/settings.ts';

vi.mock('astro:middleware', () => ({
  defineMiddleware: (handler: MiddlewareHandler): MiddlewareHandler => handler,
  sequence:
    (...handlers: MiddlewareHandler[]): MiddlewareHandler =>
    (context, next) => {
      const run = async (index: number, payload?: Parameters<MiddlewareNext>[0]) => {
        const handler = handlers[index];
        if (handler === undefined) return next(payload);
        const answer = await handler(context, (carried) => run(index + 1, carried));
        if (answer instanceof Response) return answer;
        throw new Error('A handler of the stand-in sequence gave no answer');
      };
      return run(0);
    },
}));

/** Who the request comes from, for the loaders of the guard. */
const world: { session: Session | undefined; actor: Actor | undefined } = {
  session: undefined,
  actor: undefined,
};
vi.mock('../src/loaders.ts', () => ({
  requestLoaders: () => ({
    session: () => Promise.resolve(world.session),
    person: () => Promise.resolve(world.actor?.person),
    pass: () => Promise.resolve(undefined),
    actor: () => Promise.resolve(world.actor),
    secondFactor: () => Promise.resolve(true),
  }),
}));
vi.mock('../src/applicant.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, savedLocale: () => Promise.resolve(undefined) };
});
vi.mock('@platform/db/held-forms', () => ({ keepHeldForm: vi.fn(), takeHeldForm: vi.fn() }));

const ORIGIN = 'https://app.example.org';
const ENV: Readonly<Record<string, string>> = {
  APP_ORIGIN: ORIGIN,
  ORG_NAME: 'Example Missions',
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN: 'https://example.org',
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.invalid:5432/platform',
};
const settings = loadSettings(ENV);
const SECRET = 'session-secret-of-an-example-0001';
const HOLDER: Holder = {
  account: 'user-ana',
  browser: 'b'.repeat(43),
  address: '/admin/roles',
};
const typed = (): URLSearchParams =>
  new URLSearchParams([
    ['action', 'grant'],
    ['email', 'elena@example.org'],
    ['reason', 'She leads the team „Nord” & knows it'],
  ]);

/** The rows the stand-in holds, by the mark they are found by. */
const rows = new Map<string, HeldRow>();
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

beforeAll(() => {
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
});
afterAll(() => {
  vi.unstubAllEnvs();
});
beforeEach(() => {
  rows.clear();
  vi.mocked(keepHeldForm).mockReset();
  vi.mocked(keepHeldForm).mockImplementation((_client, row) => {
    rows.set(hex(row.mark), row);
    return Promise.resolve();
  });
  vi.mocked(takeHeldForm).mockReset();
  vi.mocked(takeHeldForm).mockImplementation((_client, mark) => {
    const row = rows.get(hex(mark));
    rows.delete(hex(mark));
    return Promise.resolve(row?.sealed);
  });
  const who = PERSONAS.find((each) => each.name === 'director');
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error('The harness has no director');
  world.actor = { ...actor, secondFactor: true };
  world.session = sessionOf('user-ana', 16);
});

/** A session whose second step was `minutes` ago. */
function sessionOf(sub: string, minutes: number): Session {
  return {
    sub,
    signedInAt: Date.now(),
    handle: 'example_ana',
    verifiedEmail: undefined,
    authenticatedAt: Date.now() - minutes * 60_000,
    acr: LOGTO_ACR.mfa,
    amr: ['pwd', 'mfa'],
  };
}

interface Cookie {
  value: string;
  options: Record<string, unknown>;
}

/** The framework's cookies, over a jar that outlives the request as a browser does. */
function cookiesOver(jar: Map<string, Cookie>): APIContext['cookies'] {
  return {
    get: (name: string) => jar.get(name),
    set: (name: string, value: string, options: Record<string, unknown>) => {
      jar.set(name, { value, options });
    },
  } as unknown as APIContext['cookies'];
}

/** A request as the framework hands it over: `path` matched as `pattern`, from the browser with `jar`. */
function contextOf(
  pattern: string,
  path: string,
  options: {
    method?: string;
    body?: URLSearchParams | string;
    headers?: Record<string, string>;
    params?: Record<string, string>;
    jar?: Map<string, Cookie>;
    type?: string;
  } = {},
): APIContext {
  const {
    method = 'GET',
    body,
    headers = {},
    params = {},
    jar = new Map<string, Cookie>(),
  } = options;
  const url = new URL(path, ORIGIN);
  const text = body?.toString();
  const request = new Request(url, {
    method,
    ...(text === undefined ? {} : { body: text }),
    headers: {
      host: url.host,
      accept: 'text/html,application/xhtml+xml',
      ...(method === 'GET' ? {} : { origin: ORIGIN }),
      ...(text === undefined
        ? {}
        : {
            'content-type': options.type ?? 'application/x-www-form-urlencoded',
            'content-length': String(Buffer.byteLength(text, 'utf8')),
          }),
      ...headers,
    },
  });
  return {
    request,
    url,
    params,
    routePattern: pattern,
    cookies: cookiesOver(jar),
    locals: {
      settings,
      requestId: 'example-request-id',
      access: {
        session: world.session,
        person: undefined,
        actor: world.actor,
        decision: undefined,
      },
      services: () => ({ pool: {} }),
    },
    clientAddress: '198.51.100.40',
  } as unknown as APIContext;
}

describe('the seal of a held form', () => {
  test('opens for its holder with every field in its order', () => {
    const sealed = sealFields(SECRET, HOLDER, typed());
    expect(sealed).toBeDefined();
    expect(Buffer.from(sealed ?? []).includes('elena')).toBe(false);
    expect([...(openFields(SECRET, HOLDER, sealed ?? new Uint8Array()) ?? [])]).toEqual([
      ...typed(),
    ]);
  });

  test.each([
    ['another account', { ...HOLDER, account: 'user-ion' }],
    ['another browser', { ...HOLDER, browser: 'c'.repeat(43) }],
    ['another page', { ...HOLDER, address: '/admin/delegations' }],
  ])('opens for no other holder and is found by none: %s', (_name, other) => {
    const sealed = sealFields(SECRET, HOLDER, typed()) ?? new Uint8Array();
    expect(openFields(SECRET, other, sealed)).toBeUndefined();
    expect(hex(markOf(SECRET, other))).not.toBe(hex(markOf(SECRET, HOLDER)));
  });

  test('opens under no other secret, nor once a byte of it is changed or missing', () => {
    const sealed = sealFields(SECRET, HOLDER, typed()) ?? new Uint8Array();
    expect(openFields('session-secret-of-an-example-0002', HOLDER, sealed)).toBeUndefined();
    for (const at of [0, 1, 13, sealed.length - 1]) {
      const changed = Uint8Array.from(sealed);
      changed[at] = (changed[at] ?? 0) ^ 1;
      expect(openFields(SECRET, HOLDER, changed), `byte ${String(at)}`).toBeUndefined();
    }
    expect(openFields(SECRET, HOLDER, sealed.subarray(0, 20))).toBeUndefined();
  });

  test('two seals of the same fields differ, and a form larger than one that is read is not sealed', () => {
    const [one, two] = [sealFields(SECRET, HOLDER, typed()), sealFields(SECRET, HOLDER, typed())];
    expect(hex(one ?? new Uint8Array())).not.toBe(hex(two ?? new Uint8Array()));
    const large = new URLSearchParams({ reason: 'a'.repeat(65_536) });
    expect(sealFields(SECRET, HOLDER, large)).toBeUndefined();
  });

  test('the marks of an account, of a form and of the seal are of different keys or texts', () => {
    expect(hex(accountMarkOf(SECRET, 'user-ana'))).not.toBe(hex(markOf(SECRET, HOLDER)));
    expect(hex(accountMarkOf(SECRET, 'user-ana'))).toBe(hex(accountMarkOf(SECRET, 'user-ana')));
    expect(hex(accountMarkOf(SECRET, 'user-ion'))).not.toBe(hex(accountMarkOf(SECRET, 'user-ana')));
  });
});

describe('what may be held', () => {
  test('every page of the list is a page of the panel that takes a post', () => {
    for (const pattern of Object.keys(HELD_FORMS)) {
      const route = ROUTES[pattern];
      expect(route?.methods.POST, pattern).toBeDefined();
      expect(route?.methods.GET, pattern).toBeDefined();
    }
  });

  test('every page that asks a recent sign-in of its post is in the list, or has no page of its own', () => {
    const asking = Object.entries(ROUTES)
      .filter(([, route]) => (route.methods.POST as { recent?: true } | undefined)?.recent === true)
      .map(([pattern]) => pattern);
    const without = asking.filter((pattern) => !Object.hasOwn(HELD_FORMS, pattern));
    // Three routes that answer a post alone: two files, and a button of a person's page.
    expect(without).toEqual([
      '/admin/applications/export/file',
      '/everyone/export/file',
      '/admin/people/[person]/suspension',
    ]);
    for (const pattern of without) expect(ROUTES[pattern]?.methods.GET, pattern).toBeUndefined();
  });

  test('no field of the list is a secret or a file', () => {
    // `document` of the export says which kind of document an expense has: a choice among four words, and no file.
    const names = Object.entries(HELD_FORMS).flatMap(([pattern, fields]) =>
      fields.filter((name) => pattern !== '/admin/money/export/packs' || name !== 'document'),
    );
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      expect(name).not.toMatch(/pass|secret|token|code|key|pin|otp|file|photo|image|document/i);
    }
  });

  test('a field that is not named, and a page that is not, hold nothing', () => {
    const form = typed();
    form.append('password', 'example-password');
    form.append('confirm', 'yes');
    expect([...heldFields('/admin/roles', form)]).toEqual([...typed()]);
    expect([...heldFields('/admin/money/teams', form)]).toEqual([]);
    expect([...heldFields('constructor', form)]).toEqual([]);
  });

  test('a revocation has nothing typed in it, a grant has', () => {
    const held = (fields: URLSearchParams) => ({ fields, asks: true, kept: true });
    expect(hasTyped(held(new URLSearchParams('action=revoke&id=1')))).toBe(false);
    expect(hasTyped(held(new URLSearchParams('action=grant&email=')))).toBe(false);
    expect(hasTyped(held(typed()))).toBe(true);
  });
});

describe('holding and giving a form', () => {
  test('gives it back once, to the page it was typed on, whatever its language', async () => {
    const jar = new Map<string, Cookie>();
    const post = contextOf('/admin/roles', '/admin/roles', { method: 'POST', body: typed(), jar });
    expect(await holdForm(post, 'user-ana')).toMatchObject({ asks: true, kept: true });
    // The step ended the session and began another of the same account.
    world.session = sessionOf('user-ana', 0);

    const elsewhere = contextOf('/admin/delegations', '/admin/delegations', { jar });
    expect(await heldForm(elsewhere)).toBeUndefined();

    const back = contextOf('/admin/roles', '/admin/roles?lang=ro', { jar });
    const given = await heldForm(back);
    expect([...(given?.fields ?? [])]).toEqual([...typed()]);
    expect(given).toMatchObject({ asks: false });
    expect(back.locals.held).toBe(given);

    expect(await heldForm(contextOf('/admin/roles', '/admin/roles', { jar }))).toBeUndefined();
  });

  test('gives it to no other account and to no other browser', async () => {
    const jar = new Map<string, Cookie>();
    await holdForm(
      contextOf('/admin/roles', '/admin/roles', { method: 'POST', body: typed(), jar }),
      'user-ana',
    );
    world.session = sessionOf('user-ion', 0);
    expect(await heldForm(contextOf('/admin/roles', '/admin/roles', { jar }))).toBeUndefined();
    world.session = sessionOf('user-ana', 0);
    expect(await heldForm(contextOf('/admin/roles', '/admin/roles'))).toBeUndefined();
    const other = new Map([['__Host-held-form', { value: 'c'.repeat(43), options: {} }]]);
    expect(
      await heldForm(contextOf('/admin/roles', '/admin/roles', { jar: other })),
    ).toBeUndefined();
    expect(rows.size).toBe(1);
  });

  test('the value of the browser is a cookie no script reads, for 15 minutes', async () => {
    const jar = new Map<string, Cookie>();
    await holdForm(
      contextOf('/admin/roles', '/admin/roles', { method: 'POST', body: typed(), jar }),
      'user-ana',
    );
    const cookie = jar.get('__Host-held-form');
    expect(cookie?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookie?.options).toEqual({
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: true,
      maxAge: 900,
    });
  });

  test('only a read of the page takes it: no HEAD of a link checker, and none without a cookie asks', async () => {
    const jar = new Map<string, Cookie>();
    await holdForm(
      contextOf('/admin/roles', '/admin/roles', { method: 'POST', body: typed(), jar }),
      'user-ana',
    );
    expect(
      await heldForm(contextOf('/admin/roles', '/admin/roles', { method: 'HEAD', jar })),
    ).toBeUndefined();
    await heldForm(contextOf('/admin/roles', '/admin/roles'));
    expect(takeHeldForm).not.toHaveBeenCalled();
  });

  test('promises nothing when the database does not answer or the body is no form', async () => {
    vi.mocked(keepHeldForm).mockRejectedValueOnce(new Error('no answer'));
    const lost = contextOf('/admin/roles', '/admin/roles', { method: 'POST', body: typed() });
    const answer = await holdForm(lost, 'user-ana');
    expect(answer).toMatchObject({ asks: true, kept: false });
    expect([...answer.fields]).toEqual([...typed()]);

    const file = contextOf('/admin/roles', '/admin/roles', {
      method: 'POST',
      body: '--x\r\n\r\n--x--',
      type: 'multipart/form-data; boundary=x',
    });
    expect(await holdForm(file, 'user-ana')).toMatchObject({ kept: false });
    expect(rows.size).toBe(0);
  });
});

describe('a post refused for its old sign-in', () => {
  interface Reached {
    methods: string[];
    held: App.Locals['held'][];
  }
  /** The page behind the middleware: it says which requests reach it, as the framework hands them on. */
  function page(context: APIContext): { next: MiddlewareNext; reached: Reached } {
    const reached: Reached = { methods: [], held: [] };
    return {
      reached,
      next: (payload) => {
        const request = payload instanceof Request ? payload : context.request;
        reached.methods.push(typeof payload === 'string' ? payload : request.method);
        reached.held.push(context.locals.held);
        expect(request.headers.get('content-length')).toBe(
          request.method === 'POST' ? context.request.headers.get('content-length') : null,
        );
        return Promise.resolve(new Response('the page', { status: 200 }));
      },
    };
  }
  async function answer(context: APIContext): Promise<{ response: Response; reached: Reached }> {
    const { next, reached } = page(context);
    const response = await onRequest(context, next);
    if (!(response instanceof Response)) throw new Error('The middleware gave no answer');
    return { response, reached };
  }

  test('is answered with its page as a read, 403, with what was typed held', async () => {
    const { response, reached } = await answer(
      contextOf('/admin/roles', '/admin/roles?lang=ro', { method: 'POST', body: typed() }),
    );
    expect(response.status).toBe(403);
    expect(await response.text()).toBe('the page');
    expect(reached.methods).toEqual(['GET']);
    expect(reached.held[0]).toMatchObject({ asks: true, kept: true });
    expect([...(reached.held[0]?.fields ?? [])]).toEqual([...typed()]);
    expect(rows.size).toBe(1);
  });

  test('with a second step of a moment ago reaches its page as the post it is, and holds nothing', async () => {
    world.session = sessionOf('user-ana', 14);
    const { response, reached } = await answer(
      contextOf('/admin/roles', '/admin/roles', { method: 'POST', body: typed() }),
    );
    expect(response.status).toBe(200);
    expect(reached.methods).toEqual(['POST']);
    expect(reached.held).toEqual([undefined]);
    expect(rows.size).toBe(0);
  });

  test.each([
    ['of a program, which asks for no page', '/admin/roles', { accept: 'application/json' }],
    ['of a post without a page of its own', '/admin/applications/export/file', {}],
  ])('keeps the one word of the refusal: %s', async (_name, pattern, headers) => {
    const { response, reached } = await answer(
      contextOf(pattern, pattern, { method: 'POST', body: typed(), headers }),
    );
    expect(response.status).toBe(403);
    expect(await response.text()).toContain('recent-sign-in');
    expect(reached.methods).toEqual([]);
    expect(rows.size).toBe(0);
  });

  test('of a page whose form has nothing typed asks for the step the same way, and holds nothing', async () => {
    const jar = new Map<string, Cookie>();
    const { response, reached } = await answer(
      contextOf('/admin/requests', '/admin/requests', {
        method: 'POST',
        body: new URLSearchParams({ action: 'close', id: 'example-request' }),
        jar,
      }),
    );
    expect(response.status).toBe(403);
    expect(await response.text()).toBe('the page');
    expect(reached.methods).toEqual(['GET']);
    expect(reached.held[0]).toMatchObject({ asks: true, kept: false });
    expect([...(reached.held[0]?.fields ?? [])]).toEqual([]);
    expect(jar.size).toBe(0);
    expect(rows.size).toBe(0);
  });

  test('from another site, or by someone without the right, is refused as before and holds nothing', async () => {
    const foreign = await answer(
      contextOf('/admin/roles', '/admin/roles', {
        method: 'POST',
        body: typed(),
        headers: { origin: 'https://elsewhere.example.org' },
      }),
    );
    expect(await foreign.response.text()).toContain('origin');

    const who = PERSONAS.find((each) => each.name === 'treasurer of the organisation');
    const actor = who === undefined ? undefined : actorOf(who);
    if (actor === undefined) throw new Error('The harness has no treasurer');
    world.actor = { ...actor, secondFactor: true };
    const without = await answer(
      contextOf('/admin/roles', '/admin/roles', { method: 'POST', body: typed() }),
    );
    expect(without.response.status).toBe(403);
    expect(await without.response.text()).not.toContain('the page');
    expect(rows.size).toBe(0);
  });
});
