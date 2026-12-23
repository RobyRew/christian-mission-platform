// The rule of P4-07 for the page of an unsubscribe link (docs/hardening.md, "The rules their builders
// named", P4-07; apps/app/src/pages/unsubscribe.astro): the page shows the way back only after use, the
// settings link for a person's token and the public box for a subscription. Drawn with the container API; the
// loader of the link and its use are stand-ins that say what the token is and whether it was used. Names and
// addresses are invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { UnsubscribeView } from '@platform/email/campaigns/unsubscribe';

import { loadUnsubscribe } from '../src/components/campaigns/load.ts';
import { performUnsubscribe } from '../src/components/campaigns/actions.ts';
import UnsubscribePage from '../src/pages/unsubscribe.astro';
import { loadSettings } from '../src/settings.ts';

vi.mock('../src/components/campaigns/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadUnsubscribe: vi.fn() };
});

vi.mock('../src/components/campaigns/actions.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, performUnsubscribe: vi.fn() };
});

vi.mock('../src/database.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, appPool: () => ({}) };
});

const APP_ORIGIN = 'https://app.example.org';
const WEB_ORIGIN = 'https://example.org';

const SETTINGS = loadSettings({
  APP_ORIGIN,
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN,
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  ORG_NAME: 'Lantern Hollow Fellowship',
  C3_MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
  C3_MASTER_KEY_ID: 'example-master-1',
});

/** The links of the page's body, by their address. */
function hrefsOf(body: string): string[] {
  return [...body.matchAll(/<a [^>]*href="([^"]*)"/g)].map((match) => match[1] ?? '');
}

async function draw(view: Pick<UnsubscribeView, 'kind' | 'used'>): Promise<string> {
  vi.mocked(loadUnsubscribe).mockResolvedValue({ locale: 'en', ...view });
  vi.mocked(performUnsubscribe).mockResolvedValue('done');
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(UnsubscribePage, {
    request: new Request(new URL('/unsubscribe?t=example-token&lang=en', APP_ORIGIN)),
    locals: {
      settings: SETTINGS,
      requestId: 'example-request-id',
      access: { session: undefined, person: undefined, actor: undefined, decision: undefined },
      services: () => ({}),
    } as unknown as App.Locals,
    partial: false,
  });
  expect(response.status).toBe(200);
  return response.text();
}

describe('the unsubscribe page shows the way back only after use', () => {
  beforeEach(() => {
    vi.mocked(loadUnsubscribe).mockReset();
    vi.mocked(performUnsubscribe).mockReset();
  });

  test('before use, a person’s link asks and shows no way back', async () => {
    const body = await draw({ kind: 'campaign', used: false });

    expect(body).toContain('<form');
    expect(hrefsOf(body)).not.toContain('/settings/notifications');
    expect(body).not.toContain('Changed your mind?');
  });

  test('after use, a person’s link shows the settings link', async () => {
    const body = await draw({ kind: 'campaign', used: true });

    expect(body).not.toContain('<form');
    expect(hrefsOf(body)).toContain('/settings/notifications');
    expect(body).toContain('Changed your mind?');
  });

  test('before use, a subscription’s link shows no way back', async () => {
    const body = await draw({ kind: 'newsletter', used: false });

    expect(body).toContain('<form');
    expect(hrefsOf(body)).not.toContain(`${WEB_ORIGIN}/newsletter?lang=en`);
  });

  test('after use, a subscription’s link shows the public box, not the settings', async () => {
    const body = await draw({ kind: 'newsletter', used: true });

    expect(hrefsOf(body)).toContain(`${WEB_ORIGIN}/newsletter?lang=en`);
    expect(hrefsOf(body)).not.toContain('/settings/notifications');
  });
});
