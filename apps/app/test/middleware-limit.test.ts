/**
 * The sign-in limit as the middleware applies it (docs/slices/P0-02c.md, part 2, decision 26; the lead's
 * ruling 13): the middleware's own `onRequest`, driven with a stand-in of the framework's context, takes a
 * token of the sign-in bucket for `/auth/sign-in`, `/auth/step-up` (docs/slices/P1-02.md, part 2, rulings 13
 * and 25) and `/auth/callback` only, and answers the 21st from one address with 429 and `Retry-After`.
 * limit.test.ts tests the bucket itself; this file tests that the middleware hands it the three routes and
 * no other. It also tests the two other things the middleware does
 * past the guard: it draws the door at `/` (docs/slices/P1-23.md, section 2), and the receiver it makes for `/hooks/idp` is given
 * the deployment's list (decision 32, ruling 9).
 *
 * The framework's `astro:middleware` is replaced by the two functions the middleware takes from it, each as
 * the framework runs it: `defineMiddleware` gives the handler back, `sequence` runs the handlers in order,
 * each one's `next` calling the next handler and the last one's calling the route. Every value is invented.
 */
import { createHmac } from 'node:crypto';

import type { APIContext, MiddlewareHandler, MiddlewareNext } from 'astro';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

import { IDENTITY_PATHS } from '@platform/core/identity';

import { onRequest } from '../src/middleware.ts';
import { POST as receiveEvent } from '../src/pages/hooks/idp.ts';
import { STEP_UP_PATH } from '../src/step-up.ts';
import { LARGE_BODY_BYTES, readUploadForm, UploadRefusal } from '../src/upload.ts';

vi.mock('astro:middleware', () => ({
  defineMiddleware: (handler: MiddlewareHandler): MiddlewareHandler => handler,
  sequence:
    (...handlers: MiddlewareHandler[]): MiddlewareHandler =>
    (context, next) => {
      const run = async (index: number): Promise<Response> => {
        const handler = handlers[index];
        if (handler === undefined) return next();
        const answer = await handler(context, () => run(index + 1));
        if (answer instanceof Response) return answer;
        throw new Error('A handler of the stand-in sequence gave no answer');
      };
      return run(0);
    },
}));

const ORIGIN = 'https://app.example.org';

/** The one account the deployment lists (decision 32). */
const LISTED = 'acct-listed-0001';

/**
 * Every setting `loadSettings` needs, with invented values in form; no proxy is trusted, and the
 * deployment lists one account.
 */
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
  APP_TRUSTED_PROXIES: '',
  APP_SIGNIN_ALLOWED_SUBS: LISTED,
};

/** The figure of decision 26: twenty sign-ins at once from one address. */
const CAPACITY = 20;

/** The cookies of a browser that holds none. */
const NO_COOKIES = { get: () => undefined, set: () => undefined, delete: () => undefined };

/** What the route answers once the middleware lets the request through. */
const ROUTE_STATUS = 299;

/**
 * A stand-in of the framework's context for a request of `method` to `path`, matched by the router as
 * `pattern`, from the socket peer `peer`. The middleware reads these fields of it and writes `locals`.
 */
function contextOf(pattern: string, method: string, peer: string): APIContext {
  const url = new URL(pattern, ORIGIN);
  // A post comes from the service's own origin, so that the guard's check of origins lets it by.
  const headers = new Headers(method === 'POST' ? { origin: ORIGIN, host: url.host } : {});
  const request = new Request(url, { method, headers });
  const context = {
    request,
    url,
    params: {},
    routePattern: pattern,
    locals: {},
    cookies: NO_COOKIES,
    clientAddress: peer,
  };
  return context as unknown as APIContext;
}

/** The route behind the middleware, counting the requests that reach it. */
function route(): { next: MiddlewareNext; reached: () => number } {
  let count = 0;
  return {
    next: () => {
      count += 1;
      return Promise.resolve(new Response(null, { status: ROUTE_STATUS }));
    },
    reached: () => count,
  };
}

/** The answer of the middleware to one request; the test fails when it gives none. */
async function answer(context: APIContext, next: MiddlewareNext): Promise<Response> {
  const given = await onRequest(context, next);
  if (!(given instanceof Response)) throw new Error('The middleware gave no answer');
  return given;
}

// The clock stands still from the first request on, since the middleware makes its buckets then and each keeps the
// clock it was made with: a bucket gives tokens back as time passes, and on a slow machine thousands of requests take
// long enough for some to come back.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date', 'performance'] });
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('the middleware applies the sign-in limit (ruling 13, decision 26)', () => {
  test.each([
    ['the sign-in', IDENTITY_PATHS.signIn, '198.51.100.21'],
    ['the callback', IDENTITY_PATHS.callback, '198.51.100.22'],
    ['the step-up', STEP_UP_PATH, '198.51.100.27'],
  ])(
    '%s: twenty pass, the 21st from the address is 429 with Retry-After',
    async (_name, path, peer) => {
      const { next, reached } = route();
      for (let index = 1; index <= CAPACITY; index += 1) {
        const passed = await answer(contextOf(path, 'GET', peer), next);
        expect(passed.status, `request ${index}`).toBe(ROUTE_STATUS);
      }

      const refused = await answer(contextOf(path, 'GET', peer), next);

      expect(refused.status).toBe(429);
      const retryAfter = Number(refused.headers.get('retry-after'));
      expect(Number.isInteger(retryAfter)).toBe(true);
      expect(retryAfter).toBeGreaterThanOrEqual(1);
      expect(retryAfter).toBeLessThanOrEqual(180);
      expect(reached()).toBe(CAPACITY);

      // Another address still passes: the refusal is the address's, not the route's.
      const other = await answer(contextOf(path, 'GET', '198.51.100.23'), next);
      expect(other.status).toBe(ROUTE_STATUS);
    },
  );

  test('the sign-in and the callback take from one bucket', async () => {
    const { next } = route();
    const peer = '198.51.100.24';
    for (let index = 0; index < CAPACITY / 2; index += 1) {
      expect((await answer(contextOf(IDENTITY_PATHS.signIn, 'GET', peer), next)).status).toBe(
        ROUTE_STATUS,
      );
      expect((await answer(contextOf(IDENTITY_PATHS.callback, 'GET', peer), next)).status).toBe(
        ROUTE_STATUS,
      );
    }

    expect((await answer(contextOf(IDENTITY_PATHS.callback, 'GET', peer), next)).status).toBe(429);
    expect((await answer(contextOf(IDENTITY_PATHS.signIn, 'GET', peer), next)).status).toBe(429);
  });

  test('the step-up takes from the bucket of the sign-in: an address that spent it starts neither', async () => {
    const { next, reached } = route();
    const peer = '198.51.100.28';
    for (let index = 0; index < CAPACITY; index += 1) {
      const path = index % 2 === 0 ? STEP_UP_PATH : IDENTITY_PATHS.signIn;
      expect((await answer(contextOf(path, 'GET', peer), next)).status).toBe(ROUTE_STATUS);
    }

    expect((await answer(contextOf(STEP_UP_PATH, 'GET', peer), next)).status).toBe(429);
    expect((await answer(contextOf(IDENTITY_PATHS.signIn, 'GET', peer), next)).status).toBe(429);
    expect(reached()).toBe(CAPACITY);
  });

  test.each([
    ['the sign-out', IDENTITY_PATHS.signOut, 'POST', '198.51.100.25'],
    ['the probe', '/healthz', 'GET', '198.51.100.26'],
  ])(
    '%s takes no token: past twenty, the route is still reached',
    async (_name, path, method, peer) => {
      const { next, reached } = route();
      for (let index = 1; index <= CAPACITY + 5; index += 1) {
        const passed = await answer(contextOf(path, method, peer), next);
        expect(passed.status, `request ${index}`).toBe(ROUTE_STATUS);
      }
      expect(reached()).toBe(CAPACITY + 5);

      // Those requests spent nothing of the address's tokens: its sign-ins all pass.
      for (let index = 1; index <= CAPACITY; index += 1) {
        const signIn = await answer(contextOf(IDENTITY_PATHS.signIn, 'GET', peer), next);
        expect(signIn.status, `sign-in ${index}`).toBe(ROUTE_STATUS);
      }
      expect((await answer(contextOf(IDENTITY_PATHS.signIn, 'GET', peer), next)).status).toBe(429);
    },
  );
});

/**
 * docs/slices/P2-15.md, choice 11, and docs/hardening.md, review H4, P2-15.2: the links' bucket counts per
 * client address and token together, so one caller behind an address that a hosted calendar or a mail
 * provider shares cannot spend the tokens of another person's link fetched through the same address; and a
 * second bucket counts per address for every token together, so made-up tokens from one address are bounded.
 */
describe('the links buckets count by address and token, and by address (P2-15.2)', () => {
  /** The figure of choice 11: 120 requests at once. */
  const LINKS = 120;

  /** A stand-in context for a request to a linked address, with its token where the route reads it. */
  function linkOf(kind: 'feed' | 'unsubscribe', token: string, peer: string): APIContext {
    const feed = kind === 'feed';
    const url = new URL(
      feed ? `/feeds/${token}.ics` : `/unsubscribe?t=${encodeURIComponent(token)}`,
      ORIGIN,
    );
    const context = {
      request: new Request(url),
      url,
      params: feed ? { token } : {},
      routePattern: feed ? '/feeds/[token].ics' : '/unsubscribe',
      locals: {},
      cookies: NO_COOKIES,
      clientAddress: peer,
    };
    return context as unknown as APIContext;
  }

  test.each([
    ['the calendar feed', 'feed', '198.51.100.51'],
    ['the unsubscribe page', 'unsubscribe', '198.51.100.52'],
  ] as const)(
    '%s: one token spent from an address leaves another token from that address untouched',
    async (_name, kind, peer) => {
      const { next, reached } = route();
      for (let index = 1; index <= LINKS; index += 1) {
        const passed = await answer(linkOf(kind, 'token-of-one-caller-0001', peer), next);
        expect(passed.status, `request ${index}`).toBe(ROUTE_STATUS);
      }
      expect((await answer(linkOf(kind, 'token-of-one-caller-0001', peer), next)).status).toBe(429);

      // Another person's link fetched through the same address still passes.
      expect((await answer(linkOf(kind, 'token-of-another-0002', peer), next)).status).toBe(
        ROUTE_STATUS,
      );
      expect(reached()).toBe(LINKS + 1);
    },
  );

  /** The figure of the second round: 3,000 requests at once from one address, every token together. */
  const ADDRESS = 3_000;

  // docs/hardening.md, review H4, second round: counted by address and token alone, one address could send
  // any number of requests with tokens it made up. The address's budget for every token now bounds them.
  test.each([
    ['the calendar feed', 'feed', '198.51.100.53'],
    ['the unsubscribe page', 'unsubscribe', '198.51.100.54'],
  ] as const)(
    '%s: one address sending a new token each time is refused past the budget of the address',
    async (_name, kind, peer) => {
      const { next, reached } = route();
      for (let index = 1; index <= ADDRESS; index += 1) {
        const passed = await answer(linkOf(kind, `made-up-token-${String(index)}`, peer), next);
        expect(passed.status, `request ${index}`).toBe(ROUTE_STATUS);
      }

      const refused = await answer(linkOf(kind, 'made-up-token-once-more', peer), next);

      expect(refused.status).toBe(429);
      expect(Number(refused.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
      expect(reached()).toBe(ADDRESS);
    },
  );
});

// docs/hardening.md, review H6, P1-S5.5: the page of an invitation's link takes a token of its own buckets
// for every request, read or post, before the guard: a request without a session is sent to the sign-in,
// and counts as well.
describe('the page of an invitation is limited by address and token (H6, P1-S5.5)', () => {
  /** The figure of the invitation's limit: 20 requests at once of one link from one address. */
  const INVITES = 20;

  function inviteOf(token: string, method: 'GET' | 'POST', peer: string): APIContext {
    const url = new URL(`/invite/${token}`, ORIGIN);
    const headers = new Headers(method === 'POST' ? { origin: ORIGIN, host: url.host } : {});
    const context = {
      request: new Request(url, { method, headers }),
      url,
      params: { token },
      routePattern: '/invite/[token]',
      locals: {},
      cookies: NO_COOKIES,
      clientAddress: peer,
    };
    return context as unknown as APIContext;
  }

  test('reads and posts of one link from one address: 20 are let past the limit, the 21st is 429', async () => {
    const { next } = route();
    const peer = '198.51.100.81';
    const token = 'T'.repeat(43);
    for (let index = 1; index <= INVITES; index += 1) {
      const method = index % 2 === 0 ? 'POST' : 'GET';
      const passed = await answer(inviteOf(token, method, peer), next);
      expect(passed.status, `request ${index}`).not.toBe(429);
    }
    const refused = await answer(inviteOf(token, 'POST', peer), next);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect((await answer(inviteOf(token, 'GET', peer), next)).status).toBe(429);

    // Another link from the same address, and the same link from another address, are not held by it.
    expect((await answer(inviteOf('U'.repeat(43), 'GET', peer), next)).status).not.toBe(429);
    expect((await answer(inviteOf(token, 'GET', '198.51.100.82'), next)).status).not.toBe(429);
  });
});

// docs/hardening.md, review H7, files: a large upload holds its place in the room of them all until its answer is made.
// The route here is a stand-in that reads the form as every upload route does, behind a post the guard lets by.
describe('the place of a large upload is given back with its answer (H7, files)', () => {
  const PERSON = 'person-example-uploads';

  /** A post whose form declares more than 1 MiB, from the peer `peer`. */
  async function uploadOf(peer: string): Promise<APIContext> {
    const form = new FormData();
    form.set('file', new File([new Uint8Array(8)], 'example.png'));
    const packed = new Response(form);
    const url = new URL(IDENTITY_PATHS.signOut, ORIGIN);
    return {
      request: new Request(url, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          host: url.host,
          'content-type': packed.headers.get('content-type') ?? '',
          'content-length': String(LARGE_BODY_BYTES + 1),
        },
        body: await packed.arrayBuffer(),
      }),
      url,
      params: {},
      routePattern: IDENTITY_PATHS.signOut,
      locals: {},
      cookies: NO_COOKIES,
      clientAddress: peer,
    } as unknown as APIContext;
  }

  /** What the person's own large upload meets now: `undefined` when it is read, else the status it is refused with. */
  async function refused(): Promise<number | undefined> {
    const context = await uploadOf('198.51.100.90');
    let status: number | undefined;
    await answer(context, async () => {
      await readUploadForm(context.request, PERSON).catch((error: unknown) => {
        status = error instanceof UploadRefusal ? error.status : 0;
      });
      return new Response(null, { status: ROUTE_STATUS });
    });
    return status;
  }

  test('a route that answers, and one that fails after it read the form, leave no place behind', async () => {
    const context = await uploadOf('198.51.100.91');
    const answered = await answer(context, async () => {
      await readUploadForm(context.request, PERSON);
      // The control: while the route works, the person's place is taken.
      expect(await refused()).toBe(503);
      return new Response(null, { status: ROUTE_STATUS });
    });
    expect(answered.status).toBe(ROUTE_STATUS);
    expect(await refused()).toBeUndefined();

    const failing = await uploadOf('198.51.100.92');
    await expect(
      answer(failing, async () => {
        await readUploadForm(failing.request, PERSON);
        expect(await refused()).toBe(503);
        throw new Error('the file could not be stored');
      }),
    ).rejects.toThrow('the file could not be stored');
    expect(await refused()).toBeUndefined();
  });
});

describe('the middleware past the guard (decisions 22 and 32)', () => {
  test('P1-23, 2: `/` without a session and without a pass draws the card, and is kept by no cache', async () => {
    const { next, reached } = route();
    const context = contextOf('/', 'GET', '198.51.100.31');

    const response = await answer(context, next);

    expect(response.status).toBe(ROUTE_STATUS);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(context.locals.door).toBe('card');
    expect(context.locals.access.session).toBeUndefined();
    expect(reached()).toBe(1);
  });

  /**
   * A post of the provider to `/hooks/idp` about `userId`, signed with a key that is not the webhook's,
   * passed through the middleware to the route's own handler.
   */
  async function badlySignedEvent(userId: string): Promise<Response> {
    const body = JSON.stringify({
      hookId: 'hook-example',
      deliveryId: `delivery-${userId}`,
      event: 'User.Deleted',
      params: { userId },
      data: null,
      createdAt: new Date().toISOString(),
    });
    const url = new URL('/hooks/idp', ORIGIN);
    const request = new Request(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(body)),
        'logto-signature-sha-256': createHmac('sha256', 'another-signing-key-example')
          .update(body)
          .digest('hex'),
      },
      body,
    });
    const context = {
      request,
      url,
      params: {},
      routePattern: '/hooks/idp',
      locals: {},
      cookies: NO_COOKIES,
      clientAddress: '198.51.100.32',
    } as unknown as APIContext;
    return answer(context, () => Promise.resolve(receiveEvent(context)));
  }

  test("32: the receiver it makes drops an event about an account the list leaves out, before the helper's checks", async () => {
    const written: string[] = [];
    const output = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
      written.push(String(chunk));
      return true;
    });
    try {
      // The helper refuses the signature of an event about the listed account, and writes a line of it.
      expect((await badlySignedEvent(LISTED)).status).toBe(401);
      expect(written).toHaveLength(1);

      // The same event about an account not listed is dropped and acknowledged as a handled one is, and
      // no line is written of it.
      const dropped = await badlySignedEvent('acct-unlisted-0002');
      expect(dropped.status).toBe(200);
      expect(await dropped.json()).toEqual({ ok: true });
      expect(written).toHaveLength(1);
    } finally {
      output.mockRestore();
    }
  });
});

/**
 * docs/slices/P1-01.md, part 2: nothing this service answers is for a search engine, so every answer leaves
 * with `X-Robots-Tag: noindex`, whatever wrote it: a page or endpoint, the guard's refusal, the bucket's
 * 429, the card of the door, and the 303 the middleware writes after a post.
 */
describe('every answer says noindex', () => {
  test.each([
    ['an answer of a route', '/healthz', 'GET', '198.51.100.41'],
    ['the card of the door', '/', 'GET', '198.51.100.42'],
    ['the refusal of a route not in the manifest', '/nowhere', 'GET', '198.51.100.43'],
    [
      'the refusal of a method the route does not answer',
      IDENTITY_PATHS.signOut,
      'PUT',
      '198.51.100.44',
    ],
  ])('%s', async (_name, path, method, peer) => {
    const { next } = route();

    const response = await answer(contextOf(path, method, peer), next);

    expect(response.headers.get('x-robots-tag')).toBe('noindex');
  });

  test("the bucket's 429", async () => {
    const { next } = route();
    const peer = '198.51.100.45';
    for (let index = 0; index < CAPACITY; index += 1) {
      await answer(contextOf(IDENTITY_PATHS.signIn, 'GET', peer), next);
    }

    const refused = await answer(contextOf(IDENTITY_PATHS.signIn, 'GET', peer), next);

    expect(refused.status).toBe(429);
    expect(refused.headers.get('x-robots-tag')).toBe('noindex');
  });

  test('the 303 after a post that changed something', async () => {
    const context = contextOf('/healthz', 'GET', '198.51.100.46');
    const next: MiddlewareNext = () => {
      context.locals.seeOther = '/admin/seasons?done=save';
      return Promise.resolve(new Response('the page', { status: 200 }));
    };

    const response = await answer(context, next);

    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/admin/seasons?done=save');
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
  });
});

/**
 * docs/slices/P1-02.md, part 2, ruling 42: nothing this service answers is for a shared cache, so every
 * answer that says nothing of caching leaves with `Cache-Control: no-store`, whatever wrote it; an answer
 * that set its own keeps it.
 */
describe('every answer is marked not to be stored', () => {
  test.each([
    ['an answer of a route', '/healthz', 'GET', '198.51.100.51'],
    ['the card of the door', '/', 'GET', '198.51.100.52'],
    ['the refusal of a route not in the manifest', '/nowhere', 'GET', '198.51.100.53'],
    [
      'the refusal of a method the route does not answer',
      IDENTITY_PATHS.signOut,
      'PUT',
      '198.51.100.54',
    ],
  ])('%s', async (_name, path, method, peer) => {
    const { next } = route();

    const response = await answer(contextOf(path, method, peer), next);

    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  test("the bucket's 429", async () => {
    const { next } = route();
    const peer = '198.51.100.55';
    for (let index = 0; index < CAPACITY; index += 1) {
      await answer(contextOf(IDENTITY_PATHS.signIn, 'GET', peer), next);
    }

    const refused = await answer(contextOf(IDENTITY_PATHS.signIn, 'GET', peer), next);

    expect(refused.status).toBe(429);
    expect(refused.headers.get('cache-control')).toBe('no-store');
  });

  test("a sign-in's redirect to the provider, which sets the pending session's cookies", async () => {
    const context = contextOf(IDENTITY_PATHS.signIn, 'GET', '198.51.100.56');
    const next: MiddlewareNext = () =>
      Promise.resolve(
        new Response(null, {
          status: 302,
          headers: {
            location: 'https://id.example.org/oidc/auth?client_id=app',
            'set-cookie': '__Host-sid_rt=%2F; Path=/; HttpOnly; Secure; SameSite=Lax',
          },
        }),
      );

    const response = await answer(context, next);

    expect(response.status).toBe(302);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  test('the 303 after a post that changed something', async () => {
    const context = contextOf('/healthz', 'GET', '198.51.100.57');
    const next: MiddlewareNext = () => {
      context.locals.seeOther = '/admin/seasons?done=save';
      return Promise.resolve(new Response('the page', { status: 200 }));
    };

    const response = await answer(context, next);

    expect(response.status).toBe(303);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  test('an answer that sets its own caching keeps it', async () => {
    const context = contextOf('/healthz', 'GET', '198.51.100.58');
    const next: MiddlewareNext = () =>
      Promise.resolve(
        new Response('a published file', {
          status: 200,
          headers: { 'cache-control': 'public, max-age=60' },
        }),
      );

    const response = await answer(context, next);

    expect(response.headers.get('cache-control')).toBe('public, max-age=60');
  });
});
