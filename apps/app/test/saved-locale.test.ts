/**
 * The language of the panel (docs/panel.md; design review, desk-6): the middleware reads the one the person
 * saved, after the guard has passed them, and a staff page is drawn in it unless its address names another. The
 * panel took the browser's before, so someone whose account said Română worked in English at every sign-in.
 *
 * The middleware's own `onRequest` is driven as in middleware-limit.test.ts, with stand-ins of the readers of the
 * session and of the read of the language. Every value is invented.
 */
import { glob, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { APIContext, MiddlewareHandler } from 'astro';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';

import { savedLocale } from '../src/applicant.ts';
import type { Loaders, Session } from '../src/guard.ts';
import { onRequest } from '../src/middleware.ts';
import { staffLocale, staffRequest } from '../src/staff.ts';

const PERSON = '3c9e1f7a-52b4-4d0e-8f61-7a2b9c4d5e61';
const SESSION: Session = {
  sub: 'example-account-id',
  signedInAt: 0,
  handle: 'ana.example',
  verifiedEmail: 'ana@example.org',
};
/** Who the stand-in of the readers finds: a member of the staff, or a person without a role. */
const found = vi.hoisted(() => ({ staff: true }));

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

vi.mock('../src/loaders.ts', () => ({
  requestLoaders: (): Loaders => ({
    session: () => Promise.resolve(SESSION),
    person: () => Promise.resolve(PERSON),
    pass: () => Promise.resolve(undefined),
    actor: () =>
      Promise.resolve({
        person: PERSON,
        secondFactor: false,
        assignments: found.staff ? [{ role: 'treasurer', staff: true, permissions: [] }] : [],
      } as unknown as Actor),
    secondFactor: () => Promise.resolve(true),
  }),
}));

vi.mock('../src/applicant.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, savedLocale: vi.fn() };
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

/** A request to `address` of a browser that asks for English and holds no cookie of a language. */
function contextOf(address: string): APIContext {
  const url = new URL(address, ORIGIN);
  return {
    request: new Request(url, { headers: { accept: 'text/html', 'accept-language': 'en' } }),
    response: { headers: new Headers() },
    cookies: { get: () => undefined },
    url,
    params: {},
    routePattern: url.pathname,
    locals: {},
    clientAddress: '198.51.100.41',
  } as unknown as APIContext;
}

async function pass(context: APIContext): Promise<void> {
  await onRequest(context, () => Promise.resolve(new Response(null)));
}

beforeAll(() => {
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
});
afterAll(() => {
  vi.unstubAllEnvs();
});
beforeEach(() => {
  found.staff = true;
  vi.mocked(savedLocale).mockReset();
  vi.mocked(savedLocale).mockResolvedValue('ro');
});

/** A page any member of staff opens. A read of `/admin` leads to `/`, whose own page is asked below. */
const PAGE = '/admin/settings';

describe('a page of the panel', () => {
  test('is in the language the person saved, whatever the browser asks for', async () => {
    const context = contextOf(PAGE);
    await pass(context);
    expect(vi.mocked(savedLocale).mock.calls.map(([, person]) => person)).toEqual([PERSON]);
    const { locale, t } = staffRequest(context as unknown as Parameters<typeof staffRequest>[0]);
    expect(locale).toBe('ro');
    expect(t('panel.back')).toBe('Înapoi');
  });

  test('is in the language its address names, and the saved one is not read', async () => {
    const context = contextOf(`${PAGE}?lang=es`);
    await pass(context);
    expect(savedLocale).not.toHaveBeenCalled();
    expect(staffLocale(context as unknown as Parameters<typeof staffLocale>[0])).toBe('es');
  });

  test('takes the saved one when the address names no language there is', async () => {
    const context = contextOf(`${PAGE}?lang=xx`);
    await pass(context);
    expect(staffLocale(context as unknown as Parameters<typeof staffLocale>[0])).toBe('ro');
  });

  test("is in the browser's language when the saved one cannot be read", async () => {
    vi.mocked(savedLocale).mockResolvedValue(undefined);
    const context = contextOf(PAGE);
    await pass(context);
    expect(staffLocale(context as unknown as Parameters<typeof staffLocale>[0])).toBe('en');
  });
});

test('no page or file of the panel makes out its language by itself', async () => {
  // The refusal's page and the files of the panel (its exports) each read the browser's languages on their own once:
  // a language saved on the account did not reach them.
  const root = fileURLToPath(new URL('../src/', import.meta.url));
  const sources = await Array.fromAsync(
    glob('{pages/admin,layouts,components/panel}/**/*.{ts,astro}', { cwd: root }),
  );
  expect(sources.length).toBeGreaterThan(50);
  const alone: string[] = [];
  for (const source of ['pages/refused.astro', ...sources]) {
    if (/\bresolveLocale\b/.test(await readFile(join(root, source), 'utf8'))) alone.push(source);
  }
  expect(alone).toEqual([]);
});

test('the page of a refusal is in the language of the person it names', async () => {
  found.staff = false;
  const context = contextOf('/admin');
  await pass(context);
  expect(context.locals.refused?.error).toBe('forbidden');
  expect(context.locals.access.actor).toBeUndefined();
  expect(staffLocale(context as unknown as Parameters<typeof staffLocale>[0])).toBe('ro');
});
