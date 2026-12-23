// Rule of P2-02 (docs/hardening.md, "P2-02 — the portal's shell") that lives in the page apps/app/src/
// pages/account.astro: a post saves the language and goes back to the page without `?lang`, so that the
// language saved is the one drawn; an account with no person gets a 400 and saves nothing. The page is
// drawn with the container API; the save and the load are stand-ins that record their calls, and the
// transaction is a stand-in that runs its work. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';

import { saveLanguage } from '../src/components/portal/actions.ts';
import { loadAccount } from '../src/components/portal/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import AccountPage from '../src/pages/account.astro';
import { loadSettings } from '../src/settings.ts';

vi.mock('../src/components/portal/actions.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, saveLanguage: vi.fn() };
});

vi.mock('../src/components/portal/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadAccount: vi.fn() };
});

vi.mock('../src/applicant.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    asOwn: (_pool: unknown, _person: string, work: (client: object) => Promise<unknown>) =>
      work({}),
  };
});

const APP_ORIGIN = 'https://app.example.org';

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

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return actor;
}

const PERSON = persona('account without a role');

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: Date.now(),
  handle: 'example_reader',
  verifiedEmail: undefined,
  authenticatedAt: Date.now(),
  acr: undefined,
  amr: [],
};

async function post(
  person: string | undefined,
  body: string,
): Promise<{ status: number; locals: App.Locals }> {
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: {
      session: SESSION,
      person,
      actor: person === undefined ? undefined : PERSON,
      decision: undefined,
    },
    services: () => ({ pool: {} }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(AccountPage, {
    request: new Request(new URL('/account', APP_ORIGIN), {
      method: 'POST',
      headers: new Headers({
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': String(body.length),
        'accept-language': 'en',
      }),
      body,
    }),
    locals,
    partial: false,
  });
  await response.text();
  return { status: response.status, locals };
}

beforeEach(() => {
  vi.mocked(saveLanguage).mockReset();
  vi.mocked(loadAccount).mockReset();
  vi.mocked(saveLanguage).mockResolvedValue('ro');
  vi.mocked(loadAccount).mockResolvedValue(null);
});

describe('/account POST (account.astro)', () => {
  test('saves the language of the form for the person and leads back to the page without ?lang', async () => {
    const done = await post(PERSON.person, 'locale=ro');
    expect(vi.mocked(saveLanguage)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(saveLanguage).mock.calls[0]?.[1]).toBe(PERSON.person);
    expect(vi.mocked(saveLanguage).mock.calls[0]?.[2].get('locale')).toBe('ro');
    expect(done.locals.seeOther).toBe('/account?done=language#language');
    expect(done.locals.seeOther).not.toMatch(/[?&]lang=/);
    expect(done.status).toBe(200);
  });

  test('an account with no person gets a 400, saves nothing and leads nowhere', async () => {
    const refused = await post(undefined, 'locale=ro');
    expect(refused.status).toBe(400);
    expect(vi.mocked(saveLanguage)).not.toHaveBeenCalled();
    expect(refused.locals.seeOther).toBeUndefined();
  });
});
