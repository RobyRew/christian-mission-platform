/**
 * Whether somebody is signed in to the app, as the site knows it (docs/slices/P1-23.md, section 2): the word of the
 * cookie, the editor of a page, what the middleware leaves in the locals, and what a cache is told of the answer.
 */
import type { APIContext, MiddlewareHandler } from 'astro';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

import { PAGE_KEYS } from '@platform/content/blocks';

import { editorPath, signedInOf } from '../src/signed-in.ts';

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

/** The answer of the site to a request with the word `cookie`, for a route that answers with `headers`. */
async function ask(
  cookie?: string,
  headers: Record<string, string> = {},
  routePattern = '/about',
): Promise<{ word: unknown; headers: Headers }> {
  const url = new URL('/about', ORIGIN);
  const context = {
    request: new Request(url),
    cookies: {
      get: (name: string) =>
        name === 'signed-in' && cookie !== undefined ? { value: cookie } : undefined,
    },
    url,
    params: {},
    routePattern,
    locals: {},
  } as unknown as APIContext;
  let word: unknown;
  const response = await onRequest(context, () => {
    word = context.locals.signedIn;
    return Promise.resolve(
      new Response('<p></p>', { headers: { 'Content-Type': 'text/html', ...headers } }),
    );
  });
  if (!(response instanceof Response)) throw new Error('No answer');
  return { word, headers: response.headers };
}

describe('the word of the cookie', () => {
  test('is one of two, and any other text is nobody', () => {
    expect(signedInOf('yes')).toBe('yes');
    expect(signedInOf('edit')).toBe('edit');
    for (const other of [undefined, '', 'YES', 'admin', 'yes ', 'edit;yes', 'true', '1']) {
      expect(signedInOf(other), String(other)).toBeUndefined();
    }
  });

  test('reaches the page through the locals', async () => {
    expect((await ask('yes')).word).toBe('yes');
    expect((await ask('edit')).word).toBe('edit');
    expect((await ask('owner')).word).toBeUndefined();
    expect((await ask()).word).toBeUndefined();
  });
});

describe('the editor of a page', () => {
  test('is the one of its key, for every page the app edits', () => {
    expect(editorPath('/')).toBe('/admin/pages/home');
    expect(editorPath('/about')).toBe('/admin/pages/about');
    expect(editorPath('/get-involved')).toBe('/admin/pages/get-involved');
    const paths = PAGE_KEYS.map((key) => (key === 'home' ? '/' : `/${key}`));
    expect(paths.map(editorPath)).toEqual(PAGE_KEYS.map((key) => `/admin/pages/${key}`));
  });

  test('is none for a page the app does not edit, and for an address that is no page', () => {
    for (const path of [
      '/gallery',
      '/testimonials',
      '/newsletter',
      '/home',
      '/404',
      '/about/x',
      '',
    ]) {
      expect(editorPath(path), path).toBeUndefined();
    }
  });
});

describe('what a cache is told', () => {
  test('a page drawn for somebody signed in belongs to one browser', async () => {
    for (const word of ['yes', 'edit']) {
      const { headers } = await ask(word);
      expect(headers.get('Cache-Control'), word).toBe('private');
    }
  });

  test('every page is another one for another cookie, so none is handed from one to another', async () => {
    for (const word of ['yes', 'edit', undefined]) {
      const names = ((await ask(word)).headers.get('Vary') ?? '').split(', ');
      expect(names, word ?? 'nobody').toContain('Cookie');
    }
  });

  test('a page for a visitor, or with a word the app never sets, says nothing new', async () => {
    expect((await ask()).headers.has('Cache-Control')).toBe(false);
    expect((await ask('owner')).headers.has('Cache-Control')).toBe(false);
  });

  test('a page that keeps itself out of every cache still does', async () => {
    const { headers } = await ask('edit', { 'Cache-Control': 'no-store' });
    expect(headers.get('Cache-Control')).toBe('no-store');
  });

  test('a file, or an answer of the framework, is the same for everyone and is left alone', async () => {
    const picture = await ask('yes', { 'Content-Type': 'image/avif' });
    expect(picture.headers.has('Cache-Control')).toBe(false);
    expect(picture.headers.has('Vary')).toBe(false);
    expect((await ask('yes', {}, '/_image')).headers.has('Cache-Control')).toBe(false);
  });

  test('the site sets no cookie for the word, which is the app’s', async () => {
    expect((await ask('edit')).headers.getSetCookie()).toEqual([]);
  });
});
