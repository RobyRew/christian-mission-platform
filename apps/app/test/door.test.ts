// What `/` draws, and where the addresses of before lead (src/door.ts; docs/slices/P1-23.md, section 2). The guards
// asked are the manifest's own (src/routes.ts), so a person sees at `/` what the guard of that page gives them and
// nothing the door decided by itself. The people are the invented ones of the tests of access.
import { describe, expect, test } from 'vitest';

import { actorOf, PERSONAS, type Persona } from '@platform/core/access/harness';

import { OWN_APPLICATIONS, ownApplicationsAddress } from '../src/components/application/paths.ts';
import { type Door, laterAddress, openDoor, putOff, startInstead, wasPutOff } from '../src/door.ts';
import { type Access, guard, type Loaders, type Session } from '../src/guard.ts';
import { routeOf } from '../src/routes.ts';

const ORIGIN = 'https://app.example.org';
const PASS = '5ca1e001-0000-4000-8000-00000000009f';

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: 1_800_000_000_000,
  handle: 'example',
  verifiedEmail: undefined,
};

function personaNamed(name: string): Persona {
  const found = PERSONAS.find((who) => who.name === name);
  if (found === undefined) throw new Error(`No persona is named ${name}.`);
  return found;
}

interface Browser {
  /** Who is signed in; nothing for a browser without a session. */
  who?: string;
  /** Whether the browser holds an applicant's pass. */
  pass?: boolean;
  /** What the provider answers of the second step, when it is not the persona's own. */
  factor?: boolean | 'unknown';
  /** Whether a role of staff of the person has begun and waits for the second step. */
  waits?: boolean;
  /** Whether "Not now" was pressed in this sign-in. */
  later?: boolean;
}

function loadersOf({ who, pass = false, factor }: Browser): Loaders {
  const persona = who === undefined ? undefined : personaNamed(who);
  return {
    session: () => Promise.resolve(persona === undefined ? undefined : SESSION),
    person: () => Promise.resolve(persona?.person),
    pass: () => Promise.resolve(pass ? PASS : undefined),
    actor: () => Promise.resolve(persona === undefined ? undefined : actorOf(persona)),
    secondFactor: () => Promise.resolve(factor ?? persona?.secondFactor ?? false),
  };
}

function open(browser: Browser, address = '/'): Promise<Door> {
  return openDoor({
    url: new URL(address, ORIGIN),
    loaders: loadersOf(browser),
    waits: () => Promise.resolve(browser.waits ?? false),
    putOff: () => browser.later ?? false,
  });
}

describe('what the door opens', () => {
  test('nobody known: the card', async () => {
    expect(await open({})).toEqual({ opens: 'card' });
  });

  test('a pass alone: their application, with no session and no role of anybody', async () => {
    const door = await open({ pass: true });
    expect(door).toMatchObject({ opens: 'page', pattern: '/applications', step: undefined });
    if (door.opens !== 'page') throw new Error('No page was opened.');
    expect(door.access.pass).toBe(PASS);
    expect(door.access.session).toBeUndefined();
    expect(door.access.actor).toBeUndefined();
  });

  test.each([
    ['system admin', '/admin'],
    ['director', '/admin'],
    ['coordinator of season A', '/admin'],
    ['treasurer of season A', '/admin'],
    ['regional coordinator of region A', '/admin'],
    ['editor', '/admin'],
    // The office holds nothing for somebody who leads one team and nothing more (P1-22, repair 44).
    ['team leader of team A', '/home'],
    ['assistant leader of team A', '/home'],
    ['missionary of season A', '/home'],
    ['alumni of season B', '/home'],
    ['applicant of season A', '/home'],
    ['account without a role', '/home'],
  ])('%s: the page of %s, with what its own guard gives', async (who, pattern) => {
    const door = await open({ who });
    expect(door).toMatchObject({ opens: 'page', pattern, step: undefined });
    if (door.opens !== 'page') throw new Error('No page was opened.');
    const own = await guard({
      entry: routeOf(pattern),
      method: 'GET',
      params: {},
      url: new URL('/', ORIGIN),
      origin: 'pass',
      loaders: loadersOf({ who }),
    });
    if (!own.pass) throw new Error('The guard of the page refused.');
    expect(door.access).toEqual(own.access);
  });

  test('the office opens to nobody the guard of /admin refuses', async () => {
    for (const persona of PERSONAS.filter((each) => each.person !== undefined)) {
      const loaders = loadersOf({ who: persona.name });
      const office = await guard({
        entry: routeOf('/admin'),
        method: 'GET',
        params: {},
        url: new URL('/', ORIGIN),
        origin: 'pass',
        loaders,
      });
      const door = await open({ who: persona.name, later: true });
      const drawn = door.opens === 'page' ? door.pattern : door.opens;
      if (!office.pass) expect([persona.name, drawn]).toEqual([persona.name, '/home']);
    }
  });

  test('a session counts before a pass the browser holds', async () => {
    expect(await open({ who: 'missionary of season A', pass: true })).toMatchObject({
      pattern: '/home',
    });
  });
});

describe('a role of staff the second step holds back', () => {
  const HELD = 'coordinator without a second factor';

  test('the question, once: after "Not now" the own Today, which says so', async () => {
    expect((await open({ who: HELD })).opens).toBe('step');
    expect(await open({ who: HELD, later: true })).toMatchObject({
      opens: 'page',
      pattern: '/home',
      step: 'missing',
    });
  });

  test('a role that has begun and waits is asked for in the same way', async () => {
    const who = 'missionary of season A';
    expect((await open({ who, waits: true })).opens).toBe('step');
    expect(await open({ who, waits: true, later: true })).toMatchObject({
      pattern: '/home',
      step: 'waits',
    });
  });

  test('a provider that does not answer asks nothing and opens no more than the session does', async () => {
    expect(await open({ who: HELD, factor: 'unknown' })).toMatchObject({
      opens: 'page',
      pattern: '/home',
      step: 'unknown',
    });
  });

  test('nobody else is asked', async () => {
    for (const who of ['missionary of season A', 'account without a role', 'system admin']) {
      expect([who, (await open({ who })).opens]).toEqual([who, 'page']);
    }
  });

  test('"Not now" is a link of the door, and comes back to it without the word', async () => {
    const later = laterAddress(new URL('/?lang=ro', ORIGIN));
    expect(await open({ who: HELD }, later)).toEqual({
      opens: 'later',
      path: '/?lang=ro',
      signedInAt: SESSION.signedInAt,
    });
    // Without a session the word means nothing.
    expect(await open({}, later)).toEqual({ opens: 'card' });
  });

  test('is kept for this sign-in alone', () => {
    const kept = new Map<string, { value: string; options: unknown }>();
    const cookies = {
      get: (name: string) => {
        const found = kept.get(name);
        return found === undefined ? undefined : ({ value: found.value } as never);
      },
      set: (name: string, value: unknown, options: unknown) => {
        kept.set(name, { value: String(value), options });
      },
    };
    const settings = { secure: true };
    expect(wasPutOff(cookies, settings, SESSION)).toBe(false);
    putOff(cookies, settings, SESSION.signedInAt);
    expect([...kept.keys()]).toEqual(['__Host-step-later']);
    // It ends with the browser's session: no age is given.
    expect(kept.get('__Host-step-later')?.options).toEqual({
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: true,
    });
    expect(wasPutOff(cookies, settings, SESSION)).toBe(true);
    expect(wasPutOff(cookies, settings, { signedInAt: SESSION.signedInAt + 1 })).toBe(false);
  });
});

describe('an address to come back to', () => {
  const back = `/?returnTo=${encodeURIComponent('/trip?lang=ro')}`;

  test('without a session: the card, whatever pass the browser holds', async () => {
    expect(await open({}, back)).toEqual({ opens: 'card' });
    expect(await open({ pass: true }, back)).toEqual({ opens: 'card' });
  });

  test('with a session: that address', async () => {
    expect(await open({ who: 'missionary of season A' }, back)).toEqual({
      opens: 'way',
      path: '/trip?lang=ro',
    });
  });

  test.each([
    'https://elsewhere.example.net/',
    '//elsewhere.example.net/',
    '/\\elsewhere.example.net/',
    'javascript:alert(1)',
  ])('%s is no address of the app, and is followed by nobody', async (address) => {
    const door = `/?returnTo=${encodeURIComponent(address)}`;
    expect(await open({ who: 'missionary of season A' }, door)).toMatchObject({
      opens: 'page',
      pattern: '/home',
    });
  });
});

describe('the addresses the app started at before', () => {
  const nobody: Access = {
    session: undefined,
    person: undefined,
    actor: undefined,
    decision: undefined,
  };
  const signedIn: Access = { ...nobody, session: SESSION };
  const to = (pattern: string, search: string, access = signedIn): string | undefined =>
    startInstead(pattern, new URL(`${pattern}${search}`, ORIGIN), access);

  test.each(['/home', '/admin', '/more', '/admin/more'])('%s leads to /', (pattern) => {
    expect(to(pattern, '')).toBe('/');
    expect(to(pattern, '?lang=ro&season=example')).toBe('/?lang=ro&season=example');
  });

  test('/applications leads to / for a session, and stays for everybody else', () => {
    expect(to('/applications', '')).toBe('/');
    expect(to('/applications', '?lang=es')).toBe('/?lang=es');
    // Without a session it asks for the code, or shows the application of the pass.
    expect(to('/applications', '', nobody)).toBeUndefined();
    expect(to('/applications', '', { ...nobody, pass: PASS })).toBeUndefined();
    // An email names a season; the list is asked for by name; a pass beside the session is offered to be tied to it.
    expect(to('/applications', '?season=example')).toBeUndefined();
    expect(
      to('/applications', new URL(ownApplicationsAddress(new URL(ORIGIN)), ORIGIN).search),
    ).toBe(undefined);
    expect(to('/applications', new URL(OWN_APPLICATIONS, ORIGIN).search)).toBeUndefined();
    expect(to('/applications', '', { ...signedIn, pass: PASS })).toBeUndefined();
  });

  test('no other page leads there', () => {
    for (const pattern of ['/', '/trip', '/admin/people', '/account']) {
      expect([pattern, to(pattern, '')]).toEqual([pattern, undefined]);
    }
  });
});
