// The page of the requests about one's data (/account/data): no request is chosen beforehand, whatever was asked for
// already, and the erasure takes two steps, the second of which asks for a tick. Before, the first kind left was
// chosen under the page's one orange button, so that once a copy had been asked for one tap asked for the erasure.
// The page is drawn with the container API over stand-ins of its two reads. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { askRequest, type OwnRequest } from '@platform/apply/portal/requests';
import { withContext } from '@platform/db/context';
import { translator } from '@platform/i18n';
import type pg from 'pg';

import { loadOwnExports } from '../src/components/lifecycle/load.ts';
import { actOnOwnRequest, ErasureUnconfirmed } from '../src/components/portal/actions.ts';
import { loadOwnRequests } from '../src/components/portal/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import DataPage from '../src/pages/account/data.astro';
import { loadSettings } from '../src/settings.ts';

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});
vi.mock('@platform/apply/portal/requests', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, askRequest: vi.fn() };
});
vi.mock('../src/components/lifecycle/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadOwnExports: vi.fn() };
});
vi.mock('../src/components/portal/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadOwnRequests: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
const PERSON = '5eed0202-0000-4000-8000-000000000001';
const SETTINGS = loadSettings({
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
});
const SESSION: Session = {
  sub: 'user-example',
  signedInAt: 1_800_000_000_000,
  handle: 'example_reader',
  verifiedEmail: undefined,
};
const t = translator('en');

const ASKED: OwnRequest = {
  id: '5eed0202-0001-4000-8000-000000000001',
  kind: 'export',
  state: 'open',
  createdAt: '2026-12-13T10:00:00.000Z',
  closedAt: null,
};

async function drawn(path: string, form?: Record<string, string>) {
  const container = await AstroContainer.create();
  const locals = {
    settings: SETTINGS,
    requestId: 'example-request-id',
    access: { session: SESSION, person: PERSON, actor: undefined, decision: undefined },
    services: () => ({ pool: {} }) as unknown as AppServices,
  };
  const body = form === undefined ? undefined : new URLSearchParams(form).toString();
  const response = await container.renderToResponse(DataPage, {
    request: new Request(new URL(path, APP_ORIGIN), {
      headers: {
        'accept-language': 'en',
        ...(body === undefined
          ? {}
          : {
              'content-type': 'application/x-www-form-urlencoded',
              'content-length': String(body.length),
            }),
      },
      ...(body === undefined ? {} : { method: 'POST', body }),
    }),
    locals,
    partial: false,
  });
  return { status: response.status, body: await response.text() };
}

/** The tags of the inputs a person chooses with. */
function choices(body: string): string[] {
  return (body.match(/<input\b[^>]*>/g) ?? []).filter((tag) =>
    /type="(?:radio|checkbox)"/.test(tag),
  );
}

beforeEach(() => {
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    _context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => work({ query: () => Promise.resolve({ rows: [], rowCount: 0 }) })) as typeof withContext);
  vi.mocked(loadOwnExports).mockResolvedValue([]);
  vi.mocked(loadOwnRequests).mockResolvedValue([]);
});

describe('/account/data', () => {
  test.each([
    ['nothing asked for', []],
    ['a copy asked for', [ASKED]],
  ])('with %s, nothing is chosen and no form of the page asks for the erasure', async (_, rows) => {
    vi.mocked(loadOwnRequests).mockResolvedValue(rows);
    const { status, body } = await drawn('/account/data');
    expect(status).toBe(200);
    expect(choices(body)).toEqual([]);
    expect(body).not.toContain('value="erasure"');
    expect(body).toContain('href="/account/data?step=erase"');
  });

  test('a request that is open stands in place of its button, with a way to withdraw it', async () => {
    vi.mocked(loadOwnRequests).mockResolvedValue([ASKED]);
    const { body } = await drawn('/account/data');
    expect(body).toContain('Asked on 13 December 2026');
    expect(body).toContain(`name="id" value="${ASKED.id}"`);
    expect(body).not.toContain('name="kind" value="export"');
    // Control: without one the button is there.
    vi.mocked(loadOwnRequests).mockResolvedValue([]);
    expect((await drawn('/account/data')).body).toContain('name="kind" value="export"');
  });

  test('the step of the erasure names what is lost and asks for a tick that is not given', async () => {
    const { body } = await drawn('/account/data?step=erase');
    expect(body).toContain(t('portal.data.erase.lost.application'));
    expect(body).toContain(t('portal.data.erase.lost.chat'));
    const [box, ...others] = choices(body);
    expect(others).toEqual([]);
    expect(box).toContain('name="confirm"');
    expect(box).toContain('required');
    expect(box).not.toMatch(/\schecked/);
  });

  test('a post of the step without the tick asks for nothing and draws it again', async () => {
    const { status, body } = await drawn('/account/data', { action: 'ask', kind: 'erasure' });
    expect(status).toBe(400);
    expect(body).toContain(t('portal.data.erase.missing'));
    expect(askRequest).not.toHaveBeenCalled();
  });
});

describe('actOnOwnRequest', () => {
  const CLIENT = { query: vi.fn() } as unknown as pg.PoolClient;
  const post = (fields: Record<string, string>) =>
    actOnOwnRequest(CLIENT, PERSON, new URLSearchParams(fields));

  test('asks for the erasure with the tick alone, and for a copy without one', async () => {
    vi.mocked(askRequest).mockResolvedValue(ASKED);
    for (const confirm of [undefined, 'no', '']) {
      const fields = {
        action: 'ask',
        kind: 'erasure',
        ...(confirm === undefined ? {} : { confirm }),
      };
      await expect(post(fields)).rejects.toBeInstanceOf(ErasureUnconfirmed);
    }
    expect(askRequest).not.toHaveBeenCalled();
    await post({ action: 'ask', kind: 'erasure', confirm: 'yes' });
    expect(askRequest).toHaveBeenCalledWith(CLIENT, PERSON, { kind: 'erasure' });
    await post({ action: 'ask', kind: 'export' });
    expect(askRequest).toHaveBeenLastCalledWith(CLIENT, PERSON, { kind: 'export' });
  });
});
