// The door in the middleware (docs/slices/P1-23.md, section 2; src/door.ts, src/site-word.ts): what is drawn at `/`
// without a change of the address, that no cache keeps it, where a read and a post of `/home` and `/admin` go, and the
// cookie the public site reads. The middleware's own `onRequest` is driven as in saved-locale.test.ts, with stand-ins
// of the readers of the session. Every value is invented.
import type { APIContext, MiddlewareHandler } from 'astro';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';

import type { Loaders, Session } from '../src/guard.ts';
import { onRequest } from '../src/middleware.ts';

const PERSON = '3c9e1f7a-52b4-4d0e-8f61-7a2b9c4d5e61';
const SESSION: Session = {
  sub: 'example-account-id',
  signedInAt: Date.now() - 60_000,
  handle: 'ana.example',
  verifiedEmail: 'ana@example.org',
};

/** What the stand-ins of the readers find. */
const found = vi.hoisted(() => ({
  session: true,
  /** An applicant's pass in the browser. */
  pass: false,
  role: undefined as string | undefined,
  /** An actor of the tests of access, with the permissions of their role, in place of `role`. */
  actor: undefined as Actor | undefined,
  factor: true,
}));

vi.mock('astro:middleware', () => ({
  defineMiddleware: (handler: MiddlewareHandler): MiddlewareHandler => handler,
  sequence:
    (...handlers: MiddlewareHandler[]): MiddlewareHandler =>
    (context, next) => {
      const run = async (index: number, drawn?: Parameters<typeof next>[0]): Promise<Response> => {
        const handler = handlers[index];
        if (handler === undefined) return next(drawn);
        const answer = await handler(context, (asked) => run(index + 1, asked));
        if (answer instanceof Response) return answer;
        throw new Error('A handler of the stand-in sequence gave no answer');
      };
      return run(0);
    },
}));

vi.mock('../src/loaders.ts', () => ({
  requestLoaders: (): Loaders => ({
    session: () => Promise.resolve(found.session ? SESSION : undefined),
    person: () => Promise.resolve(PERSON),
    pass: () => Promise.resolve(found.pass ? PERSON : undefined),
    actor: () =>
      Promise.resolve(
        found.actor ??
          ({
            person: PERSON,
            secondFactor: false,
            assignments:
              found.role === undefined
                ? []
                : [{ role: found.role, staff: true, scope: { type: 'org' }, grants: [] }],
          } satisfies Actor),
      ),
    secondFactor: () => Promise.resolve(found.factor),
  }),
}));

vi.mock('../src/applicant.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, savedLocale: () => Promise.resolve(undefined) };
});

vi.mock('../src/components/portal/waiting.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, rolesToOpen: () => Promise.resolve([]) };
});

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
  SITE_COOKIE_DOMAIN: 'example.org',
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.invalid:5432/platform',
};

interface Asked {
  status: number;
  /** Where a 303 leads. */
  location: string | null;
  cached: string | null;
  /** What the page of the answer was asked for: nothing where the address's own page was drawn. */
  drawn: unknown;
  /** Whether a page was drawn at all. */
  reached: boolean;
  locals: App.Locals;
}

/** The cookies of one browser, as the pages read and write them. */
class Browser {
  readonly held = new Map<string, string>();
  readonly set: Record<string, unknown>[] = [];

  async ask(
    address: string,
    method: 'GET' | 'POST' = 'GET',
    more: Readonly<Record<string, string>> = {},
  ): Promise<Asked> {
    const url = new URL(address, ORIGIN);
    const context = {
      request: new Request(url, {
        method,
        headers: {
          accept: 'text/html',
          'accept-language': 'en',
          origin: ORIGIN,
          host: url.host,
          ...more,
        },
      }),
      response: { headers: new Headers() },
      cookies: {
        get: (name: string) => {
          const value = this.held.get(name);
          return value === undefined ? undefined : { value };
        },
        set: (name: string, value: string, options: object) => {
          this.held.set(name, value);
          this.set.push({ name, value, ...options });
        },
        delete: (name: string, options: object) => {
          this.held.delete(name);
          this.set.push({ name, value: undefined, ...options });
        },
      },
      url,
      params: {},
      routePattern: url.pathname,
      locals: {},
      clientAddress: '198.51.100.61',
    } as unknown as APIContext;
    let reached = false;
    let drawn: unknown;
    const response = await onRequest(context, (asked) => {
      reached = true;
      drawn = asked;
      return Promise.resolve(new Response('<p>the page</p>', { status: 200 }));
    });
    if (!(response instanceof Response)) throw new Error('No answer.');
    return {
      status: response.status,
      location: response.headers.get('location'),
      cached: response.headers.get('cache-control'),
      drawn,
      reached,
      locals: context.locals,
    };
  }
}

beforeAll(() => {
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
});
afterAll(() => {
  vi.unstubAllEnvs();
});
beforeEach(() => {
  Object.assign(found, {
    session: true,
    pass: false,
    role: undefined,
    actor: undefined,
    factor: true,
  });
});

describe('what is drawn at /', () => {
  test("the office's Today for a role of staff, else the person's own, under the one address", async () => {
    found.role = 'treasurer';
    const office = await new Browser().ask('/?lang=ro');
    expect(office).toMatchObject({ status: 200, location: null, drawn: '/admin?lang=ro' });
    expect(office.locals.access.actor?.person).toBe(PERSON);

    found.role = undefined;
    const own = await new Browser().ask('/?lang=ro');
    expect(own).toMatchObject({ status: 200, location: null, drawn: '/home?lang=ro' });
  });

  test('the application of a pass, by the page of the applications, with no session', async () => {
    Object.assign(found, { session: false, pass: true });
    const page = await new Browser().ask('/');
    expect(page).toMatchObject({ status: 200, drawn: '/applications' });
    expect(page.locals.access.session).toBeUndefined();
    expect(page.locals.access.pass).toBe(PERSON);
  });

  test('no cache keeps any of it', async () => {
    const seen: (string | null)[] = [];
    for (const who of [
      { role: 'treasurer' },
      { role: undefined },
      { role: 'treasurer', factor: false },
      { session: false, pass: true },
      { session: false, pass: false },
    ]) {
      Object.assign(found, { session: true, pass: false, role: undefined, factor: true }, who);
      seen.push((await new Browser().ask('/')).cached);
    }
    expect(seen).toEqual(seen.map(() => 'no-store'));
  });

  test('the question of the second step once, and after "Not now" the own Today, which says what waits', async () => {
    Object.assign(found, { role: 'treasurer', factor: false });
    const browser = new Browser();
    const asked = await browser.ask('/?lang=en');
    expect(asked.locals.door).toBe('step');
    expect(asked.drawn).toBeUndefined();
    // Nothing of the role is handed to the page that asks.
    expect(asked.locals.access.actor).toBeUndefined();

    const later = await browser.ask('/?step=later&lang=en');
    expect(later).toMatchObject({ status: 303, location: '/?lang=en', reached: false });
    const after = await browser.ask('/?lang=en');
    expect(after.drawn).toBe('/home?lang=en');
    expect(after.locals.stepBack).toBe('missing');
    // Its cookie ends with the browser and is no other site's.
    const kept = browser.set.find((each) => String(each['name']).endsWith('step-later'));
    expect(kept).toMatchObject({ httpOnly: true, sameSite: 'lax', secure: true, path: '/' });
    expect(kept).not.toHaveProperty('maxAge');
  });
});

describe('Money without the second step', () => {
  const leader = (): Actor => {
    const persona = PERSONAS.find((each) => each.name === 'team leader of team A');
    const actor = persona === undefined ? undefined : actorOf(persona);
    if (actor === undefined) throw new Error('The harness has no leader');
    return { ...actor, person: PERSON, secondFactor: false };
  };

  test('is refused as before, and its page is given the person and neither an actor nor a decision', async () => {
    Object.assign(found, { actor: leader(), factor: false });
    for (const address of ['/money', '/portal/money']) {
      const { drawn, locals } = await new Browser().ask(address);
      expect(locals.refused, address).toEqual({ status: 403, error: 'second-factor' });
      expect(drawn, address).toBe('/refused');
      expect(locals.access, address).toMatchObject({
        person: PERSON,
        actor: undefined,
        decision: undefined,
      });
    }
  });

  test('is the one place whose refusal is given the person', async () => {
    const director = PERSONAS.find((each) => each.name === 'director');
    const actor = director === undefined ? undefined : actorOf(director);
    if (actor === undefined) throw new Error('The harness has no director');
    Object.assign(found, { actor: { ...actor, secondFactor: false }, factor: false });
    const { locals } = await new Browser().ask('/people');
    expect(locals.refused?.error).toBe('second-factor');
    expect(locals.access.person).toBeUndefined();
  });
});

describe('the addresses the app started at before', () => {
  test('a read leads to / with its parameters, after the guard of the address', async () => {
    const home = await new Browser().ask('/home?done=task.state&lang=en');
    expect(home).toMatchObject({
      status: 303,
      location: '/?done=task.state&lang=en',
      reached: false,
    });
    // Somebody without a role is refused at the address of the office as before, and led nowhere.
    const refused = await new Browser().ask('/admin');
    expect(refused.location).toBeNull();
    expect(refused.locals.refused?.error).toBe('forbidden');
    found.role = 'treasurer';
    expect(await new Browser().ask('/admin?season=example')).toMatchObject({
      status: 303,
      location: '/?season=example',
    });
  });

  test('a post to the tasks of Today is answered there', async () => {
    const posted = await new Browser().ask('/home?lang=en', 'POST');
    expect(posted).toMatchObject({ status: 200, location: null, reached: true, drawn: undefined });
  });

  test('without a session they lead to the card, with the address to come back to', async () => {
    found.session = false;
    const home = await new Browser().ask('/home?lang=ro');
    expect(home.status).toBe(303);
    expect(home.location).toBe(`/?returnTo=${encodeURIComponent('/home?lang=ro')}`);
    const card = await new Browser().ask(home.location ?? '');
    expect(card.locals.door).toBe('card');
    expect(card.locals.access.session).toBeUndefined();
  });
});

describe('a form sent after its session ended', () => {
  const cardOf = (asked: Asked): URL => {
    if (!(asked.drawn instanceof Request)) throw new Error('No card was drawn.');
    expect(asked.drawn.method).toBe('GET');
    return new URL(asked.drawn.url);
  };

  test('is answered with the card, which comes back to the page of the form', async () => {
    found.session = false;
    const posted = await new Browser().ask('/account?lang=ro', 'POST');
    expect(posted.location).toBeNull();
    expect(posted.locals.door).toBe('ended');
    expect(posted.locals.access.session).toBeUndefined();
    const card = cardOf(posted);
    expect(card.pathname).toBe('/');
    expect(card.searchParams.get('returnTo')).toBe('/account?lang=ro');
  });

  test('comes back to the page the form stood on where the post has none, and to no other site', async () => {
    found.session = false;
    const post = (referer: string): Promise<Asked> =>
      new Browser().ask('/admin/applications/remind', 'POST', { referer });
    const back = async (referer: string): Promise<string | null> =>
      cardOf(await post(referer)).searchParams.get('returnTo');
    expect(await back(`${ORIGIN}/admin/applications?status=new`)).toBe(
      '/admin/applications?status=new',
    );
    for (const elsewhere of [
      'https://elsewhere.example.net/admin',
      'not an address',
      `${ORIGIN}/`,
    ]) {
      expect([elsewhere, await back(elsewhere)]).toEqual([elsewhere, null]);
    }
  });

  test('a script, which asks for no page, keeps the one word', async () => {
    found.session = false;
    const asked = await new Browser().ask('/account', 'POST', { accept: 'application/json' });
    expect(asked).toMatchObject({ status: 401, reached: false });
  });

  test('a post the guard refuses for anything else keeps its word', async () => {
    const foreign = await new Browser().ask('/account', 'POST', {
      origin: 'https://elsewhere.example.net',
    });
    expect(foreign).toMatchObject({ status: 403, reached: false });
    const none = await new Browser().ask('/admin/applications/remind', 'POST');
    expect(none).toMatchObject({ status: 403, reached: false });
  });
});

describe('the word the public site reads', () => {
  const words = (browser: Browser): Record<string, unknown>[] =>
    browser.set.filter((each) => each['name'] === 'signed-in');

  test('is set beside the session for the shared domain, and says nothing of who it is', async () => {
    const browser = new Browser();
    await browser.ask('/');
    expect(words(browser)).toHaveLength(1);
    expect(words(browser)[0]).toMatchObject({
      value: 'yes',
      domain: 'example.org',
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
    });
  });

  test("is `edit` for whoever passes the guard of the pages' editor, and `/` asks again", async () => {
    const as = (name: string): void => {
      const persona = PERSONAS.find((each) => each.name === name);
      if (persona === undefined) throw new Error(`No persona is named ${name}.`);
      found.actor = actorOf(persona);
    };
    const word = async (name: string, factor = true): Promise<unknown> => {
      const browser = new Browser();
      as(name);
      found.factor = factor;
      await browser.ask('/');
      return browser.held.get('signed-in');
    };
    expect(await word('editor')).toBe('edit');
    expect(await word('treasurer of season A')).toBe('yes');
    // The guard asks for the second step, so the word waits for it as well.
    expect(await word('editor', false)).toBe('yes');

    found.factor = true;
    const browser = new Browser();
    as('editor');
    await browser.ask('/');
    as('missionary of season A');
    await browser.ask('/');
    expect(browser.held.get('signed-in')).toBe('yes');
  });

  test('is taken away by the first page that finds the session ended', async () => {
    const browser = new Browser();
    await browser.ask('/');
    found.session = false;
    await browser.ask('/account');
    expect(browser.held.has('signed-in')).toBe(false);
    expect(words(browser).at(-1)).toMatchObject({ value: undefined, domain: 'example.org' });
  });

  test('is not set for a browser nobody signed in with', async () => {
    found.session = false;
    const browser = new Browser();
    await browser.ask('/');
    expect(browser.set).toEqual([]);
  });
});
