/**
 * Light, dark or the device's choice on the public site (docs/slices/P1-23.md, section 6): what the middleware
 * leaves in the locals, and when an answer sets or takes away the cookie, beside the one of the language.
 */
import type { APIContext, MiddlewareHandler } from 'astro';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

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

const ORIGIN = 'https://www.example.org';
let onRequest: MiddlewareHandler;

beforeAll(async () => {
  // The settings are read as the middleware is loaded.
  vi.stubEnv('WEB_ORIGIN', ORIGIN);
  vi.stubEnv('APP_ORIGIN', 'https://app.example.org');
  vi.stubEnv('ORG_NAME', 'Lantern Hollow Fellowship');
  ({ onRequest } = await import('../src/middleware.ts'));
});
afterAll(() => {
  vi.unstubAllEnvs();
});

async function ask(
  address: string,
  cookie?: string,
  type = 'text/html; charset=utf-8',
): Promise<{ drawn: unknown; cookies: string[]; vary: string | null }> {
  const url = new URL(address, ORIGIN);
  const context = {
    request: new Request(url),
    cookies: {
      get: (name: string) =>
        name === 'appearance' && cookie !== undefined ? { value: cookie } : undefined,
    },
    url,
    params: {},
    routePattern: '/about',
    locals: {},
  } as unknown as APIContext;
  let drawn: unknown;
  const response = await onRequest(context, () => {
    drawn = context.locals.appearance;
    return Promise.resolve(new Response('<p></p>', { headers: { 'Content-Type': type } }));
  });
  if (!(response instanceof Response)) throw new Error('No answer');
  return { drawn, cookies: response.headers.getSetCookie(), vary: response.headers.get('Vary') };
}

describe('the choice of light or dark', () => {
  test('is read from the cookie of this device, and is nothing without one or with another word', async () => {
    expect((await ask('/about', 'dark')).drawn).toBe('dark');
    expect((await ask('/about', 'light')).drawn).toBe('light');
    expect((await ask('/about', 'night')).drawn).toBeUndefined();
    const { drawn, cookies, vary } = await ask('/about');
    expect(drawn).toBeUndefined();
    expect(cookies).toEqual([]);
    expect(vary).toContain('Cookie');
  });

  test('is made by a link, counts in its answer, and is kept for a year', async () => {
    const { drawn, cookies } = await ask('/about?appearance=dark', 'light');
    expect(drawn).toBe('dark');
    expect(cookies).toEqual([
      'appearance=dark; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax; Secure',
    ]);
  });

  test('goes back to the device, and its cookie with it', async () => {
    const { drawn, cookies } = await ask('/about?appearance=device', 'dark');
    expect(drawn).toBeUndefined();
    expect(cookies).toEqual(['appearance=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax; Secure']);
  });

  test('stands beside the language, each with its own cookie', async () => {
    const { cookies } = await ask('/about?lang=ro&appearance=light');
    expect(cookies.map((one) => one.split(';')[0]).sort()).toEqual(['appearance=light', 'lang=ro']);
  });

  test('is set by a page alone', async () => {
    expect((await ask('/about?appearance=dark', undefined, 'image/png')).cookies).toEqual([]);
  });
});
