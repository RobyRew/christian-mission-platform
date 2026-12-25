/**
 * Light, dark or the device's choice in `app` (docs/slices/P1-23.md, section 6): what the middleware leaves in the
 * locals, when it sets or takes away the cookie, and the pages the service writes itself.
 *
 * The middleware's own `onRequest` is driven as in saved-locale.test.ts, with a guard that lets everybody pass.
 */
import type { APIContext, MiddlewareHandler } from 'astro';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { filePage } from '../src/components/apply-file/answer.ts';
import type { Outcome } from '../src/guard.ts';
import { frameDocument, frameOf } from '../src/layouts/frame.ts';
import { onRequest } from '../src/middleware.ts';
import { notAdmittedPage } from '../src/session.ts';
import { loadSettings } from '../src/settings.ts';

const verdict: { outcome: unknown } = vi.hoisted(() => ({ outcome: undefined }));

vi.mock('astro:middleware', () => ({
  defineMiddleware: (handler: MiddlewareHandler): MiddlewareHandler => handler,
  sequence:
    (...handlers: MiddlewareHandler[]): MiddlewareHandler =>
    (context, next) => {
      const run = async (index: number, instead?: unknown): Promise<Response> => {
        const handler = handlers[index];
        if (handler === undefined) return next(instead as never);
        const answer = await handler(context, (other) => run(index + 1, other));
        if (answer instanceof Response) return answer;
        throw new Error('A handler of the stand-in sequence gave no answer');
      };
      return run(0);
    },
}));

vi.mock('../src/guard.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, guard: () => Promise.resolve(verdict.outcome) };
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
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.invalid:5432/platform',
};

const PASSED = { pass: true, access: {} } as unknown as Outcome;
const REFUSED = { pass: false, status: 404, error: 'not-found' } as unknown as Outcome;
const PAGE = { 'Content-Type': 'text/html; charset=utf-8' };

interface Asked {
  cookie?: string;
  method?: string;
  answer?: Response;
}

/** The locals and the cookies of a request, and what the page was asked to be drawn as. */
async function ask(
  address: string,
  { cookie, method = 'GET', answer = new Response('<p></p>', { headers: PAGE }) }: Asked = {},
): Promise<{ appearance: unknown; drawn: unknown; cookies: string[]; response: Response }> {
  const url = new URL(address, ORIGIN);
  const context = {
    request: new Request(url, { method, headers: { accept: 'text/html', origin: ORIGIN } }),
    cookies: {
      get: (name: string) =>
        name === 'appearance' && cookie !== undefined ? { value: cookie } : undefined,
    },
    url,
    params: {},
    routePattern: '/offline',
    locals: {},
    clientAddress: '198.51.100.41',
  } as unknown as APIContext;
  let drawn: unknown = 'no page';
  const response = await onRequest(context, () => {
    drawn = context.locals.appearance;
    return Promise.resolve(answer);
  });
  if (!(response instanceof Response)) throw new Error('No answer');
  return {
    appearance: context.locals.appearance,
    drawn,
    cookies: response.headers.getSetCookie(),
    response,
  };
}

beforeAll(() => {
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
});
afterAll(() => {
  vi.unstubAllEnvs();
});
beforeEach(() => {
  verdict.outcome = PASSED;
});

describe('what the middleware reads', () => {
  test.each([
    ['dark', 'dark'],
    ['light', 'light'],
    ['sepia', undefined],
    [undefined, undefined],
  ])('a cookie of %s is %s, and no cookie is set for it', async (cookie, read) => {
    const { drawn, cookies } = await ask('/offline', cookie === undefined ? {} : { cookie });
    expect(drawn).toBe(read);
    expect(cookies).toEqual([]);
  });

  test('a link that names a choice counts at once, over the cookie', async () => {
    expect((await ask('/offline?appearance=dark', { cookie: 'light' })).drawn).toBe('dark');
    expect((await ask('/offline?appearance=device', { cookie: 'dark' })).drawn).toBeUndefined();
    expect((await ask('/offline?appearance=sepia', { cookie: 'dark' })).drawn).toBe('dark');
  });
});

describe('what the middleware sets', () => {
  test('keeps the choice of a link for a year, for this service alone and out of reach of scripts', async () => {
    expect((await ask('/offline?appearance=dark')).cookies).toEqual([
      'appearance=dark; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax; Secure',
    ]);
  });

  test("takes the cookie away for the device's choice, and sets none for a word that is none", async () => {
    expect((await ask('/offline?appearance=device', { cookie: 'dark' })).cookies).toEqual([
      'appearance=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax; Secure',
    ]);
    expect((await ask('/offline?appearance=sepia')).cookies).toEqual([]);
  });

  test('on a page and on the way to one, and on no file', async () => {
    const away = new Response(null, { status: 302, headers: { Location: '/' } });
    const file = new Response('{}', { headers: { 'Content-Type': 'application/json' } });
    expect((await ask('/offline?appearance=dark', { answer: away })).cookies).toHaveLength(1);
    expect((await ask('/offline?appearance=dark', { answer: file })).cookies).toEqual([]);
  });

  test('beside the cookies of the answer, which stay', async () => {
    const answer = new Response('<p></p>', { headers: { ...PAGE, 'Set-Cookie': 'sid=example' } });
    expect((await ask('/offline?appearance=light', { answer })).cookies).toEqual([
      'sid=example',
      expect.stringMatching(/^appearance=light; /),
    ]);
  });

  test('a post makes no choice', async () => {
    const { drawn, cookies } = await ask('/offline?appearance=dark', { method: 'POST' });
    expect(drawn).toBeUndefined();
    expect(cookies).toEqual([]);
  });

  test('the page of a refusal is drawn in the choice, and sets it', async () => {
    verdict.outcome = REFUSED;
    const { drawn, cookies } = await ask('/offline?appearance=dark');
    expect(drawn).toBe('dark');
    expect(cookies).toHaveLength(1);
  });
});

describe('the pages the service writes itself', () => {
  const settings = loadSettings(ENV);
  const frame = frameOf({
    locale: 'en',
    webOrigin: 'https://example.org',
    organisation: 'Example Missions',
    url: new URL(`${ORIGIN}/offline?appearance=dark&tab=2`),
  });
  const document = { frame, title: 'A page', style: '', main: '' };

  test('carry the choice on the root element, with one colour for the browser', () => {
    const html = frameDocument({ ...document, appearance: 'dark' });
    expect(html).toContain('<html lang="en" data-theme="dark">');
    expect(html.match(/<meta name="theme-color"[^>]*>/g)).toEqual([
      '<meta name="theme-color" content="#1e1b18">',
    ]);
  });

  test('leave the device to decide where nobody chose, with a colour for each', () => {
    const html = frameDocument({ ...document, appearance: undefined });
    expect(html).toContain('<html lang="en">');
    expect(html.match(/<meta name="theme-color"[^>]*>/g)).toEqual([
      '<meta name="theme-color" content="#fbf8f3" media="(prefers-color-scheme: light)">',
      '<meta name="theme-color" content="#1e1b18" media="(prefers-color-scheme: dark)">',
    ]);
  });

  test('the page of a refused sign-in and the page of a file take the choice they are given', async () => {
    const refused = notAdmittedPage('en', 'https://example.org', 'dark');
    expect(await refused.text()).toContain('data-theme="dark"');
    expect(await filePage(settings, 'en', '/apply', 'light').text()).toContain(
      'data-theme="light"',
    );
    expect(await filePage(settings, 'en', '/apply').text()).toContain('<html lang="en">');
  });

  test('the language switch keeps the rest of the address and leaves the choice out, as the cookie holds it', () => {
    expect(frame.languages?.links.map(({ href }) => href)).toEqual([
      '?tab=2&lang=en',
      '?tab=2&lang=ro',
      '?tab=2&lang=es',
    ]);
  });
});
