// The search of the people directory (docs/slices/P2-01.md; ADM-03), drawn with the container API and a stand-in
// of its loader: a post of the filters without a text leaves, by 303, for the address of the view they make, and
// a text is answered on the spot, in no address.
//
// Every name is invented.
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { loadDirectory } from '../src/components/people/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import PeoplePage from '../src/pages/admin/people/index.astro';
import { loadSettings } from '../src/settings.ts';

vi.mock('../src/components/people/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadDirectory: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
const PATH = '/admin/people';

/** Every setting of `app` with invented values. */
const FULL: Readonly<Record<string, string>> = {
  APP_ORIGIN,
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN: 'https://example.org',
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  ORG_NAME: 'Example Mission',
};

const ADMIN = PERSONAS.map((each) =>
  each.name === 'system admin' ? actorOf(each) : undefined,
).find((each) => each !== undefined);

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: Date.now() - 60_000,
  handle: 'example_reader',
  verifiedEmail: undefined,
  authenticatedAt: Date.now() - 60_000,
  acr: undefined,
  amr: ['pwd'],
};

interface Answer {
  status: number;
  seeOther: string | undefined;
  body: string;
}

async function post(form: Record<string, string>, query = ''): Promise<Answer> {
  if (ADMIN === undefined) throw new Error('The harness has no system admin');
  const locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: { session: SESSION, person: ADMIN.person, actor: ADMIN, decision: undefined },
    services: () => ({ pool: {} }) as unknown as AppServices,
    seeOther: undefined,
  } as unknown as App.Locals;
  const body = new URLSearchParams(form).toString();
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(PeoplePage, {
    request: new Request(new URL(`${PATH}${query}`, APP_ORIGIN), {
      method: 'POST',
      headers: {
        'accept-language': 'en',
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': String(body.length),
      },
      body,
    }),
    locals,
    partial: false,
  });
  return { status: response.status, seeOther: locals.seeOther, body: await response.text() };
}

beforeEach(() => {
  vi.mocked(loadDirectory).mockReset();
  vi.mocked(loadDirectory).mockResolvedValue({ rows: [], total: 0 } as never);
});

describe('the search posted to the people directory', () => {
  test('without a text leaves for the plain list, and reads and draws nothing', async () => {
    const answer = await post({ filters: 'yes', q: '' });
    expect(answer.seeOther).toBe(PATH);
    expect(loadDirectory).not.toHaveBeenCalled();
    expect(answer.body).not.toContain('<main');
  });

  test('with blanks alone, keeps the filters and the language in the address, and no text', async () => {
    const answer = await post({ filters: 'yes', q: '   ', state: 'merged' }, '?lang=ro');
    const address = new URL(answer.seeOther ?? '', APP_ORIGIN);
    expect(address.pathname).toBe(PATH);
    expect(Object.fromEntries(address.searchParams)).toEqual({ state: 'merged', lang: 'ro' });
  });

  test('with a text is answered here, and the text is in no address', async () => {
    const answer = await post({ filters: 'yes', q: 'Trestovar' });
    expect(answer.seeOther).toBeUndefined();
    expect(answer.status).toBe(200);
    expect(vi.mocked(loadDirectory).mock.calls[0]?.[2]).toMatchObject({ search: 'Trestovar' });
    for (const [, address] of answer.body.matchAll(/\b(?:href|action)="([^"]*)"/g)) {
      expect(address).not.toContain('Trestovar');
    }
  });
});
