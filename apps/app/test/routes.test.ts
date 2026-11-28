import { describe, expect, test } from 'vitest';

import { CONDITIONS, isPermissionKey } from '@platform/core/access/catalogue';
import { isMethod, patternOf } from '@platform/core/routes';

import {
  organisation,
  PUBLIC,
  ROUTE_FILES,
  type RouteEntry,
  ROUTES,
  seasonTarget,
  SESSION,
} from '../src/routes.ts';
import { FIXTURE } from './support/fixture.ts';

const KINDS = ['public', 'webhook', 'session', 'permission'];

describe('the route files of app and the manifest', () => {
  test('are found under src/pages, each named from the service source', () => {
    expect(ROUTE_FILES.length).toBeGreaterThan(0);
    expect(ROUTE_FILES).toContain('./pages/healthz.ts');
    expect(ROUTE_FILES.every((file) => /^\.\/pages\/.+\.(astro|ts)$/.test(file))).toBe(true);
  });

  test('give no two files the same pattern', () => {
    const patterns = ROUTE_FILES.map(patternOf);
    expect(new Set(patterns).size).toBe(patterns.length);
  });

  test('leave no route file without an entry under the pattern of the file', () => {
    const without = ROUTE_FILES.filter((file) => !Object.hasOwn(ROUTES, patternOf(file)));
    expect(without).toEqual([]);
  });

  test('leave no entry without a route file', () => {
    const patterns = new Set(ROUTE_FILES.map(patternOf));
    const without = Object.keys(ROUTES).filter((pattern) => !patterns.has(pattern));
    expect(without).toEqual([]);
  });
});

/** What is wrong with the entries of a manifest, each as a sentence; nothing when all is in form. */
function problemsOf(routes: Readonly<Record<string, RouteEntry>>): string[] {
  const problems: string[] = [];
  for (const [pattern, entry] of Object.entries(routes)) {
    const named = Object.entries(entry.methods);
    if (named.length === 0) problems.push(`${pattern} names no method`);
    if (!['undefined', 'boolean'].includes(typeof entry.page)) {
      problems.push(`${pattern} marks a page with something that is no boolean`);
    }
    for (const [method, guard] of named) {
      const where = `${pattern} ${method}`;
      if (!isMethod(method)) problems.push(`${where} is no method`);
      if (!KINDS.includes(guard.kind)) problems.push(`${where} has a guard of no kind`);
      // A webhook is exempt from the origin check: it takes what its sender posts and nothing else.
      if (guard.kind === 'webhook' && method !== 'POST') {
        problems.push(`${where} is a webhook on a method other than POST`);
      }
      if (guard.kind !== 'permission') continue;
      if (!isPermissionKey(guard.permission)) problems.push(`${where} names no permission`);
      if (typeof guard.target !== 'function') problems.push(`${where} has no target`);
      for (const condition of guard.holds ?? []) {
        if (!(CONDITIONS as readonly string[]).includes(condition)) {
          problems.push(`${where} holds a condition that is none`);
        }
      }
    }
  }
  return problems;
}

describe('every entry of the manifest', () => {
  test('names its methods, gives each a guard of one of the four kinds, and marks a page with a boolean', () => {
    expect(problemsOf(ROUTES)).toEqual([]);
  });

  // The manifest holds only public routes yet, so the checks of a permission guard are run over the
  // fixture of the route matrix too, which has them.
  test('holds, in each permission guard, a key of the catalogue, a target and only known conditions', () => {
    expect(problemsOf(FIXTURE)).toEqual([]);
    const guards = Object.values(FIXTURE).flatMap((entry) => Object.values(entry.methods));
    expect(guards.filter((guard) => guard.kind === 'permission').length).toBeGreaterThan(0);
    expect(guards.some((guard) => guard.kind === 'permission' && guard.holds !== undefined)).toBe(
      true,
    );
  });

  test('is found at fault for each thing these checks look for', () => {
    // Entries the type checker would refuse, as a route file edited without it could hold them.
    const broken = {
      '/none': { methods: {} },
      '/trace': { methods: { TRACE: PUBLIC } },
      '/kind': { methods: { GET: { kind: 'open' } } },
      '/key': {
        methods: { GET: { kind: 'permission', permission: 'everything', target: organisation } },
      },
      '/target': { methods: { GET: { kind: 'permission', permission: 'audit.read' } } },
      '/holds': {
        methods: {
          GET: {
            kind: 'permission',
            permission: 'audit.read',
            target: organisation,
            holds: ['on_tuesdays'],
          },
        },
      },
      '/page': { methods: { GET: PUBLIC }, page: 'yes' },
      '/hooks/read': { methods: { GET: { kind: 'webhook' }, POST: { kind: 'webhook' } } },
    } as unknown as Readonly<Record<string, RouteEntry>>;

    expect(problemsOf(broken)).toEqual([
      '/none names no method',
      '/trace TRACE is no method',
      '/kind GET has a guard of no kind',
      '/key GET names no permission',
      '/target GET has no target',
      '/holds GET holds a condition that is none',
      '/page marks a page with something that is no boolean',
      '/hooks/read GET is a webhook on a method other than POST',
    ]);
  });
});

describe('the target of a route', () => {
  const SEASON = '5ca1e000-0000-4000-8000-00000000000a';

  test('on the organisation names no scope', () => {
    expect(organisation()).toEqual({});
  });

  test('in a season is the season its parameter names, in lower case', () => {
    const target = seasonTarget('season');
    expect(target({ season: SEASON })).toEqual({ season: SEASON });
    expect(target({ season: SEASON.toUpperCase() })).toEqual({ season: SEASON });
  });

  test('in a season is nothing for a parameter that is no id, that is missing, or that has another name', () => {
    const target = seasonTarget('season');
    for (const value of ['summer-2027', '', ` ${SEASON}`, `${SEASON}/x`, SEASON.slice(1)]) {
      expect(target({ season: value }), value).toBeUndefined();
    }
    expect(target({})).toBeUndefined();
    expect(target({ year: SEASON })).toBeUndefined();
    expect(seasonTarget('year')({ year: SEASON })).toEqual({ season: SEASON });
  });
});

describe('the health route in the manifest', () => {
  test('is answered to GET alone and is public', () => {
    const entry = ROUTES['/healthz'];
    expect(entry).toBeDefined();
    expect(Object.keys(entry?.methods ?? {})).toEqual(['GET']);
    expect(entry?.methods.GET).toEqual({ kind: 'public' });
    expect(entry?.page).not.toBe(true);
  });

  test('uses the shared guards without fields as constants', () => {
    expect(PUBLIC).toEqual({ kind: 'public' });
    expect(SESSION).toEqual({ kind: 'session' });
  });
});
