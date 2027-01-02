// What leaves the browser with the session (docs/slices/P1-23.md, section 2): the word the public site reads, and the
// applicant's pass, whose application `/` would draw in place of the card. The routes and the page are the app's own,
// with a stand-in of the session helper. Every value is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import type { APIContext } from 'astro';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { leavePass } from '@platform/apply/pass';

import SessionsPage from '../src/pages/account/sessions.astro';
import { GET as callback } from '../src/pages/auth/callback.ts';
import { POST as signOut } from '../src/pages/auth/sign-out.ts';

vi.mock('@platform/apply/pass', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, leavePass: vi.fn(() => Promise.resolve()) };
});

const ORIGIN = 'https://app.example.org';
const TOKEN = 'p'.repeat(43);
const PASS = '__Host-applicant-pass';
const POOL = { name: 'the pool' };
const SETTINGS = { secure: true, siteCookieDomain: 'example.org' };

/** A browser with a pass and the word, and the helper's answer. */
function browser(answer: () => Promise<Response>, held: Record<string, string> = {}) {
  const cookies = new Map(Object.entries({ [PASS]: TOKEN, 'signed-in': 'edit', ...held }));
  const context = {
    request: new Request(ORIGIN),
    url: new URL(ORIGIN),
    cookies: {
      get: (name: string) => {
        const value = cookies.get(name);
        return value === undefined ? undefined : { value };
      },
      set: (name: string, value: string) => cookies.set(name, value),
      delete: (name: string) => cookies.delete(name),
    },
    locals: {
      settings: SETTINGS,
      services: () => ({ pool: POOL, auth: { signOut: answer, callback: answer } }),
    },
  } as unknown as APIContext;
  return { cookies, context };
}

const answers = (status: number) => () => Promise.resolve(new Response(null, { status }));

beforeEach(() => {
  vi.mocked(leavePass).mockReset();
  vi.mocked(leavePass).mockResolvedValue(undefined);
});

describe('the sign-out', () => {
  test('ends the pass and the word with the session, so that `/` is the card', async () => {
    const { cookies, context } = browser(answers(303));
    expect((await signOut(context)).status).toBe(303);
    expect([...cookies.keys()]).toEqual([]);
    expect(leavePass).toHaveBeenCalledExactlyOnceWith(POOL, TOKEN);
  });

  test('takes the pass from the browser also when the database could not end it', async () => {
    vi.mocked(leavePass).mockRejectedValue(new Error('no connection to db.example.org'));
    const said = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const { cookies, context } = browser(answers(303));
    expect((await signOut(context)).status).toBe(303);
    const lines = said.mock.calls.map(([line]) => String(line)).join('');
    said.mockRestore();
    expect(cookies.has(PASS)).toBe(false);
    expect(lines).toContain('pass not ended');
    expect(lines).not.toContain('db.example.org');
    expect(lines).not.toContain(TOKEN);
  });

  test('that did not end the session leaves both', async () => {
    const { cookies, context } = browser(() => Promise.reject(new Error('no store')));
    const said = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    expect((await signOut(context)).status).toBe(503);
    said.mockRestore();
    expect([...cookies.keys()]).toEqual([PASS, 'signed-in']);
    expect(leavePass).not.toHaveBeenCalled();
  });

  test('asks the database nothing for a browser without a pass, or with a value that is none', async () => {
    for (const value of ['', 'short']) {
      const { context } = browser(answers(303), { [PASS]: value });
      await signOut(context);
    }
    expect(leavePass).not.toHaveBeenCalled();
  });
});

// docs/hardening.md, review H7: it ended at `/` at once, and the sign-in service's session of this browser stayed.
test('the sign-out on every device leaves as the sign-out does, and ends the pass of this browser too', async () => {
  const container = await AstroContainer.create();
  const end = 'https://id.example.org/oidc/session/end';
  const signOutEverywhere = vi.fn((_context: unknown, _sub: string) =>
    Promise.resolve(new Response(null, { status: 303, headers: { location: end } })),
  );
  const locals = {
    settings: { ...SETTINGS, organisation: 'Example Missions', webOrigin: 'https://example.org' },
    requestId: 'example-request-id',
    access: {
      session: { sub: 'example-account', signedInAt: 0, handle: 'example' },
      person: undefined,
      actor: undefined,
      decision: undefined,
    },
    services: () => ({ pool: POOL, auth: { signOutEverywhere } }),
  };
  const answer = await container.renderToResponse(SessionsPage, {
    request: new Request(`${ORIGIN}/account/sessions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': '17',
        cookie: `${PASS}=${TOKEN}`,
      },
      body: 'action=everywhere',
    }),
    locals: locals as never,
  });
  expect(signOutEverywhere).toHaveBeenCalledOnce();
  expect(signOutEverywhere.mock.calls[0]?.[1]).toBe('example-account');
  expect(leavePass).toHaveBeenCalledExactlyOnceWith(POOL, TOKEN);
  expect([answer.status, answer.headers.get('location')]).toEqual([303, end]);
  expect(locals).not.toHaveProperty('seeOther');
});

describe('the callback', () => {
  test.each([
    ['a new session', 302],
    ['an account that is not admitted', 403],
  ])('of %s takes away the word of the session before it, and no pass', async (_, status) => {
    const { cookies, context } = browser(answers(status));
    expect((await callback(context)).status).toBe(status);
    // The pass stays: a sign-in beside it is how an account is tied to an application.
    expect([...cookies.keys()]).toEqual([PASS]);
  });
});
