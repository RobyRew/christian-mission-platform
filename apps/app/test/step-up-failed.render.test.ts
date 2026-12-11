// docs/slices/P1-02.md, part 2, ruling 13, and ruling 40 after the review of part 2: `/auth/failed`, the
// page a sign-in or a step-up that did not complete lands on, drawn with the container API. Its two links
// keep the language the page was opened with (`?lang=`), since `app` sets no language cookie: "Sign in
// again" comes back to `/` in that language, and the link to the second-factor page carries it. A page
// opened without a language links to the bare sign-in.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { IDENTITY_PATHS } from '@platform/core/identity';
import { type Locale, translator } from '@platform/i18n';

import type { AppServices } from '../src/middleware.ts';
import FailedPage from '../src/pages/auth/failed.astro';
import { loadSettings } from '../src/settings.ts';

const APP_ORIGIN = 'https://app.example.org';
const SECOND_FACTOR_PATH = '/account/second-factor';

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

/** The page at `path`, read by a browser that asks for English, with no session. */
async function drawFailed(path: string): Promise<string> {
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(FailedPage, {
    request: new Request(new URL(path, APP_ORIGIN), {
      headers: { 'accept-language': 'en' },
    }),
    locals: {
      settings: loadSettings(FULL),
      requestId: 'example-request-id',
      access: { session: undefined, person: undefined, actor: undefined, decision: undefined },
      services: () => ({}) as unknown as AppServices,
    },
    partial: false,
  });
  expect(response.status).toBe(200);
  return response.text();
}

function decoded(markup: string): string {
  return markup
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** The address of the link of `main` whose text is `text`; the test fails when there is not one. */
function hrefOf(markup: string, text: string): string {
  const main = /<main\b[\s\S]*?<\/main>/i.exec(markup)?.[0] ?? '';
  const found: string[] = [];
  for (const link of main.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const label = decoded((link[2] ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ');
    if (label.trim() !== text) continue;
    const href = /\bhref="([^"]*)"/.exec(link[1] ?? '')?.[1];
    if (href !== undefined) found.push(decoded(href));
  }
  expect(found, `the links named ${text}`).toHaveLength(1);
  return found[0] ?? '';
}

describe('ruling 40: /auth/failed keeps the language of its address', () => {
  for (const locale of ['ro', 'es', 'en'] as const satisfies readonly Locale[]) {
    test(`opened with ?lang=${locale}, "Sign in again" comes back to / in that language`, async () => {
      const t = translator(locale);
      const markup = await drawFailed(`/auth/failed?lang=${locale}`);
      const signIn = new URL(hrefOf(markup, t('account.secondFactor.failed.signIn')), APP_ORIGIN);
      expect(signIn.origin).toBe(APP_ORIGIN);
      expect(signIn.pathname).toBe(IDENTITY_PATHS.signIn);
      expect([...signIn.searchParams.keys()]).toEqual(['returnTo']);
      expect(signIn.searchParams.get('returnTo')).toBe(`/?lang=${locale}`);
      expect(hrefOf(markup, t('account.secondFactor.failed.link'))).toBe(
        `${SECOND_FACTOR_PATH}?lang=${locale}`,
      );
    });
  }

  test('opened without a language, it links to the sign-in alone, and a callback parameter is left behind', async () => {
    const t = translator('en');
    const markup = await drawFailed('/auth/failed?auth_error=1');
    expect(hrefOf(markup, t('account.secondFactor.failed.signIn'))).toBe(IDENTITY_PATHS.signIn);
    expect(hrefOf(markup, t('account.secondFactor.failed.link'))).toBe(SECOND_FACTOR_PATH);
  });

  test('a language the platform does not have is not carried', async () => {
    const t = translator('en');
    const markup = await drawFailed('/auth/failed?lang=xx');
    expect(hrefOf(markup, t('account.secondFactor.failed.signIn'))).toBe(IDENTITY_PATHS.signIn);
  });
});
