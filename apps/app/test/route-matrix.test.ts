import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

import { METHODS } from '@platform/core/routes';
import { ROLES } from '@platform/core/access/catalogue';
import { IDENTITY_PATHS } from '@platform/core/identity';
import {
  actorOf,
  PERSONAS,
  type Persona,
  PLACES,
  TARGET_A,
  TARGET_B,
} from '@platform/core/access/harness';

import { guard, type Loaders, type Outcome } from '../src/guard.ts';
import { PUBLIC, ROUTES, type RouteEntry } from '../src/routes.ts';
import { expectedOutcome, paramsOf, reduce, urlFor } from './support/expected.ts';
import { FIXTURE } from './support/fixture.ts';

const TARGETS = [TARGET_A, TARGET_B];

/** Loaders that answer as the persona: no session for the visitor, the persona's person and second factor. */
function loadersOf(who: Persona, overrides: Partial<Loaders> = {}): Loaders {
  return {
    session: () =>
      Promise.resolve(
        who.person === undefined
          ? undefined
          : {
              sub: `sub-${who.person}`,
              signedInAt: 0,
              handle: `handle-${who.person}`,
              verifiedEmail: undefined,
            },
      ),
    person: () => Promise.resolve(who.person),
    // No persona holds an applicant's pass: what one opens is the subject of applicant-pass.test.ts.
    pass: () => Promise.resolve(undefined),
    actor: () => {
      const actor = actorOf(who);
      return Promise.resolve(actor === undefined ? undefined : { ...actor, secondFactor: false });
    },
    secondFactor: () => Promise.resolve(who.secondFactor),
    ...overrides,
  };
}

function persona(name: string): Persona {
  const found = PERSONAS.find((each) => each.name === name);
  if (found === undefined) throw new Error(`No persona named ${name}.`);
  return found;
}

async function call(
  pattern: string,
  entry: RouteEntry | undefined,
  method: string,
  who: Persona,
  target = TARGET_A,
  overrides: Partial<Loaders> = {},
): Promise<Outcome> {
  return guard({
    entry,
    method,
    params: paramsOf(target),
    url: urlFor(pattern, target),
    // The matrix is of who may do what: every request in it comes from a page of the service.
    origin: 'pass',
    loaders: loadersOf(who, overrides),
  });
}

async function compare(manifest: Readonly<Record<string, RouteEntry>>): Promise<number> {
  let compared = 0;
  for (const [pattern, entry] of Object.entries(manifest)) {
    for (const method of METHODS) {
      for (const who of PERSONAS) {
        for (const target of TARGETS) {
          const url = urlFor(pattern, target);
          const outcome = await call(pattern, entry, method, who, target);
          expect(
            reduce(outcome, url),
            `${method} ${pattern} as ${who.name} on ${target.season}`,
          ).toEqual(expectedOutcome(entry, method, who, target, url));
          compared += 1;
        }
      }
    }
  }
  return compared;
}

function perCall(manifest: Readonly<Record<string, RouteEntry>>): number {
  return Object.keys(manifest).length * METHODS.length * PERSONAS.length * TARGETS.length;
}

describe('the route matrix over the manifest of app', () => {
  test('gives every entry, method, persona and target the outcome the plan gives', async () => {
    const compared = await compare(ROUTES);
    expect(Object.keys(ROUTES).length).toBeGreaterThan(0);
    expect(compared).toBe(perCall(ROUTES));
  });
});

describe('the route matrix over the fixture manifest', () => {
  test('holds one entry of each kind of guard and a route that holds a condition', () => {
    expect(Object.keys(FIXTURE)).toHaveLength(8);
    const kinds = new Set(
      Object.values(FIXTURE).flatMap((entry) =>
        Object.values(entry.methods).map((each) => each.kind),
      ),
    );
    expect([...kinds].sort()).toEqual(['permission', 'public', 'session', 'webhook']);
  });

  test('gives every entry, method, persona and target the outcome the plan gives', async () => {
    const compared = await compare(FIXTURE);
    expect(compared).toBe(8 * 6 * PERSONAS.length * 2);
    expect(compared).toBe(perCall(FIXTURE));
  });
});

describe('the named cases of the route matrix', () => {
  const admin = FIXTURE['/admin/seasons'];
  const season = FIXTURE['/seasons/[season]/testimonials'];
  const account = FIXTURE['/account'];
  const inbox = FIXTURE['/inbox'];
  const closed = FIXTURE['/inbox-closed'];

  test('redirects the visitor from a page to the sign-in path with the address as returnTo', async () => {
    const outcome = await call('/account', account, 'GET', persona('visitor'));
    expect(outcome.pass).toBe(false);
    const url = urlFor('/account', TARGET_A);
    const expected = new URL(IDENTITY_PATHS.signIn, url);
    expected.searchParams.set('returnTo', '/account?from=matrix');
    expect(reduce(outcome, url)).toEqual({ redirect: expected.href });
    expect(reduce(await call('/account', account, 'HEAD', persona('visitor')), url)).toEqual({
      redirect: expected.href,
    });
  });

  test('answers 401 to the visitor on a write to a page and on a read of what is no page', async () => {
    const visitor = persona('visitor');
    const url = urlFor('/account', TARGET_A);
    expect(reduce(await call('/admin/seasons', admin, 'POST', visitor), url)).toEqual({
      status: 401,
      error: 'unauthenticated',
    });
    expect(
      reduce(await call('/seasons/[season]/testimonials', season, 'GET', visitor), url),
    ).toEqual({ status: 401, error: 'unauthenticated' });
  });

  test('lets the public route and the webhook route pass for the visitor', async () => {
    const url = urlFor('/status', TARGET_A);
    const visitor = persona('visitor');
    expect(reduce(await call('/status', FIXTURE['/status'], 'GET', visitor), url)).toEqual({
      pass: true,
    });
    expect(reduce(await call('/hooks/ping', FIXTURE['/hooks/ping'], 'POST', visitor), url)).toEqual(
      { pass: true },
    );
  });

  test('lets the account without a role reach only the session route', async () => {
    const who = persona('account without a role');
    const url = urlFor('/account', TARGET_A);
    expect(reduce(await call('/account', account, 'GET', who), url)).toEqual({ pass: true });
    for (const [pattern, entry] of [
      ['/admin/seasons', admin],
      ['/seasons/[season]/testimonials', season],
      ['/inbox', inbox],
      ['/inbox-closed', closed],
    ] as const) {
      expect(reduce(await call(pattern, entry, 'GET', who), url)).toEqual({
        status: 403,
        error: 'forbidden',
      });
    }
  });

  test('refuses a role held in season B in season A and lets it pass in season B', async () => {
    const who = persona('coordinator of season B');
    const pattern = '/seasons/[season]/testimonials';
    const inA = urlFor(pattern, TARGET_A);
    const inB = urlFor(pattern, TARGET_B);
    expect(reduce(await call(pattern, season, 'POST', who, TARGET_A), inA)).toEqual({
      status: 403,
      error: 'forbidden',
    });
    expect(reduce(await call(pattern, season, 'POST', who, TARGET_B), inB)).toEqual({
      pass: true,
    });
  });

  test('tells a staff role without a second factor so where the same role with one passes', async () => {
    const url = urlFor('/admin/seasons', TARGET_A);
    expect(
      reduce(
        await call('/admin/seasons', admin, 'GET', persona('coordinator of the organisation')),
        url,
      ),
    ).toEqual({ pass: true });
    expect(
      reduce(
        await call('/admin/seasons', admin, 'GET', persona('coordinator without a second factor')),
        url,
      ),
    ).toEqual({ status: 403, error: 'second-factor' });

    const pattern = '/seasons/[season]/testimonials';
    const seasonUrl = urlFor(pattern, TARGET_A);
    expect(
      reduce(await call(pattern, season, 'GET', persona('team leader of team A')), seasonUrl),
    ).toEqual({ pass: true });
    expect(
      reduce(
        await call(pattern, season, 'GET', persona('team leader without a second factor')),
        seasonUrl,
      ),
    ).toEqual({ status: 403, error: 'second-factor' });
  });

  test('passes a way that exists only under a condition when the route holds it, and refuses it otherwise', async () => {
    const url = urlFor('/inbox', TARGET_A);
    const treasurer = persona('treasurer of the organisation');
    expect(reduce(await call('/inbox', inbox, 'GET', treasurer), url)).toEqual({ pass: true });
    expect(reduce(await call('/inbox-closed', closed, 'GET', treasurer), url)).toEqual({
      status: 403,
      error: 'forbidden',
    });
    const director = persona('director');
    expect(reduce(await call('/inbox-closed', closed, 'GET', director), url)).toEqual({
      pass: true,
    });
  });

  test('answers 405 with the methods the entry names, HEAD beside GET', async () => {
    const outcome = await call('/status', FIXTURE['/status'], 'POST', persona('director'));
    expect(outcome).toMatchObject({ pass: false, status: 405, error: 'method-not-allowed' });
    const allow = 'allow' in outcome ? (outcome.allow ?? '') : '';
    expect(
      allow
        .split(',')
        .map((method) => method.trim())
        .sort(),
    ).toEqual(['GET', 'HEAD']);
  });

  test('answers 404 for a route the manifest does not name', async () => {
    const outcome = await call('/nothing', undefined, 'GET', persona('director'));
    expect(outcome).toMatchObject({ pass: false, status: 404, error: 'not-found' });
  });

  test('answers 404 for a season parameter that is no id, before anything is asked of the person', async () => {
    const outcome = await guard({
      entry: season,
      method: 'GET',
      params: { season: 'not-an-id' },
      url: new URL('https://app.example.org/seasons/not-an-id/testimonials'),
      origin: 'pass',
      loaders: loadersOf(persona('director'), {
        person: () => Promise.reject(new Error('The person was read.')),
      }),
    });
    expect(outcome).toMatchObject({ pass: false, status: 404, error: 'not-found' });
  });

  test('answers 503 when the second factor is unknown and only a staff role could give the permission', async () => {
    const who = persona('coordinator of the organisation');
    const url = urlFor('/admin/seasons', TARGET_A);
    const outcome = await call('/admin/seasons', admin, 'GET', who, TARGET_A, {
      secondFactor: () => Promise.resolve('unknown' as const),
    });
    expect(reduce(outcome, url)).toEqual({ status: 503, error: 'identity-provider-unavailable' });
  });

  test('uses the places of the harness for the two targets', () => {
    expect(TARGET_A.season).toBe(PLACES.seasonA);
    expect(TARGET_B.season).toBe(PLACES.seasonB);
  });
});

describe('expectedOutcome', () => {
  const entry: RouteEntry = {
    methods: {
      GET: {
        kind: 'permission',
        permission: 'seasons.manage',
        target: () => ({}),
      },
    },
    page: true,
  };
  const url = new URL('https://app.example.org/x?a=1');

  test('gives a plain yes, a refusal and a missing second factor for the staff personas', () => {
    expect(expectedOutcome(entry, 'GET', persona('director'), TARGET_A, url)).toEqual({
      pass: true,
    });
    expect(
      expectedOutcome(entry, 'GET', persona('treasurer of the organisation'), TARGET_A, url),
    ).toEqual({ status: 403, error: 'forbidden' });
    expect(
      expectedOutcome(entry, 'GET', persona('coordinator without a second factor'), TARGET_A, url),
    ).toEqual({ status: 403, error: 'second-factor' });
    expect(
      expectedOutcome(entry, 'GET', persona('team leader without a second factor'), TARGET_A, url),
    ).toEqual({ status: 403, error: 'forbidden' });
  });

  test('gives second-factor to a staff persona without one exactly where the same persona with one would pass', () => {
    const entries = Object.values(FIXTURE);
    let compared = 0;
    for (const each of entries) {
      for (const method of METHODS) {
        for (const who of PERSONAS) {
          if (who.person === undefined) continue;
          for (const target of TARGETS) {
            const given = expectedOutcome(each, method, who, target, urlFor('/x', target));
            const withFactor = expectedOutcome(
              each,
              method,
              { ...who, secondFactor: true },
              target,
              urlFor('/x', target),
            );
            compared += 1;
            const isSecondFactor = 'error' in given && given.error === 'second-factor';
            const staffWithout =
              who.role !== undefined && ROLES[who.role].staff && !who.secondFactor;
            const guardKind = Object.values(each.methods).some((one) => one.kind === 'permission');
            if (isSecondFactor) {
              expect(staffWithout).toBe(true);
              expect(withFactor).not.toEqual(given);
            }
            // Where the factor is all that stands between the persona and a pass, the word is that one.
            if (staffWithout && 'pass' in withFactor && !('pass' in given)) {
              expect(isSecondFactor).toBe(true);
            }
            if (!guardKind) expect(isSecondFactor).toBe(false);
          }
        }
      }
    }
    expect(compared).toBe(entries.length * METHODS.length * (PERSONAS.length - 1) * 2);
  });

  test('gives second-factor only where the route holds the conditions of the way the factor would open', () => {
    const who = persona('treasurer of the organisation');
    const withoutFactor: Persona = { ...who, secondFactor: false };
    const closed = FIXTURE['/inbox-closed'];
    const holding = FIXTURE['/inbox'];
    if (closed === undefined || holding === undefined)
      throw new Error('The fixture lacks the inbox.');
    // With a second factor the Treasurer reaches the inbox only under a condition. Where the route holds
    // it, the factor is all that is missing; where it does not, a factor would change nothing.
    expect(expectedOutcome(holding, 'GET', who, TARGET_A, url)).toEqual({ pass: true });
    expect(expectedOutcome(holding, 'GET', withoutFactor, TARGET_A, url)).toEqual({
      status: 403,
      error: 'second-factor',
    });
    expect(expectedOutcome(closed, 'GET', who, TARGET_A, url)).toEqual({
      status: 403,
      error: 'forbidden',
    });
    expect(expectedOutcome(closed, 'GET', withoutFactor, TARGET_A, url)).toEqual({
      status: 403,
      error: 'forbidden',
    });
  });

  test('knows a public route as a pass and an unnamed method as 405', () => {
    const open: RouteEntry = { methods: { GET: PUBLIC } };
    expect(expectedOutcome(open, 'GET', persona('visitor'), TARGET_A, url)).toEqual({ pass: true });
    expect(expectedOutcome(open, 'HEAD', persona('visitor'), TARGET_A, url)).toEqual({
      pass: true,
    });
    expect(expectedOutcome(open, 'DELETE', persona('visitor'), TARGET_A, url)).toEqual({
      status: 405,
      error: 'method-not-allowed',
    });
  });

  test('is written without the function that decides access', () => {
    const source = readFileSync(new URL('./support/expected.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/access\/authorize/);
    expect(source).not.toMatch(/\bauthorize\s*\(/);
  });
});
