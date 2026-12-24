// Rules of P2-02 (docs/hardening.md, "The rules their builders named", "P2-02 — the portal's shell") that
// live in apps/app: the navigation of the portal as data (src/portal/nav.ts), what installs it
// (src/portal/install.ts), its service worker (src/portal/worker.ts), the sign-out on every device and the
// guard of /admin/requests. Each refusal has its control beside it, the same call for someone the rule lets
// through. Every name is invented.
import { runInNewContext } from 'node:vm';

import { describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';
import tokens from '@platform/ui/tokens.css?raw';

import { signOutEverywhere } from '../src/components/portal/actions.ts';
import { GET as getIcon } from '../src/pages/icons/[icon].ts';
import {
  hexOf,
  installColours,
  isMark,
  isPictureName,
  manifestOf,
  pictureOf,
  SPLASH_SCREENS,
  splashName,
} from '../src/portal/install.ts';
import {
  opensPanel,
  PORTAL_PAGES,
  type PortalNavContext,
  portalBackOf,
  portalSees,
  portalSideBar,
  portalTabBar,
} from '../src/portal/nav.ts';
import { OFFLINE_CACHE, serviceWorkerScript } from '../src/portal/worker.ts';
import type * as Routes from '../src/routes.ts';
import { type Guard, organisation, routeOf } from '../src/routes.ts';

// Patterns whose GET answers with the staff guard while they are listed: a way to draw a page the person
// does not see without naming a permission.
const closed = vi.hoisted(() => new Set<string>());

vi.mock('../src/routes.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof Routes>();
  return {
    ...actual,
    routeOf: (pattern: string) =>
      closed.has(pattern)
        ? { methods: { GET: actual.STAFF }, page: true }
        : actual.routeOf(pattern),
  };
});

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

function contextOf(actor: Actor | undefined, pattern: string): PortalNavContext {
  return {
    actor,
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

describe('portalTabBar and portalSideBar (nav.ts)', () => {
  const patterns = (links: { pattern: string }[]) => links.map((link) => link.pattern);

  test('the tab bar draws a tab whose root page is in the manifest and seen, and More always', () => {
    closed.clear();
    const open = patterns(portalTabBar(contextOf(NO_ROLE, '/home')));
    expect(open).toContain('/portal/team');
    expect(open).toContain('/more');
    // A tab with no root in the manifest, or one the person does not see, is not drawn.
    expect(open).not.toContain('/chat');
    expect(patterns(portalTabBar(contextOf(DIRECTOR, '/home')))).toContain('/chat');
    closed.add('/portal/team');
    closed.add('/more');
    try {
      const shut = patterns(portalTabBar(contextOf(NO_ROLE, '/home')));
      expect(shut).not.toContain('/portal/team');
      expect(shut).toContain('/more');
      expect(shut).toContain('/home');
    } finally {
      closed.clear();
    }
  });

  test('a side bar group with no items is not drawn', () => {
    closed.clear();
    const groupsOf = (actor: Actor) =>
      portalSideBar(contextOf(actor, '/home')).map((group) => group.group);
    expect(groupsOf(NO_ROLE)).toContain('yours');
    for (const [pattern, page] of Object.entries(PORTAL_PAGES)) {
      if (page.group === 'yours') closed.add(pattern);
    }
    try {
      const groups = groupsOf(NO_ROLE);
      expect(groups).not.toContain('yours');
      expect(groups).toContain('season');
    } finally {
      closed.clear();
    }
  });
});

describe('portalBackOf (nav.ts)', () => {
  test('a page of the lists of More whose parent is /home goes back to /more on a phone', () => {
    const back = portalBackOf(contextOf(NO_ROLE, '/account'));
    expect(back?.href).toBe('/more');
    expect(back?.label).toBe(t('panel.page.more'));
    // The notifications open from the bell of every page, and are in no list: they lead back home.
    expect(portalBackOf(contextOf(NO_ROLE, '/notifications'))?.href).toBe('/home');
  });

  test('a page whose parent is another page goes back to it, and a tab root has no link back', () => {
    expect(portalBackOf(contextOf(NO_ROLE, '/account/sessions'))?.href).toBe('/account');
    expect(portalBackOf(contextOf(NO_ROLE, '/notifications/settings'))?.href).toBe(
      '/notifications',
    );
    for (const pattern of ['/home', '/more', '/portal/team']) {
      expect([pattern, portalBackOf(contextOf(NO_ROLE, pattern))]).toEqual([pattern, undefined]);
    }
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
    ];

    test('serves only the listed names, each a PNG (three of them drawn)', () => {
      for (const name of SERVED) expect([name, isPictureName(name)]).toEqual([name, true]);
      for (const name of ['icon-192.png', 'apple-touch-icon.png', SERVED[3] ?? '']) {
        const file = pictureOf(name);
        expect(file?.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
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

  test('names the portal after ORG_NAME', () => {
    const manifest = manifestOf('Example Team', 'en');
    expect(manifest['name']).toBe('Example Team: your portal');
    expect(manifest['start_url']).toBe('/home');
  });

  test('keeps the organisation as short name up to 12 graphemes and falls back to Your portal past them', () => {
    expect(manifestOf('Example Team', 'en')['short_name']).toBe('Example Team');
    expect(manifestOf('Example Teams', 'en')['short_name']).toBe('Your portal');
    // Counted as a reader sees letters: a letter with its accent is one, though it is two code points.
    const accented = 'é'.repeat(12);
    expect(manifestOf(accented, 'en')['short_name']).toBe(accented);
    expect(manifestOf(`${accented}e`, 'en')['short_name']).toBe('Your portal');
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
  test('revokes every session of the account, naming the account and no session', async () => {
    const revoked: string[] = [];
    await signOutEverywhere(
      {
        revokeUser: (sub: string) => {
          revoked.push(sub);
          return Promise.resolve();
        },
      },
      'sub-example-1',
    );
    expect(revoked).toEqual(['sub-example-1']);
  });
});

describe('the guard of /admin/requests (routes.ts)', () => {
  test('GET and POST hold exports.people for the organisation, with no condition and no recent sign-in asked of the list', () => {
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
    }
  });
});
