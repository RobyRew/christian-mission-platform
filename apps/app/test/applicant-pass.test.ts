/**
 * What an applicant's pass opens (docs/slices/P1-19.md, rule 7): the guard over the route table, with loaders
 * that answer as a browser that holds a pass and no session. The person of the pass is a System Admin of the
 * organisation, whose roles the guard has no way to learn from a pass.
 */
import { METHODS, type Method } from '@platform/core/routes';
import { describe, expect, test } from 'vitest';

import { guard, type Loaders, type Outcome, type Session } from '../src/guard.ts';
import { browserValue, dropPass, givePass, keepBrowser, passToken } from '../src/pass.ts';
import { type RouteEntry, ROUTES } from '../src/routes.ts';

const HOLDER = '6f1c1de0-5f4e-4c52-9a0e-0d5c1f2a3b4c';
const OTHER = '6f1c1de0-5f4e-4c52-9a0e-0d5c1f2a3b4d';
const SESSION: Session = {
  sub: 'user-example',
  signedInAt: 0,
  handle: 'example',
  verifiedEmail: undefined,
};

/** Every address a pass opens, with the methods the guard asks for one of a session or a pass. */
const OPENED: Readonly<Record<string, readonly Method[]>> = {
  '/apply': ['GET'],
  '/apply/[season]': ['GET', 'POST'],
  '/apply/[season]/dates.ics': ['GET'],
  '/apply/[season]/file/[asset]': ['GET'],
  '/applications': ['GET', 'POST'],
  '/': ['GET'],
};

/** The ones anyone opens: the form, its posts, the page that asks for a code, and the door (src/door.ts). */
const OPEN_TO_ALL = ['/apply', '/apply/[season]', '/applications', '/'];

interface Asked {
  pass: number;
  actor: number;
  factor: number;
}

function loadersOf(
  answers: { pass?: string; session?: Session; person?: string },
  asked: Asked = { pass: 0, actor: 0, factor: 0 },
): Loaders {
  return {
    session: () => Promise.resolve(answers.session),
    person: () => Promise.resolve(answers.person),
    pass: () => {
      asked.pass += 1;
      return Promise.resolve(answers.pass);
    },
    actor: (person) => {
      asked.actor += 1;
      return Promise.resolve({
        person,
        secondFactor: true,
        assignments: [],
      });
    },
    secondFactor: () => {
      asked.factor += 1;
      return Promise.resolve(true);
    },
  };
}

function ask(
  pattern: string,
  entry: RouteEntry,
  method: string,
  loaders: Loaders,
): Promise<Outcome> {
  const path = pattern.replace(/\[[^\]]+\]/g, HOLDER);
  return guard({
    entry,
    method,
    params: { season: HOLDER, team: HOLDER },
    url: new URL(path, 'https://app.example.org'),
    origin: 'pass',
    loaders,
  });
}

describe('rule 7: the routes a pass opens', () => {
  test('the route table names them, and no other route has their guard', () => {
    const named = Object.entries(ROUTES).flatMap(([pattern, entry]) => {
      const methods = METHODS.filter((method) => entry.methods[method]?.kind === 'applicant');
      return methods.length === 0 ? [] : [[pattern, methods] as const];
    });
    expect(Object.fromEntries(named)).toEqual(OPENED);
    const open = Object.entries(ROUTES).flatMap(([pattern, entry]) =>
      Object.values(entry.methods).some((each) => each.kind === 'applicant' && each.open === true)
        ? [pattern]
        : [],
    );
    expect(new Set(open)).toEqual(new Set(OPEN_TO_ALL));
  });

  test('a pass passes no other guard of the service, and none of them asks for one', async () => {
    let refused = 0;
    for (const [pattern, entry] of Object.entries(ROUTES)) {
      for (const method of METHODS) {
        const taken = entry.methods[method];
        if (taken === undefined) continue;
        const asked: Asked = { pass: 0, actor: 0, factor: 0 };
        const outcome = await ask(pattern, entry, method, loadersOf({ pass: HOLDER }, asked));
        const name = `${method} ${pattern}`;
        if (taken.kind === 'applicant') {
          expect(outcome, name).toEqual({
            pass: true,
            access: {
              session: undefined,
              person: HOLDER,
              pass: HOLDER,
              actor: undefined,
              decision: undefined,
            },
          });
          // No role is loaded, whoever the person is.
          expect(asked, name).toEqual({ pass: 1, actor: 0, factor: 0 });
          continue;
        }
        expect(asked, name).toEqual({ pass: 0, actor: 0, factor: 0 });
        if (taken.kind === 'public' || taken.kind === 'webhook') {
          expect(outcome, name).toMatchObject({ pass: true, access: { person: undefined } });
          continue;
        }
        expect(outcome.pass, name).toBe(false);
        refused += 1;
      }
    }
    expect(refused).toBeGreaterThan(200);
  });
});

describe('the guard of the kind `applicant`', () => {
  const closed: RouteEntry = { methods: { GET: { kind: 'applicant' } }, page: true };
  const open: RouteEntry = {
    methods: { GET: { kind: 'applicant', open: true }, POST: { kind: 'applicant', open: true } },
    page: true,
  };

  test('without a session or a pass a page leads to the one that asks for a code, any other answer is 401', async () => {
    expect(await ask('/apply/x', closed, 'GET', loadersOf({}))).toEqual({
      pass: false,
      redirect: '/applications',
    });
    const endpoint: RouteEntry = { methods: { GET: { kind: 'applicant' } } };
    expect(await ask('/apply/x', endpoint, 'GET', loadersOf({}))).toMatchObject({ status: 401 });
  });

  test('an open one passes anyone, with nobody named; the origin check stands', async () => {
    const outcome = await ask('/apply/x', open, 'POST', loadersOf({}));
    expect(outcome).toMatchObject({
      pass: true,
      access: { session: undefined, person: undefined, pass: undefined },
    });
    const foreign = await guard({
      entry: open,
      method: 'POST',
      params: {},
      url: new URL('https://app.example.org/apply/x'),
      origin: 'origin',
      loaders: loadersOf({ pass: HOLDER }),
    });
    expect(foreign).toMatchObject({ pass: false, status: 403, error: 'origin' });
  });

  test("a session acts as its own person or as nobody, never as the pass's, which is named beside", async () => {
    const both = loadersOf({ session: SESSION, person: OTHER, pass: HOLDER });
    expect(await ask('/apply/x', closed, 'GET', both)).toMatchObject({
      access: { person: OTHER, pass: HOLDER, session: SESSION },
    });
    const nobody = loadersOf({ session: SESSION, pass: HOLDER });
    expect(await ask('/apply/x', closed, 'GET', nobody)).toMatchObject({
      access: { person: undefined, pass: HOLDER, session: SESSION },
    });
  });
});

describe('the two cookies', () => {
  interface Kept {
    value: string;
    options: Record<string, unknown>;
  }

  function jar(): {
    kept: Map<string, Kept>;
    cookies: Parameters<typeof givePass>[0];
  } {
    const kept = new Map<string, Kept>();
    const cookies = {
      get: (name: string) => {
        const found = kept.get(name);
        return found === undefined ? undefined : { value: found.value };
      },
      set: (name: string, value: string, options: Record<string, unknown>) => {
        kept.set(name, { value, options });
      },
      delete: (name: string) => {
        kept.delete(name);
      },
    };
    return { kept, cookies: cookies as unknown as Parameters<typeof givePass>[0] };
  }

  test('are host-only, HttpOnly, SameSite=Lax and secure under the prefix a browser holds them to', () => {
    const { kept, cookies } = jar();
    const settings = { secure: true };
    const token = 'a'.repeat(43);
    givePass(cookies, settings, token);
    const value = keepBrowser(cookies, settings);
    const options = { path: '/', httpOnly: true, sameSite: 'lax', secure: true, maxAge: 86_400 };
    expect([...kept.keys()]).toEqual(['__Host-applicant-pass', '__Host-applicant-browser']);
    for (const each of kept.values()) expect(each.options).toEqual(options);
    expect(passToken(cookies, settings)).toBe(token);
    expect(browserValue(cookies, settings)).toBe(value);
    // A browser keeps its value, and one out of form is made anew.
    expect(keepBrowser(cookies, settings)).toBe(value);
    kept.set('__Host-applicant-browser', { value: 'made up', options: {} });
    expect(keepBrowser(cookies, settings)).toMatch(/^[\w-]{43}$/);
    dropPass(cookies, settings);
    expect([...kept.keys()]).toEqual([]);
  });

  test('on http, for development, have no prefix and are not secure', () => {
    const { kept, cookies } = jar();
    givePass(cookies, { secure: false }, 'b'.repeat(43));
    expect([...kept]).toEqual([
      [
        'applicant-pass',
        { value: 'b'.repeat(43), options: expect.objectContaining({ secure: false }) as unknown },
      ],
    ]);
  });
});
