// docs/slices/P1-12.md, part 3, ruling 51: `/refused`, which the middleware draws in place of a page the guard
// refused, drawn here with the container API for each refusal there is. The request is the one of the address
// asked for, as the framework keeps it beside the rewritten one. `recent-sign-in` is drawn here alone: no
// route that is read asks for one yet, so the tests over the built service never reach it
// (refused.integration.test.ts holds the others there, and that the middleware alone sets a refusal).
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { IDENTITY_PATHS } from '@platform/core/identity';
import { type MessageKey, translator } from '@platform/i18n';

import type { Session } from '../src/guard.ts';
import type { AppServices, Refused } from '../src/middleware.ts';
import RefusedPage from '../src/pages/refused.astro';
import { loadSettings } from '../src/settings.ts';
import { STEP_UP_PATH } from '../src/step-up.ts';

const APP_ORIGIN = 'https://app.example.org';
const WEB_ORIGIN = 'https://example.org';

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
  WEB_ORIGIN,
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  ORG_NAME: 'Example Mission',
};

const SESSION: Session = {
  sub: 'example-account-id',
  signedInAt: 0,
  handle: 'ana.example',
  verifiedEmail: 'ana@example.org',
};

const t = translator('en');

interface Drawn {
  response: Response;
  markup: string;
  /** The heading of the main region. */
  title: string;
  /** Its paragraphs, in order. */
  lines: string[];
  /** Its links, as their words and their address. */
  links: { text: string; href: string }[];
}

function decoded(markup: string): string {
  return markup
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function wordsOf(markup: string): string {
  return decoded(markup.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The page for a refusal of the address `path`, read by a browser that asks for English; `session` is null
 * for a reader without one.
 */
async function draw(
  path: string,
  refused: Refused | undefined,
  session: Session | null = SESSION,
): Promise<Drawn> {
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(RefusedPage, {
    request: new Request(new URL(path, APP_ORIGIN), { headers: { 'accept-language': 'en' } }),
    locals: {
      settings: loadSettings(FULL),
      requestId: 'example-request-id',
      access: {
        session: session ?? undefined,
        person: undefined,
        actor: undefined,
        decision: undefined,
      },
      services: () => ({}) as unknown as AppServices,
      ...(refused === undefined ? {} : { refused }),
    },
    partial: false,
  });
  const markup = await response.text();
  const main = /<main\b[\s\S]*?<\/main>/i.exec(markup)?.[0] ?? '';
  const titles = [...main.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((each) =>
    wordsOf(each[1] ?? ''),
  );
  expect(titles).toHaveLength(1);
  return {
    response,
    markup,
    title: titles[0] ?? '',
    lines: [...main.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((each) => wordsOf(each[1] ?? '')),
    links: [...main.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].map((each) => ({
      text: wordsOf(each[2] ?? ''),
      href: decoded(/\bhref="([^"]*)"/.exec(each[1] ?? '')?.[1] ?? ''),
    })),
  };
}

const ASKED = '/admin/roles?all=1&lang=en';

interface Case {
  refused: Refused;
  title: MessageKey;
  lines: string[];
  links: Drawn['links'];
}

const CASES: Case[] = [
  {
    refused: { status: 404, error: 'not-found' },
    title: 'refusedPage.notFound.title',
    lines: [t('refusedPage.notFound.text')],
    // The start of the app, which is the card of the door for somebody not signed in.
    links: [{ text: t('refusedPage.home'), href: '/?lang=en' }],
  },
  {
    refused: { status: 403, error: 'forbidden' },
    title: 'refusedPage.forbidden.title',
    lines: [
      t('refusedPage.forbidden.account', { handle: SESSION.handle }),
      t('refusedPage.forbidden.other'),
    ],
    links: [{ text: t('refusedPage.account'), href: '/account?lang=en' }],
  },
  {
    refused: { status: 403, error: 'forbidden', roleWaits: true },
    title: 'refusedPage.roleWaits.title',
    lines: [t('refusedPage.roleWaits.text')],
    links: [
      {
        text: t('refusedPage.secondFactor.link'),
        href: `/account/second-factor?returnTo=${encodeURIComponent(ASKED)}&lang=en`,
      },
    ],
  },
  {
    refused: { status: 403, error: 'second-factor' },
    title: 'refusedPage.secondFactor.title',
    lines: [t('refusedPage.secondFactor.text')],
    links: [{ text: t('refusedPage.secondFactor.link'), href: '/account/second-factor?lang=en' }],
  },
  {
    refused: { status: 403, error: 'recent-sign-in' },
    title: 'refusedPage.recent.title',
    lines: [t('refusedPage.recent.text')],
    links: [
      {
        text: t('refusedPage.recent.link'),
        href: `${STEP_UP_PATH}?returnTo=${encodeURIComponent(ASKED)}`,
      },
    ],
  },
  {
    refused: { status: 503, error: 'identity-provider-unavailable' },
    title: 'refusedPage.provider.title',
    lines: [t('refusedPage.provider.text')],
    links: [{ text: t('door.step.again'), href: ASKED }],
  },
];

describe('ruling 51: the page of each refusal', () => {
  test.each(CASES)(
    '$refused.error: its status, not stored, its own words and its one way on',
    async ({ refused, title, lines, links }) => {
      const drawn = await draw(ASKED, refused);
      expect(drawn.response.status).toBe(refused.status);
      expect(drawn.response.headers.get('cache-control')).toBe('no-store');
      expect(drawn.title).toBe(t(title));
      expect(wordsOf(/<title>([\s\S]*?)<\/title>/i.exec(drawn.markup)?.[1] ?? '')).toContain(
        t(title),
      );
      expect(drawn.lines).toEqual(lines);
      expect(drawn.links).toEqual(links);
      // The account is named under the card, with the sign-out; its id and its address are on no page.
      expect(wordsOf(drawn.markup)).toContain(`@${SESSION.handle}`);
      expect(drawn.markup).toContain(`action="${IDENTITY_PATHS.signOut}"`);
      expect(drawn.markup).not.toContain(SESSION.sub);
      expect(drawn.markup).not.toContain(SESSION.verifiedEmail);
      // Words for a person, and not the guard's code.
      if (refused.error.includes('-')) expect(wordsOf(drawn.markup)).not.toContain(refused.error);
    },
  );

  test('the kinds have a heading each', () => {
    expect(new Set(CASES.map(({ title }) => t(title))).size).toBe(CASES.length);
  });

  test('recent-sign-in: the step-up comes back to the address asked for, its parameters and its language with it', async () => {
    const refused: Refused = { status: 403, error: 'recent-sign-in' };
    for (const path of [
      '/admin/roles',
      '/admin/seasons/new?lang=ro',
      '/apply/example?step=about',
    ]) {
      const { links } = await draw(path, refused);
      expect(links).toHaveLength(1);
      const way = new URL(links[0]?.href ?? '', APP_ORIGIN);
      expect([way.origin, way.pathname]).toEqual([APP_ORIGIN, STEP_UP_PATH]);
      expect([...way.searchParams.keys()]).toEqual(['returnTo']);
      expect(way.searchParams.get('returnTo')).toBe(path);
    }
  });

  test('the language asked for is the one of the page and of its ways on', async () => {
    const ro = await draw('/admin/roles?lang=ro', { status: 403, error: 'second-factor' });
    expect(ro.markup).toMatch(/<html[^>]*\blang="ro"/);
    expect(ro.links.map((link) => link.href)).toEqual(['/account/second-factor?lang=ro']);
    const gone = await draw('/nothing?lang=es', { status: 404, error: 'not-found' }, null);
    expect(gone.markup).toMatch(/<html[^>]*\blang="es"/);
    expect(gone.links.map((link) => link.href)).toEqual(['/?lang=es']);
  });

  test('forbidden without a handle names no account', async () => {
    const { lines, markup } = await draw('/admin', { status: 403, error: 'forbidden' }, null);
    expect(lines).toEqual([t('refusedPage.forbidden.text'), t('refusedPage.forbidden.other')]);
    expect(markup).not.toContain(`action="${IDENTITY_PATHS.signOut}"`);
  });

  test('opened by its own address, without a refusal, it is the page of a 404', async () => {
    const own = await draw('/refused?error=forbidden&status=200', undefined, null);
    const gone = await draw('/nothing', { status: 404, error: 'not-found' }, null);
    expect(own.response.status).toBe(404);
    expect([own.title, own.lines, own.links]).toEqual([gone.title, gone.lines, gone.links]);
  });
});
