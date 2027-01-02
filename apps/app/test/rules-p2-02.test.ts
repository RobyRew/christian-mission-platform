// Rules of P2-02 (docs/hardening.md, "The rules their builders named", "P2-02 — the portal's shell") that
// live in apps/app: what the portal's navigation shows (src/portal/nav.ts; its places are in
// portal-places.test.ts), what installs it
// (src/portal/install.ts), its service worker (src/portal/worker.ts), the sign-out on every device and the
// guard of /admin/requests. Each refusal has its control beside it, the same call for someone the rule lets
// through. Every name is invented.
import { runInNewContext } from 'node:vm';
import { inflateSync } from 'node:zlib';

import type { RouteContext } from '@robyrew/astro-logto';
import type pg from 'pg';
import { describe, expect, test } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';
import { colourIn } from '@platform/ui/theme-colour';
import tokens from '@platform/ui/tokens.css?raw';

import { signOutEverywhere } from '../src/components/portal/actions.ts';
import { GET as getIcon } from '../src/pages/icons/[icon].ts';
import { backOf, type NavContext } from '../src/panel/nav.ts';
import {
  hexOf,
  installColours,
  isMark,
  isPictureName,
  manifestOf,
  pictureOf,
  SPLASH_SCREENS,
  splashLinks,
  splashName,
} from '../src/portal/install.ts';
import { opensPanel, ownPages, portalSees } from '../src/portal/nav.ts';
import { OFFLINE_CACHE, serviceWorkerScript } from '../src/portal/worker.ts';
import { type Guard, organisation, routeOf } from '../src/routes.ts';

const t = translator('en');

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return actor;
}

const DIRECTOR = persona('director');
const NO_ROLE = persona('account without a role');
const NO_FACTOR = persona('coordinator without a second factor');
const GOES = persona('missionary of season A');

function contextOf(actor: Actor, pattern: string): NavContext {
  const who = { name: undefined, roles: actor, team: false, leads: [] };
  return {
    actor: { ...actor, assignments: [] },
    own: ownPages(who, false),
    place: { pattern, params: {} },
    t,
    url: new URL('https://app.example.org/home'),
  };
}

describe('portalSees (nav.ts)', () => {
  test('session and public routes are open to every signed-in person, with an actor or without', () => {
    expect(portalSees(NO_ROLE, '/home', {})).toBe(true);
    expect(portalSees(undefined, '/home', {})).toBe(true);
    expect(portalSees(NO_ROLE, '/offline', {})).toBe(true);
    expect(portalSees(undefined, '/offline', {})).toBe(true);
  });

  test('any other guard needs the actor: closed without one and to an actor without the permission, open to one who holds it', () => {
    expect(portalSees(undefined, '/admin/people', {})).toBe(false);
    expect(portalSees(NO_ROLE, '/admin/people', {})).toBe(false);
    expect(portalSees(DIRECTOR, '/admin/people', {})).toBe(true);
  });

  test('a pattern that is no route is seen by no one', () => {
    expect(portalSees(DIRECTOR, '/no/such/page', {})).toBe(false);
    expect(portalSees(undefined, '/no/such/page', {})).toBe(false);
  });
});

describe('opensPanel (nav.ts)', () => {
  test('is true only for an actor whose roles open /admin once a second factor is assumed', () => {
    expect(opensPanel(DIRECTOR)).toBe(true);
    // The session has no second factor yet; the panel itself leads to the step that gives it.
    expect(opensPanel(NO_FACTOR)).toBe(true);
    expect(opensPanel(NO_ROLE)).toBe(false);
    expect(opensPanel(undefined)).toBe(false);
  });
});

const wayBack = (context: NavContext) => backOf(context, {}, undefined);

describe('the way back of a person’s own pages (panel/nav.ts)', () => {
  test('the person’s own settings, opened from every page, lead back to Today', () => {
    expect(wayBack(contextOf(NO_ROLE, '/me'))).toEqual({
      label: t('panel.place.today'),
      href: '/',
    });
  });

  test('a page whose parent is another page goes back to it, and a place of the bar has no link back', () => {
    // The steps of the settings, and the addresses their sections had, stand under the settings.
    for (const pattern of ['/account/second-factor', '/account/data', '/notifications/settings']) {
      expect([pattern, wayBack(contextOf(NO_ROLE, pattern))?.href]).toEqual([pattern, '/me']);
    }
    for (const pattern of ['/home', '/trip', '/team', '/notifications']) {
      expect([pattern, wayBack(contextOf(GOES, pattern))]).toEqual([pattern, undefined]);
    }
    // Whoever waits has no menu, so that every page but their one leads back to it.
    expect(wayBack(contextOf(NO_ROLE, '/trip'))?.href).toBe('/');
  });
});

describe(
  'the pictures of /icons/[icon] (install.ts, pages/icons/[icon].ts)',
  { timeout: 120_000 },
  () => {
    const SERVED = [
      'icon-192.png',
      'icon-512.png',
      'apple-touch-icon.png',
      ...SPLASH_SCREENS.map((screen) => splashName(screen)),
      ...SPLASH_SCREENS.map((screen) => splashName(screen, 'dark')),
    ];

    test('serves only the listed names, each a PNG (three of them drawn)', () => {
      for (const name of SERVED) expect([name, isPictureName(name)]).toEqual([name, true]);
      for (const name of ['icon-192.png', 'apple-touch-icon.png', SERVED[3] ?? '']) {
        const file = pictureOf(name);
        expect(file?.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      }
    });

    // docs/slices/P1-23.md, section 6: the first thing an installed app shows, before its first page.
    test('draws a splash picture on the canvas of its set', () => {
      const [screen] = SPLASH_SCREENS;
      if (screen === undefined) throw new Error('No screen');
      // The first pixel of the first row: after the length of the row's filter, one byte.
      const corner = (name: string): string => {
        const file = pictureOf(name) ?? Buffer.alloc(0);
        const at = file.indexOf('IDAT');
        const rows = inflateSync(file.subarray(at + 4, at + 4 + file.readUInt32BE(at - 4)));
        return `#${rows.subarray(1, 4).toString('hex')}`;
      };
      expect(corner(splashName(screen))).toBe(colourIn('light', '--ground'));
      expect(corner(splashName(screen, 'dark'))).toBe(colourIn('dark', '--ground'));
    });

    test('links the pictures of the choice, and those of both sets where nobody chose', () => {
      const chosen = splashLinks('dark');
      expect(chosen.map(({ href }) => href)).toEqual(
        SPLASH_SCREENS.map((screen) => `/icons/${splashName(screen, 'dark')}`),
      );
      expect(chosen.some(({ media }) => media.includes('prefers-color-scheme'))).toBe(false);
      const both = splashLinks(undefined);
      expect(both).toHaveLength(2 * SPLASH_SCREENS.length);
      for (const { href, media } of both) {
        const set = href.includes('-dark-') ? 'dark' : 'light';
        expect(media).toContain(`and (prefers-color-scheme: ${set})`);
      }
    });

    test('answers 404 to any other name, and 200 to a listed one', () => {
      const asked = (icon: string | undefined) =>
        getIcon({ params: { icon } } as unknown as Parameters<typeof getIcon>[0]);
      for (const name of [
        'secret.png',
        'icon-192.png.bak',
        '../icon-192.png',
        'icon-193.png',
        '',
      ]) {
        expect([name, isPictureName(name), pictureOf(name)]).toEqual([name, false, undefined]);
        expect([name, asked(name).status]).toEqual([name, 404]);
      }
      expect(isPictureName(undefined)).toBe(false);
      expect(asked(undefined).status).toBe(404);
      const found = asked('icon-512.png');
      expect(found.status).toBe(200);
      expect(found.headers.get('content-type')).toBe('image/png');
    });

    test('the mark stays inside the safe zone: the circle of radius 0.4 about the centre', () => {
      let marked = 0;
      const steps = 400;
      for (let row = 0; row < steps; row += 1) {
        for (let column = 0; column < steps; column += 1) {
          const x = (column + 0.5) / steps;
          const y = (row + 0.5) / steps;
          if (!isMark(x, y)) continue;
          marked += 1;
          expect(Math.hypot(x - 0.5, y - 0.5)).toBeLessThanOrEqual(0.4);
        }
      }
      // The control: the mark is drawn at all.
      expect(marked).toBeGreaterThan(1000);
    });
  },
);

describe('manifestOf (install.ts)', () => {
  const colourOf = (name: string): string => {
    const found = new RegExp(`${name}:\\s*#([0-9a-fA-F]{6})\\s*;`).exec(tokens)?.[1];
    if (found === undefined) throw new Error(`The theme writes no colour for ${name}`);
    return `#${found.toLowerCase()}`;
  };

  test('names the app after ORG_NAME, and starts it at the door (P1-23, 2)', () => {
    const manifest = manifestOf('Example Team', 'en');
    expect(manifest['name']).toBe('Example Team');
    expect(manifest['start_url']).toBe('/');
    // The identity a phone knows an installed copy by is the one it was installed with: a new one would be a second app.
    expect(manifest['id']).toBe('/home');
  });

  test('keeps the organisation as short name up to 12 graphemes, and the words that fit past them', () => {
    expect(manifestOf('Example Team', 'en')['short_name']).toBe('Example Team');
    expect(manifestOf('Example Teams', 'en')['short_name']).toBe('Example');
    expect(manifestOf('One of the many', 'en')['short_name']).toBe('One of the');
    expect(manifestOf('Extraordinarily', 'en')['short_name']).toBe('Extraordinarily');
    // Counted as a reader sees letters: a letter with its accent is one, though it is two code points.
    const accented = 'é'.repeat(12);
    expect(manifestOf(accented, 'en')['short_name']).toBe(accented);
    expect(manifestOf(`${accented} e`, 'en')['short_name']).toBe(accented);
  });

  test('takes its colours from the tokens of the theme', () => {
    const manifest = manifestOf('Example Team', 'en');
    expect(manifest['background_color']).toBe(colourOf('--ground'));
    expect(manifest['theme_color']).toBe(colourOf('--ground'));
    expect(hexOf(installColours().field)).toBe(colourOf('--mp-brand'));
    expect(hexOf(installColours().paper)).toBe(colourOf('--ground'));
  });
});

describe('the service worker (worker.ts)', { timeout: 60_000 }, () => {
  const ORIGIN = 'https://portal.example.org';

  /** Stand-in caches that keep what is put and added, by absolute address. */
  function makeCaches() {
    const named = new Map<string, Map<string, Response>>();
    const keyOf = (request: string | Request) =>
      new URL(typeof request === 'string' ? request : request.url, ORIGIN).pathname;
    const open = (name: string) => {
      let store = named.get(name);
      if (store === undefined) {
        store = new Map();
        named.set(name, store);
      }
      const kept = store;
      return Promise.resolve({
        match: (request: string | Request) => Promise.resolve(kept.get(keyOf(request))?.clone()),
        put: (request: string | Request, answer: Response) => {
          kept.set(keyOf(request), answer);
          return Promise.resolve();
        },
        add: (request: string) => {
          kept.set(keyOf(request), new Response('body{}'));
          return Promise.resolve();
        },
        addAll: (requests: string[]) => {
          for (const request of requests) kept.set(keyOf(request), new Response('body{}'));
          return Promise.resolve();
        },
        delete: (request: string) => Promise.resolve(kept.delete(keyOf(request))),
        keys: () => Promise.resolve([...kept.keys()].map((key) => new Request(`${ORIGIN}${key}`))),
      });
    };
    return {
      named,
      open,
      keys: () => Promise.resolve([...named.keys()]),
      delete: (name: string) => Promise.resolve(named.delete(name)),
      match: async (request: string, options?: { cacheName?: string }) =>
        options?.cacheName === undefined
          ? undefined
          : (await open(options.cacheName)).match(request),
    };
  }

  const OFFLINE_PAGE =
    '<html><link rel="stylesheet" href="/_astro/offline.abc123.css"><p>You are offline</p></html>';

  function start(online: boolean) {
    const handlers = new Map<string, (event: unknown) => void>();
    const caches = makeCaches();
    const self = {
      location: { origin: ORIGIN, host: new URL(ORIGIN).host },
      addEventListener: (type: string, handler: (event: unknown) => void) =>
        handlers.set(type, handler),
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve(), matchAll: () => Promise.resolve([]) },
      registration: { showNotification: () => Promise.resolve() },
      crypto: globalThis.crypto,
    };
    const fetchStandIn = (input: string | Request): Promise<Response> => {
      const url = new URL(typeof input === 'string' ? input : input.url, ORIGIN);
      if (url.pathname === '/offline') return Promise.resolve(new Response(OFFLINE_PAGE));
      if (!online) return Promise.reject(new TypeError('The network is down'));
      return Promise.resolve(new Response(`<p>The page ${url.pathname} of Example Person</p>`));
    };
    runInNewContext(serviceWorkerScript(), {
      self,
      caches,
      // No queue of writes exists on this device: opening it fails, as the worker expects when none was made.
      indexedDB: {
        open: () => {
          const opening: { error: Error; onerror?: () => void } = { error: new Error('none') };
          setTimeout(() => opening.onerror?.(), 0);
          return opening;
        },
      },
      fetch: fetchStandIn,
      Response,
      Request,
      Headers,
      URL,
      URLSearchParams,
      FormData,
      Intl,
      setTimeout,
    });
    async function dispatch(type: string, event: Record<string, unknown>): Promise<unknown> {
      const waits: Promise<unknown>[] = [];
      let answered: Promise<unknown> | undefined;
      const handler = handlers.get(type);
      if (handler === undefined) throw new Error(`The worker has no ${type} handler`);
      handler({
        ...event,
        waitUntil: (promise: Promise<unknown>) => waits.push(promise),
        respondWith: (promise: Promise<unknown>) => {
          answered = promise;
        },
      });
      const answer = await answered;
      await Promise.all(waits);
      await new Promise((done) => setTimeout(done, 20));
      return answer;
    }
    return { caches, dispatch };
  }

  function navigation(path: string): { request: Request } {
    const request = new Request(new URL(path, ORIGIN));
    Object.defineProperty(request, 'mode', { value: 'navigate' });
    return { request };
  }

  test('keeps /offline and its style sheet at install, and a portal page opened online is not added to them', async () => {
    const online = start(true);
    await online.dispatch('install', {});
    await online.dispatch('fetch', navigation('/home'));
    await online.dispatch('fetch', navigation('/account/sessions'));
    const kept = [...(online.caches.named.get(OFFLINE_CACHE)?.keys() ?? [])].sort();
    expect(kept).toEqual(['/_astro/offline.abc123.css', '/offline']);
  });

  test('answers a portal navigation with the offline page when the network is down, and leaves any other navigation alone', async () => {
    const worker = start(false);
    await worker.dispatch('install', {});
    const answer = await worker.dispatch('fetch', navigation('/home'));
    expect(answer instanceof Response ? await answer.text() : undefined).toBe(OFFLINE_PAGE);
    // Not a page of the portal's manifest: the worker does not answer, the browser's own error stands.
    for (const path of ['/admin/people', '/apply/start', '/healthz']) {
      expect([path, await worker.dispatch('fetch', navigation(path))]).toEqual([path, undefined]);
    }
  });
});

describe('signOutEverywhere (components/portal/actions.ts)', () => {
  // The devices of an account with a person are in rules-p2-12.integration.test.ts, over the database.
  test('of an account without a person names the account alone, asks the database nothing and gives the way out', async () => {
    const asked: string[] = [];
    const answer = new Response(null, { status: 303 });
    const left = await signOutEverywhere(
      {} as RouteContext,
      {
        pool: {} as unknown as pg.Pool,
        auth: {
          signOutEverywhere: (_context, sub) => {
            asked.push(sub);
            return Promise.resolve(answer);
          },
        },
      },
      { sub: 'sub-example-1', person: undefined },
    );
    expect(asked).toEqual(['sub-example-1']);
    expect(left).toBe(answer);
  });
});

describe('the guard of /admin/requests (routes.ts)', () => {
  test('GET and POST hold exports.people for the organisation, with no condition; the post asks a recent sign-in, as the request’s own page does', () => {
    const methods = routeOf('/admin/requests')?.methods as
      Record<string, Guard | undefined> | undefined;
    for (const method of ['GET', 'POST']) {
      const guard = methods?.[method];
      if (guard?.kind !== 'permission') throw new Error(`${method} holds no permission guard`);
      expect([method, guard.permission]).toEqual([method, 'exports.people']);
      expect([method, guard.anywhere === true]).toEqual([method, false]);
      expect([method, guard.holds ?? []]).toEqual([method, []]);
      for (const params of [{}, { request: 'x' }]) {
        expect([method, guard.target(params)]).toEqual([method, organisation()]);
      }
      // docs/slices/P1-22.md, repair 5: the list was a way round the sign-in the request's own page asks.
      expect([method, guard.recent === true]).toEqual([method, method === 'POST']);
      const own = routeOf('/admin/requests/[request]')?.methods as
        Record<string, Guard | undefined> | undefined;
      const its = own?.[method];
      if (its?.kind !== 'permission') throw new Error(`${method} holds no permission guard`);
      expect([method, guard.recent === true]).toEqual([method, its.recent === true]);
    }
  });
});
