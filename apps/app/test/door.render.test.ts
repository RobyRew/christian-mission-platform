// The cards of the door (src/components/door; docs/slices/P1-23.md, section 2), drawn with the container API: what each
// leads to, what it says and what it does not say. What `/` draws for whom is test/door.test.ts; the page of a refused
// sign-in is test/session.test.ts, the pages of a refusal test/refused.render.test.ts.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { type Locale, LOCALES, translator } from '@platform/i18n';
import type { Appearance } from '@platform/ui/appearance';

import type { EnterDrawn } from '../src/components/apply/one.ts';
import { maskedAddress } from '../src/components/apply/one/pure.ts';
import CodePage from '../src/components/door/CodePage.astro';
import DoorPage from '../src/pages/index.astro';
import { loadSettings } from '../src/settings.ts';
import { ownScripts } from './support/scripts.ts';

const APP_ORIGIN = 'https://app.example.org';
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
  ORG_NAME: 'Lantern & Hollow Fellowship',
});

interface Options {
  language?: string;
  cookie?: string;
  appearance?: Appearance;
  door?: 'card' | 'step' | 'ended';
}

async function draw(
  page: Parameters<AstroContainer['renderToResponse']>[0],
  path: string,
  { language = 'en', cookie, appearance, door = 'card' }: Options = {},
  props: Record<string, unknown> = {},
): Promise<string> {
  const container = await AstroContainer.create();
  const headers = new Headers({ 'accept-language': language });
  if (cookie !== undefined) headers.set('cookie', cookie);
  const response = await container.renderToResponse(page, {
    request: new Request(new URL(path, APP_ORIGIN), { headers }),
    locals: { settings: SETTINGS, requestId: 'example-request-id', appearance, door } as never,
    props,
    partial: false,
  });
  expect(response.status).toBe(door === 'ended' ? 401 : 200);
  return response.text();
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

function linksOf(markup: string): { text: string; href: string }[] {
  const main = /<main\b[\s\S]*?<\/main>/i.exec(markup)?.[0] ?? '';
  return [...main.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].map((each) => ({
    text: wordsOf(each[2] ?? ''),
    href: decoded(/\bhref="([^"]*)"/.exec(each[1] ?? '')?.[1] ?? ''),
  }));
}

const headingOf = (markup: string): string =>
  wordsOf(/<h1\b[^>]*>([\s\S]*?)<\/h1>/.exec(markup)?.[1] ?? '');

describe('the card of somebody nobody knows', () => {
  test.each(LOCALES)(
    'leads to the sign-in, to the code by email and to the site, in %s',
    async (locale) => {
      const t = translator(locale);
      const markup = await draw(DoorPage, `/?lang=${locale}`);
      expect(markup).toMatch(new RegExp(`<html[^>]*\\blang="${locale}"`));
      expect(headingOf(markup)).toBe(
        t('door.title', { organisation: 'Lantern & Hollow Fellowship' }),
      );
      expect(linksOf(markup)).toEqual([
        {
          text: t('door.continue'),
          href: `/auth/sign-in?returnTo=${encodeURIComponent(`/?lang=${locale}`)}`,
        },
        { text: t('door.applied'), href: `/applications?lang=${locale}` },
        { text: t('door.camp'), href: `https://example.org/?lang=${locale}` },
      ]);
      // It asks for nothing: the provider's own page asks for the address.
      expect(markup).not.toMatch(/<(form|input|select)\b/);
      expect(ownScripts(markup)).toEqual([]);
    },
  );

  test('without a language in the address, the sign-in comes back by itself', async () => {
    const [main] = linksOf(await draw(DoorPage, '/'));
    expect(main?.href).toBe('/auth/sign-in');
  });

  test('an address to come back to goes with the sign-in, and gives the card its language', async () => {
    const back = '/trip?lang=ro';
    const markup = await draw(DoorPage, `/?returnTo=${encodeURIComponent(back)}`, {
      language: 'es',
    });
    expect(markup).toMatch(/<html[^>]*\blang="ro"/);
    expect(linksOf(markup)[0]?.href).toBe(`/auth/sign-in?returnTo=${encodeURIComponent(back)}`);
  });

  test('an address of another host goes nowhere', async () => {
    for (const back of ['https://elsewhere.example.net/', '//elsewhere.example.net', '/\\x']) {
      const markup = await draw(DoorPage, `/?returnTo=${encodeURIComponent(back)}`);
      expect(linksOf(markup)[0]?.href).toBe('/auth/sign-in');
      expect(markup).not.toContain('elsewhere');
    }
  });

  test.each(LOCALES)(
    'in answer to a form whose session had ended it says so, and that nothing was saved, in %s',
    async (locale) => {
      const t = translator(locale);
      const back = `/account?lang=${locale}`;
      const address = `/?returnTo=${encodeURIComponent(back)}`;
      const markup = await draw(DoorPage, address, { door: 'ended' });
      const alert = /<p\b[^>]*role="alert"[^>]*>([\s\S]*?)<\/p>/.exec(markup);
      expect(wordsOf(alert?.[1] ?? '')).toBe(t('door.ended'));
      expect(linksOf(markup)[0]?.href).toBe(`/auth/sign-in?returnTo=${encodeURIComponent(back)}`);
      expect(await draw(DoorPage, address)).not.toContain('role="alert"');
    },
  );

  test('has no button for the language or the light, and is drawn as this device chose', async () => {
    const dark = await draw(DoorPage, '/', { appearance: 'dark' });
    expect(dark).toContain('data-theme="dark"');
    expect(await draw(DoorPage, '/')).not.toContain('data-theme');
    // Its three links are the ways of the card; none of them changes the page it stands on.
    expect(linksOf(dark)).toHaveLength(3);
    expect(dark).not.toMatch(/<button\b|appearance=/);
  });
});

describe('the question of the second step', () => {
  test.each(LOCALES)(
    'says why once, with one button and the way past it, in %s',
    async (locale) => {
      const t = translator(locale);
      const markup = await draw(DoorPage, `/?lang=${locale}`, { door: 'step' });
      expect(headingOf(markup)).toBe(t('door.step.title'));
      expect(wordsOf(markup)).toContain(t('door.step.text'));
      const [act, later, ...others] = linksOf(markup);
      expect(others).toEqual([]);
      expect(act?.text).toBe(t('door.step.act'));
      // The step begins at once and comes back to the page that makes a waiting role active, which leads on to `/`.
      const step = new URL(act?.href ?? '', APP_ORIGIN);
      expect(step.pathname).toBe('/auth/step-up');
      const page = new URL(step.searchParams.get('returnTo') ?? '', APP_ORIGIN);
      expect(page.pathname).toBe('/account/second-factor');
      expect(page.searchParams.get('returnTo')).toBe('/');
      expect(page.searchParams.get('lang')).toBe(locale);
      expect(later).toEqual({ text: t('door.step.later'), href: `/?step=later&lang=${locale}` });
    },
  );
});

type Enter = Extract<EnterDrawn, { view: 'enter' }>;

function code(
  locale: Locale,
  more: Partial<Enter> = {},
  path = `/applications?lang=${locale}`,
): Promise<string> {
  const drawn = {
    locale,
    view: 'enter',
    status: 200,
    email: '',
    code: undefined,
    errors: [],
    notice: undefined,
    token: 'example-token',
    botCheck: undefined,
    ...more,
  } satisfies Enter;
  return draw(CodePage, path, { language: locale }, { drawn });
}

const SENT = { minutes: 15, again: 30, fault: undefined };
const tagsOf = (markup: string, name: string): string[] =>
  markup.match(new RegExp(`<${name}\\b[^>]*>`, 'g')) ?? [];

describe('the code by email', () => {
  test('asks for the address first, with the one main button', async () => {
    const t = translator('en');
    const markup = await code('en');
    expect(headingOf(markup)).toBe(t('applyOne.enter.title'));
    const email = tagsOf(markup, 'input').find((each) => each.includes('type="email"')) ?? '';
    expect(email).toContain('autocomplete="email"');
    expect(markup).toContain('for="one-email"');
    expect(linksOf(markup)).toEqual([
      { text: t('door.code.change'), href: '/applications?lang=en' },
      { text: t('shell.signIn'), href: '/?lang=en' },
      { text: t('nav.privacy'), href: 'https://example.org/privacy?lang=en' },
    ]);
  });

  test.each(LOCALES)(
    'then the digits, in one field over six drawn boxes, in %s',
    async (locale) => {
      const t = translator(locale);
      const markup = await code(locale, { email: 'nora.example@example.org', code: SENT });
      // One field takes the six digits: a pasted code and the phone's own suggestion go into it whole.
      const field = tagsOf(markup, 'input').filter((each) => each.includes('one-time-code'));
      expect(field).toHaveLength(1);
      expect(field[0]).toContain('inputmode="numeric"');
      expect(field[0]).toContain('autofocus');
      expect(field[0]).not.toContain('disabled');
      expect(field[0]).not.toContain('maxlength');
      expect(tagsOf(markup, 'span').filter((each) => each.includes('data-digit'))).toHaveLength(6);

      const shown = 'n\u2022\u2022\u2022@example.org';
      expect(wordsOf(markup)).toContain(wordsOf(t('door.code.sent', { email: shown })));
      // The whole address is in the one field that is posted, and in no word of the page.
      expect(wordsOf(markup)).not.toContain('nora.example');
      const hidden = tagsOf(markup, 'input').filter((each) => each.includes('nora.example'));
      expect(hidden).toHaveLength(1);
      expect(hidden[0]).toContain('type="hidden"');

      const buttons = [...markup.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map((each) => [
        wordsOf(each[2] ?? ''),
        /value="([^"]*)"/.exec(each[1] ?? '')?.[1],
      ]);
      expect(buttons).toEqual([
        [t('door.continue'), 'enter'],
        [t('door.code.again'), 'code'],
      ]);
      expect(linksOf(markup)[0]?.text).toBe(t('door.code.change'));
    },
  );

  test('a season the email names stays in the ways back to the address', async () => {
    const markup = await code(
      'en',
      { email: 'nora@example.org', code: SENT },
      '/applications?season=example-season&lang=en',
    );
    const change = new URL(linksOf(markup)[0]?.href ?? '', APP_ORIGIN);
    expect(change.searchParams.get('season')).toBe('example-season');
  });

  test('a wrong code is said beside the field', async () => {
    const t = translator('en');
    const markup = await code('en', {
      email: 'nora@example.org',
      code: { ...SENT, fault: 'wrong' },
    });
    expect(wordsOf(markup)).toContain(t('applyOne.code.wrong'));
    expect(markup).toMatch(/<input[^>]*autocomplete="one-time-code"[^>]*aria-invalid="true"/);
  });

  test.each(LOCALES)(
    'a limit speaks of the code, and not of the answers of a form there is none of, in %s',
    async (locale) => {
      const t = translator(locale);
      const markup = await code(locale, { email: 'nora@example.org', code: SENT, notice: 'limit' });
      const alert = /<p\b[^>]*role="alert"[^>]*>([\s\S]*?)<\/p>/.exec(markup);
      expect(alert?.[0]).not.toContain('hidden');
      expect(wordsOf(alert?.[1] ?? '')).toBe(wordsOf(t('door.code.limit')));
      expect(wordsOf(markup)).not.toContain(wordsOf(t('applyOne.notice.limit')));
    },
  );

  test('says the same for every address: nothing of it is asked before the page is drawn', async () => {
    const one = await code('en', { email: 'known@example.org', code: SENT });
    const other = await code('en', { email: 'kaput@example.org', code: SENT });
    expect(one.replaceAll('known@', '')).toBe(other.replaceAll('kaput@', ''));
  });
});

test('an address is written with its first letter alone', () => {
  expect(maskedAddress('nora.example@example.org')).toBe('n\u2022\u2022\u2022@example.org');
  expect(maskedAddress('n@example.org')).toBe('n\u2022\u2022\u2022@example.org');
  expect(maskedAddress('')).toBe('');
});
