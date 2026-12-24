// docs/slices/P1-12.md, part 2 (acceptance 26 and 27): the frame of `app`'s pages (`App.astro`: the mark,
// the language switch, a main region, a footer with the public site's legal links), drawn through the
// account's page with the container API, since the frame replaces `Plain.astro` for every page of `app`;
// and the settings part 2 adds: `ORG_NAME` (required, as `web` requires it: ruling 30 after the review of
// part 2), the C3 master key and its id (optional for `app`'s start, read through `readKeySettings`), each
// refused when out of form by its name and never its value. Ruling 37 draws the frame through `/admin` and
// through the page of a refused sign-in as well; ruling 35 has the frame serve the platform's font. Since
// docs/slices/P1-18.md `/admin` is drawn in the control panel's layout (Panel.astro), not in this frame, and
// the language switch is the one control of decision 1, a menu of the languages.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { IDENTITY_PATHS, LEGAL_PATHS } from '@platform/core/identity';
import { SettingsError } from '@platform/core/settings';
import { type Locale, LOCALE_NAMES, LOCALES, translator } from '@platform/i18n';

import type { Access, Session } from '../src/guard.ts';
import App from '../src/layouts/App.astro';
import { frameDocument, frameOf } from '../src/layouts/frame.ts';
import type { AppServices } from '../src/middleware.ts';
import AccountPage from '../src/pages/account.astro';
import AdminPage from '../src/pages/admin/index.astro';
import { notAdmittedPage } from '../src/session.ts';
import { loadSettings } from '../src/settings.ts';

const APP_ORIGIN = 'https://app.example.org';
const WEB_ORIGIN = 'https://example.org';
const ORG_NAME = 'Lantern & Hollow Fellowship';
const MASTER_KEY = Buffer.alloc(32, 7).toString('base64');
const MASTER_KEY_ID = 'example-master-1';
const DATABASE = 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform';

/** Every setting of `app` with invented values, the C3 keys included. */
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
  DATABASE_APP_URL: DATABASE,
  ORG_NAME,
  C3_MASTER_KEY: MASTER_KEY,
  C3_MASTER_KEY_ID: MASTER_KEY_ID,
};

/** The environment `FULL` with `changes` over it; a change to `undefined` removes the setting. */
function envWith(changes: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const env: Record<string, string> = { ...FULL };
  for (const [name, value] of Object.entries(changes)) {
    if (value === undefined) Reflect.deleteProperty(env, name);
    else env[name] = value;
  }
  return env;
}

/** The error `loadSettings` throws for `env`; the test fails when it throws none or another. */
function refusalOf(env: Record<string, string>): SettingsError {
  try {
    loadSettings(env);
  } catch (error) {
    if (error instanceof SettingsError) return error;
    throw error;
  }
  throw new Error('loadSettings took the settings.');
}

/** The texts of a refusal a log or an answer could show. */
function textsOf(error: SettingsError): string {
  return [error.message, String(error), JSON.stringify(error.settings), error.stack ?? ''].join(
    '\n',
  );
}

// ---------------------------------------------------------------------------------------------------------
// Reading the markup
// ---------------------------------------------------------------------------------------------------------

function decoded(markup: string): string {
  return markup
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function textOf(markup: string): string {
  return decoded(
    markup
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' '),
  );
}

interface Element {
  attributes: Map<string, string>;
  /** The element's text, for an element that closes (`a`, `footer`). */
  text: string;
  /** Its markup between its tags. */
  inner: string;
}

function attributesOf(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of source.matchAll(/([^\s=/>]+)(?:\s*=\s*"([^"]*)")?/g)) {
    const [, name, value] = match;
    if (name !== undefined) attributes.set(name.toLowerCase(), decoded(value ?? ''));
  }
  return attributes;
}

/** Every element `name` of the markup that is not nested in another of its name. */
function elements(markup: string, name: string): Element[] {
  const found: Element[] = [];
  for (const match of markup.matchAll(
    new RegExp(`<${name}\\b([^>]*)>([\\s\\S]*?)</${name}>`, 'gi'),
  )) {
    const inner = match[2] ?? '';
    found.push({ attributes: attributesOf(match[1] ?? ''), inner, text: textOf(inner).trim() });
  }
  return found;
}

/** The markup with every attribute's value emptied: what is left is elements and text. */
function withoutAttributeValues(markup: string): string {
  return markup.replace(/="[^"]*"/g, '=""');
}

/** The address a link points to, read against the page's own address. */
function targetOf(link: Element, page: string): URL {
  return new URL(link.attributes.get('href') ?? '', page);
}

// ---------------------------------------------------------------------------------------------------------
// The account's page in the frame
// ---------------------------------------------------------------------------------------------------------

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: 1_800_000_000_000,
  handle: 'example-handle',
  verifiedEmail: undefined,
};

const SIGNED_IN: Access = {
  session: SESSION,
  person: undefined,
  actor: undefined,
  decision: undefined,
};

/** The seeded System Admin of the access harness, in a session with a second factor: a staff role. */
const ADMIN = PERSONAS.find((persona) => persona.role === 'system_admin');
const ADMIN_ACTOR = ADMIN === undefined ? undefined : actorOf(ADMIN);
const STAFF_SIGNED_IN: Access = {
  session: SESSION,
  person: ADMIN_ACTOR?.person,
  actor: ADMIN_ACTOR === undefined ? undefined : { ...ADMIN_ACTOR, secondFactor: true },
  decision: undefined,
};

/**
 * A pool whose every statement answers no row, and every count none: the overview's numbers read through it
 * (src/panel/overview.ts) as an empty database.
 */
const EMPTY_POOL = (() => {
  const client = {
    query: (): Promise<{ rows: never[]; rowCount: number }> =>
      Promise.resolve({ rows: [], rowCount: 0 }),
    release: (): void => undefined,
  };
  return {
    connect: (): Promise<typeof client> => Promise.resolve(client),
    query: client.query,
  };
})();

interface Drawn {
  status: number;
  body: string;
  /** The page's own address. */
  page: string;
}

/**
 * A page of `app` at `path`, signed in, on a deployment with `env`; a page of the control panel signed in
 * with a staff role, on a database that holds nothing.
 */
async function drawPage(
  component: typeof AccountPage,
  path: string,
  env: Readonly<Record<string, string>> = FULL,
): Promise<Drawn> {
  const page = new URL(path, APP_ORIGIN).href;
  const panel = new URL(page).pathname.startsWith('/admin');
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(component, {
    request: new Request(page),
    locals: {
      settings: loadSettings(env),
      requestId: 'example-request-id',
      access: panel ? STAFF_SIGNED_IN : SIGNED_IN,
      services: () => ({ pool: EMPTY_POOL }) as unknown as AppServices,
    },
    partial: false,
  });
  return { status: response.status, body: await response.text(), page };
}

/** The account's page at `path`, signed in, on a deployment with `env`. */
function drawAccount(path: string, env: Readonly<Record<string, string>> = FULL): Promise<Drawn> {
  return drawPage(AccountPage, path, env);
}

/**
 * Checks what every drawing of the frame shows: the root element in `locale`, the mark that names the
 * organisation by `ORG_NAME` and leads to the public site's home page in that language, and the footer's
 * links to the public site's privacy and terms pages, named as the public site names them.
 */
function expectFrame(drawn: Drawn, locale: Locale): void {
  const t = translator(locale);
  const [html] = elements(drawn.body, 'html');
  expect(html?.attributes.get('lang')).toBe(locale);
  // The light theme is declared on the root element (docs/plan/05-design.md §1.6).
  expect(html?.attributes.get('data-theme')).toBe('light');

  // The first link of the page skips to the main region, in the page's language.
  const [skip] = elements(drawn.body, 'a');
  expect(skip?.attributes.get('href')).toBe('#main');
  expect(skip?.text).toBe(t('app.frame.skip'));
  const [main] = elements(drawn.body, 'main');
  expect(main?.attributes.get('id')).toBe('main');

  const marks = elements(drawn.body, 'a').filter(
    (link) => link.attributes.get('class') === 'app-mark',
  );
  expect(marks).toHaveLength(1);
  const [mark] = marks;
  expect(mark?.text).toBe(ORG_NAME);
  // The mark's accessible name names the organisation and its home page.
  expect(mark?.attributes.get('aria-label')).toBe(t('app.frame.home', { organisation: ORG_NAME }));
  expect(mark?.attributes.get('aria-label')).toContain(ORG_NAME);
  const home = mark === undefined ? undefined : targetOf(mark, drawn.page);
  expect(home?.origin).toBe(WEB_ORIGIN);
  expect(home?.pathname).toBe('/');
  expect(home?.searchParams.get('lang')).toBe(locale);

  const [footer] = elements(drawn.body, 'footer');
  expect(footer?.text).toContain(ORG_NAME);
  const links = elements(footer?.inner ?? '', 'a');
  for (const [path, key] of [
    [LEGAL_PATHS.privacy, 'nav.privacy'],
    [LEGAL_PATHS.terms, 'nav.terms'],
  ] as const) {
    const link = links.find((candidate) => {
      const target = targetOf(candidate, drawn.page);
      return target.origin === WEB_ORIGIN && target.pathname === path;
    });
    expect(link, path).toBeDefined();
    expect(link?.text).toBe(t(key));
    expect(link === undefined ? null : targetOf(link, drawn.page).searchParams.get('lang')).toBe(
      locale,
    );
  }
}

/** The page of a refused sign-in in `locale`, drawn with the settings of `env` (src/session.ts). */
async function drawRefusal(
  locale: Locale,
  env: Readonly<Record<string, string>> = FULL,
): Promise<Drawn> {
  const settings = loadSettings(env);
  const response = notAdmittedPage(locale, settings.webOrigin, settings.organisation);
  // The callback's own address, which the page is the answer of.
  const page = new URL('/auth/callback', APP_ORIGIN).href;
  return { status: response.status, body: await response.text(), page };
}

/** The props of `App.astro` a test gives it. */
interface FrameProps {
  title: string;
  locale: Locale;
  handle?: string;
  languages?: boolean;
  keepQuery?: boolean;
}

/** `App.astro` alone at `path`, with `props` and an invented heading in its main region. */
async function drawFrame(path: string, props: FrameProps): Promise<Drawn> {
  const page = new URL(path, APP_ORIGIN).href;
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(App, {
    request: new Request(page),
    locals: {
      settings: loadSettings(FULL),
      requestId: 'example-request-id',
      access: SIGNED_IN,
      services: () => ({}) as unknown as AppServices,
    },
    // A copy as a plain object: the container types its props as a record.
    props: { ...props },
    slots: { default: '<h1>Example page</h1>' },
    partial: false,
  });
  return { status: response.status, body: await response.text(), page };
}

/** The language switches of a page: its `nav` elements of the class `app-languages`. */
function languageSwitches(body: string): Element[] {
  return elements(body, 'nav').filter((nav) => nav.attributes.get('class') === 'app-languages');
}

describe('test 26: the frame of app', () => {
  test.each(LOCALES)(
    'draws the page in %s, with its name, a main region and a footer',
    async (locale) => {
      const drawn = await drawAccount(`/account?lang=${locale}`);
      expect(drawn.status).toBe(200);
      const [html] = elements(drawn.body, 'html');
      expect(html?.attributes.get('lang')).toBe(locale);
      expect(elements(drawn.body, 'main')).toHaveLength(1);
      expect(elements(drawn.body, 'footer')).toHaveLength(1);
      expect(textOf(drawn.body)).toContain(ORG_NAME);
      // The page itself is still drawn inside the frame.
      const [main] = elements(drawn.body, 'main');
      expect(main?.text).toContain(translator(locale)('portal.page.data'));
    },
  );

  test.each(LOCALES)(
    'in %s, the footer links the legal pages of the public site',
    async (locale) => {
      const drawn = await drawAccount(`/account?lang=${locale}`);
      const t = translator(locale);
      const [footer] = elements(drawn.body, 'footer');
      const links = elements(footer?.inner ?? '', 'a');
      for (const [path, key] of [
        [LEGAL_PATHS.privacy, 'nav.privacy'],
        [LEGAL_PATHS.terms, 'nav.terms'],
      ] as const) {
        const link = links.find((candidate) => {
          const target = targetOf(candidate, drawn.page);
          return target.origin === WEB_ORIGIN && target.pathname === path;
        });
        expect(link, path).toBeDefined();
        expect(link?.text).toBe(t(key));
      }
    },
  );

  test('takes WEB_ORIGIN written with its closing slash, and links the legal pages without a double slash', async () => {
    const drawn = await drawAccount('/account?lang=en', envWith({ WEB_ORIGIN: `${WEB_ORIGIN}/` }));
    const hrefs = elements(drawn.body, 'a').map((link) => link.attributes.get('href') ?? '');
    expect(hrefs.some((href) => href.startsWith(`${WEB_ORIGIN}${LEGAL_PATHS.privacy}`))).toBe(true);
    expect(hrefs.some((href) => href.includes('//privacy') || href.includes('//terms'))).toBe(
      false,
    );
  });

  test.each(LOCALES)(
    'in %s, the language switch links each language by its own name',
    async (locale) => {
      const drawn = await drawAccount(`/account?lang=${locale}`);
      // The switch's links are this service's, each naming a language by `hreflang`: a legal link may
      // carry the language to the public site, a link within the page keeps the page's own address, and
      // a link to another page of this service keeps the page's language (the account's link to its
      // notices, docs/slices/P1-14.md, ruling 21) without naming another.
      const switches = elements(drawn.body, 'a')
        .filter((link) => !(link.attributes.get('href') ?? '').startsWith('#'))
        .filter((link) => link.attributes.has('hreflang'))
        .map((link) => ({ link, target: targetOf(link, drawn.page) }))
        .filter(({ target }) => target.origin === APP_ORIGIN && target.searchParams.has('lang'));
      expect(switches.map(({ target }) => target.searchParams.get('lang')).sort()).toEqual(
        [...LOCALES].sort(),
      );
      for (const { link, target } of switches) {
        const other = target.searchParams.get('lang') as Locale;
        // Each link is this page in the other language.
        expect(target.pathname).toBe('/account');
        expect(link.text).toContain(LOCALE_NAMES[other]);
        expect(link.attributes.get('hreflang')).toBe(other);
      }
      const current = switches.filter(({ link }) => link.attributes.get('aria-current') === 'true');
      expect(current.map(({ target }) => target.searchParams.get('lang'))).toEqual([locale]);
    },
  );

  // docs/slices/P2-02.md: the account's page is drawn in the portal, whose account menu, at the foot of the
  // side bar, names the account and holds the sign-out, as the control panel's does.
  test.each(LOCALES)(
    "in %s, the account's menu of a page behind a session names the account's handle and holds the sign-out",
    async (locale) => {
      const drawn = await drawAccount(`/account?lang=${locale}`);
      const t = translator(locale);
      const [side] = elements(drawn.body, 'aside');
      expect(side?.text).toContain(t('account.signedInAs'));
      expect(side?.text).toContain(`@${SESSION.handle}`);
      // The sign-out is a form that posts to the sign-out route, with its one button.
      const forms = elements(side?.inner ?? '', 'form');
      expect(forms).toHaveLength(1);
      const [form] = forms;
      expect(form?.attributes.get('method')).toBe('post');
      expect(form?.attributes.get('action')).toBe(IDENTITY_PATHS.signOut);
      const buttons = elements(form?.inner ?? '', 'button');
      expect(buttons.map((button) => button.attributes.get('type'))).toEqual(['submit']);
      expect(buttons.map((button) => button.text)).toEqual([t('account.signOut')]);
    },
  );

  test('App.astro leaves the language switch out when a page gives languages false, and draws it unless given', async () => {
    const without = await drawFrame('/guardian/example-token', {
      title: 'Example page',
      locale: 'es',
      languages: false,
    });
    expect(languageSwitches(without.body)).toEqual([]);
    // The rest of the frame is drawn all the same.
    expectFrame(without, 'es');

    const unless = await drawFrame('/guardian/example-token', {
      title: 'Example page',
      locale: 'es',
    });
    expect(languageSwitches(unless.body)).toHaveLength(1);
  });

  test('frameOf offers the language switch unless languages is given as false', () => {
    const options = { locale: 'ro', webOrigin: WEB_ORIGIN, organisation: ORG_NAME } as const;
    const given = frameDocument({
      frame: frameOf(options),
      title: 'Example page',
      style: '',
      main: '<h1>Example page</h1>',
    });
    const [nav] = languageSwitches(given);
    const links = elements(nav?.inner ?? '', 'a');
    expect(links.map((link) => link.attributes.get('hreflang')).sort()).toEqual(
      [...LOCALES].sort(),
    );
    expect(
      links
        .filter((link) => link.attributes.get('aria-current') === 'true')
        .map((link) => link.attributes.get('hreflang')),
    ).toEqual(['ro']);
    expect(frameOf({ ...options, languages: true }).languages).toEqual(frameOf(options).languages);
    expect(frameOf({ ...options, languages: false }).languages).toBeUndefined();
  });

  test('ruling 60: the language switch keeps the parameters of the address but those of what was just done', () => {
    const options = { locale: 'en', webOrigin: WEB_ORIGIN, organisation: ORG_NAME } as const;
    const hrefs = (url?: string): string[] =>
      (
        frameOf({ ...options, ...(url === undefined ? {} : { url: new URL(url, APP_ORIGIN) }) })
          .languages?.links ?? []
      ).map((link) => link.href);
    expect(hrefs()).toEqual(['?lang=en', '?lang=ro', '?lang=es']);
    expect(hrefs('/apply/example?step=church&lang=ro')).toEqual([
      '?step=church&lang=en',
      '?step=church&lang=ro',
      '?step=church&lang=es',
    ]);
    expect(
      hrefs('/admin/inbox?status=new&status=open&assignee=%3Cb%3E&done=status&error=x&sent=1')[0],
    ).toBe('?status=new&status=open&assignee=%3Cb%3E&lang=en');
    // Each name of what was just done, alone beside the step that is kept.
    for (const name of [
      'asked',
      'asset',
      'changed',
      'done',
      'error',
      'expected',
      'file',
      'id',
      'left',
      'question',
      'saved',
      'sent',
      'withdrawn',
    ]) {
      expect(hrefs(`/apply/example?${name}=1&step=church`)[0], name).toBe('?step=church&lang=en');
    }
  });

  test('ruling 60: the page of a failed sign-in keeps nothing of the address it was sent to', async () => {
    const drawn = await drawFrame('/auth/failed?code=abc&state=def&lang=en', {
      title: 'Example page',
      locale: 'en',
      keepQuery: false,
    });
    const [nav] = languageSwitches(drawn.body);
    for (const link of elements(nav?.inner ?? '', 'a')) {
      expect(link.attributes.get('href')).toMatch(/^\?lang=(en|ro|es)$/);
    }
  });

  test('draws the organisation name as text, never as markup', async () => {
    const name = 'Lantern <b>Hollow</b>';
    const drawn = await drawAccount('/account?lang=en', envWith({ ORG_NAME: name }));
    expect(textOf(drawn.body)).toContain(name);
    // An attribute's value may hold `<` as it is; outside attribute values none is markup.
    expect(withoutAttributeValues(drawn.body)).not.toContain('<b>Hollow');
  });

  test('holds no script element and no style attribute', async () => {
    for (const locale of LOCALES) {
      const drawn = await drawAccount(`/account?lang=${locale}`);
      expect(drawn.body).not.toMatch(/<script\b/i);
      expect(drawn.body).not.toMatch(/<[^>]+\sstyle\s*=/i);
    }
  });

  test('draws the frame without the C3 settings as well', async () => {
    const drawn = await drawAccount(
      '/account?lang=en',
      envWith({ C3_MASTER_KEY: undefined, C3_MASTER_KEY_ID: undefined }),
    );
    expect(drawn.status).toBe(200);
    expect(textOf(drawn.body)).toContain(ORG_NAME);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Ruling 37: the frame through /admin and through the page of a refused sign-in
// ---------------------------------------------------------------------------------------------------------

describe('ruling 37: the frame through every hand that draws it', () => {
  // docs/slices/P2-02.md: the account's page is drawn in the portal (Portal.astro), whose mark is the
  // organisation's name alone and whose footer is the frame's.
  test.each(LOCALES)('through /account in %s: the portal (P2-02)', async (locale) => {
    const drawn = await drawAccount(`/account?lang=${locale}`);
    expect(drawn.status).toBe(200);
    const t = translator(locale);
    const [html] = elements(drawn.body, 'html');
    expect(html?.attributes.get('lang')).toBe(locale);
    expect(html?.attributes.get('data-theme')).toBe('light');
    const [skip] = elements(drawn.body, 'a');
    expect(skip?.attributes.get('href')).toBe('#main');
    expect(skip?.text).toBe(t('app.frame.skip'));
    const [main] = elements(drawn.body, 'main');
    expect(main?.attributes.get('id')).toBe('main');
    // The layout draws the page's one title.
    expect(elements(main?.inner ?? '', 'h1').map((heading) => heading.text)).toEqual([
      t('account.title'),
    ]);
    const [mark, ...others] = elements(drawn.body, 'a').filter(
      (link) => link.attributes.get('class') === 'pn-mark',
    );
    expect(others).toEqual([]);
    const [markName] = elements(mark?.inner ?? '', 'span');
    expect(markName?.text).toBe(ORG_NAME);
    const home = mark === undefined ? undefined : targetOf(mark, drawn.page);
    expect(home?.origin).toBe(WEB_ORIGIN);
    expect(home?.pathname).toBe('/');
    expect(home?.searchParams.get('lang')).toBe(locale);
    const [footer] = elements(drawn.body, 'footer');
    expect(footer?.text).toContain(ORG_NAME);
    const links = elements(footer?.inner ?? '', 'a');
    for (const [path, key] of [
      [LEGAL_PATHS.privacy, 'nav.privacy'],
      [LEGAL_PATHS.terms, 'nav.terms'],
    ] as const) {
      const link = links.find((candidate) => {
        const target = targetOf(candidate, drawn.page);
        return target.origin === WEB_ORIGIN && target.pathname === path;
      });
      expect(link, path).toBeDefined();
      expect(link?.text).toBe(t(key));
      expect(link === undefined ? null : targetOf(link, drawn.page).searchParams.get('lang')).toBe(
        locale,
      );
    }
  });

  test.each(LOCALES)(
    'through /admin in %s: the control panel, with its own title and the one language control (P1-18)',
    async (locale) => {
      const drawn = await drawPage(AdminPage, `/admin?lang=${locale}`);
      expect(drawn.status).toBe(200);
      const t = translator(locale);
      const [html] = elements(drawn.body, 'html');
      expect(html?.attributes.get('lang')).toBe(locale);
      expect(html?.attributes.get('data-theme')).toBe('light');
      const [skip] = elements(drawn.body, 'a');
      expect(skip?.attributes.get('href')).toBe('#main');
      expect(skip?.text).toBe(t('app.frame.skip'));
      const [main] = elements(drawn.body, 'main');
      expect(main?.attributes.get('id')).toBe('main');
      // The layout draws the page's one title.
      expect(elements(main?.inner ?? '', 'h1').map((heading) => heading.text)).toEqual([
        t('panel.page.overview'),
      ]);
      // The mark names the organisation and leads to the public site in the page's language.
      const [mark] = elements(drawn.body, 'a').filter(
        (link) => link.attributes.get('class') === 'pf-name',
      );
      expect(mark?.text).toBe(ORG_NAME);
      const home = mark === undefined ? undefined : targetOf(mark, drawn.page);
      expect(home?.origin).toBe(WEB_ORIGIN);
      expect(home?.searchParams.get('lang')).toBe(locale);
      // One language control in the menu of the person's picture (docs/slices/P1-22.md, section 3.0), each language
      // a button of the form that saves it on the person, the one in use marked.
      const [languages, ...others] = languageSwitches(drawn.body);
      expect(others).toEqual([]);
      const [save] = elements(languages?.inner ?? '', 'form');
      expect(save?.attributes.get('action')).toBe('/admin/settings/language');
      expect(save?.attributes.get('method')).toBe('post');
      const rows = elements(languages?.inner ?? '', 'button');
      expect(rows.map((row) => row.attributes.get('name'))).toEqual(rows.map(() => 'locale'));
      expect(rows.map((row) => row.attributes.get('value')).sort()).toEqual([...LOCALES].sort());
      expect(
        rows
          .filter((row) => row.attributes.get('aria-current') === 'true')
          .map((row) => row.attributes.get('value')),
      ).toEqual([locale]);
      // The sign-out is a form that posts to the sign-out route.
      const signOut = elements(drawn.body, 'form').filter(
        (form) => form.attributes.get('action') === IDENTITY_PATHS.signOut,
      );
      expect(signOut.map((form) => form.attributes.get('method'))).toEqual(['post']);
      expect(drawn.body).not.toMatch(/<script\b/i);
      expect(drawn.body).not.toMatch(/<[^>]+\sstyle\s*=/i);
    },
  );

  test.each(LOCALES)(
    'through the page of a refused sign-in in %s, with its status and its words (P0-02c)',
    async (locale) => {
      const drawn = await drawRefusal(locale);
      expect(drawn.status).toBe(403);
      expectFrame(drawn, locale);
      const t = translator(locale);
      const [main] = elements(drawn.body, 'main');
      expect(elements(main?.inner ?? '', 'h1').map((heading) => heading.text)).toEqual([
        t('account.notAdmitted.title'),
      ]);
      expect(main?.text).toContain(t('account.notAdmitted.text'));
      const back = elements(main?.inner ?? '', 'a');
      expect(back.map((link) => link.text)).toEqual([t('account.notAdmitted.back')]);
      expect(back.map((link) => targetOf(link, drawn.page).href)).toEqual([`${WEB_ORIGIN}/`]);
      // Its language switch is left out: its links would lead back to the callback, which answers once.
      const switches = elements(drawn.body, 'nav').filter(
        (nav) => nav.attributes.get('class') === 'app-languages',
      );
      expect(switches).toEqual([]);
      expect(drawn.body).not.toMatch(/<script\b/i);
    },
  );

  test('the page of a refused sign-in writes the organisation name as text, never as markup', async () => {
    const name = 'Lantern <em>Hollow</em>';
    const drawn = await drawRefusal('en', envWith({ ORG_NAME: name }));
    // The name is written in the mark, its label and the footer's line: each time with its `<` escaped.
    expect(drawn.body).not.toContain('<em');
    expect(drawn.body).toContain('Lantern &lt;em&gt;Hollow&lt;/em&gt;');
    const [footer] = elements(drawn.body, 'footer');
    expect(footer?.text).toContain(name);
  });

  test("names the organisation by ORG_NAME in each hand, never by the public site's host", async () => {
    const name = 'Example Missions';
    const env = envWith({ ORG_NAME: name });
    for (const drawn of [
      await drawPage(AccountPage, '/account?lang=en', env),
      await drawPage(AdminPage, '/admin?lang=en', env),
      await drawRefusal('en', env),
    ]) {
      // The frame's mark, the portal's, or the name over the control panel's side bar.
      const [mark] = elements(drawn.body, 'a').filter((link) =>
        ['app-mark', 'pn-mark', 'pf-name'].includes(link.attributes.get('class') ?? ''),
      );
      const [markName] = elements(mark?.inner ?? '', 'span');
      expect(markName?.text ?? mark?.text).toBe(name);
      expect(textOf(drawn.body)).not.toContain(new URL(WEB_ORIGIN).host + ' ');
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// Ruling 35: the platform's font
// ---------------------------------------------------------------------------------------------------------

const LAYOUTS = fileURLToPath(new URL('../src/layouts/', import.meta.url));
const FONT_FACES = fileURLToPath(new URL('../../../packages/ui/src/fonts.css', import.meta.url));

/** The style sheets a component's frontmatter imports, as files on disk (a package's by its exports). */
function sheetsImportedBy(component: string): string[] {
  const source = readFileSync(component, 'utf8');
  const frontmatter = /^---\n([\s\S]*?)\n---/.exec(source)?.[1] ?? '';
  const require = createRequire(component);
  return [...frontmatter.matchAll(/^import\s+'([^']+\.css)';$/gm)].map(([, specifier = '']) =>
    specifier.startsWith('.') ? resolve(dirname(component), specifier) : require.resolve(specifier),
  );
}

describe('ruling 35: the frame serves the platform font as the public site does', () => {
  test("App.astro imports packages/ui's font faces, which name a file served by app itself", () => {
    expect(sheetsImportedBy(resolve(LAYOUTS, 'App.astro'))).toContain(FONT_FACES);
    const faces = readFileSync(FONT_FACES, 'utf8');
    expect(faces).toContain("font-family: 'Inter Variable'");
    // A relative address: the build copies the file into app's own assets (font-src 'self').
    const sources = [...faces.matchAll(/url\('([^']+)'\)/g)].map(([, address = '']) => address);
    expect(sources.length).toBeGreaterThan(0);
    for (const address of sources) expect(address).toMatch(/^\.\/fonts\/[^/]+\.woff2$/);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Acceptance 27: the settings of part 2
// ---------------------------------------------------------------------------------------------------------

describe('test 27: the settings of part 2', () => {
  test('27: take every setting, the C3 keys included', () => {
    expect(() => loadSettings(FULL)).not.toThrow();
  });

  test('ruling 30: refuse an environment without ORG_NAME, naming ORG_NAME', () => {
    expect(refusalOf(envWith({ ORG_NAME: undefined })).settings).toEqual(['ORG_NAME']);
    expect(refusalOf(envWith({ ORG_NAME: '' })).settings).toEqual(['ORG_NAME']);
  });

  test('27: start without the two C3 settings', () => {
    expect(() =>
      loadSettings(envWith({ C3_MASTER_KEY: undefined, C3_MASTER_KEY_ID: undefined })),
    ).not.toThrow();
  });

  test.each([
    ['both empty', { C3_MASTER_KEY: '', C3_MASTER_KEY_ID: '' }],
    ['the key empty, the id missing', { C3_MASTER_KEY: '', C3_MASTER_KEY_ID: undefined }],
    ['the key missing, the id empty', { C3_MASTER_KEY: undefined, C3_MASTER_KEY_ID: '' }],
  ])('27: an empty C3 setting counts as not set (%s): app starts without the key', (_, changes) => {
    expect(loadSettings(envWith(changes)).masterKey).toBeUndefined();
  });

  test('27: an empty C3 setting beside the other set is the fault of the empty one', () => {
    expect(refusalOf(envWith({ C3_MASTER_KEY_ID: '' })).settings).toEqual(['C3_MASTER_KEY_ID']);
  });

  test.each([
    ['31 bytes', Buffer.alloc(31, 7).toString('base64')],
    ['33 bytes', Buffer.alloc(33, 7).toString('base64')],
    ['no base64', 'not-a-key-of-the-example-0001!!!!!!!!!!!!!'],
    ['base64 without its padding', MASTER_KEY.replace(/=+$/, '')],
  ])('27: refuse a master key of %s, naming C3_MASTER_KEY and not its value', (_, value) => {
    const error = refusalOf(envWith({ C3_MASTER_KEY: value }));
    expect(error.settings).toEqual(['C3_MASTER_KEY']);
    expect(textsOf(error)).not.toContain(value);
  });

  test.each([
    ['upper case', 'Example-Master'],
    ['33 characters', 'k'.repeat(33)],
    ['a space', 'example master'],
  ])('27: refuse a key id with %s, naming C3_MASTER_KEY_ID and not its value', (_, value) => {
    const error = refusalOf(envWith({ C3_MASTER_KEY_ID: value }));
    expect(error.settings).toEqual(['C3_MASTER_KEY_ID']);
    expect(textsOf(error)).not.toContain(value);
  });

  test('27: refuse one C3 setting without the other, naming the missing one', () => {
    expect(refusalOf(envWith({ C3_MASTER_KEY_ID: undefined })).settings).toEqual([
      'C3_MASTER_KEY_ID',
    ]);
    const error = refusalOf(envWith({ C3_MASTER_KEY: undefined }));
    expect(error.settings).toEqual(['C3_MASTER_KEY']);
    expect(textsOf(error)).not.toContain(MASTER_KEY_ID);
  });

  test('27: a master key out of form never shows the key, even beside another fault', () => {
    const key = Buffer.alloc(31, 9).toString('base64');
    const error = refusalOf(envWith({ C3_MASTER_KEY: key, C3_MASTER_KEY_ID: 'Bad Id' }));
    expect([...error.settings].sort()).toEqual(['C3_MASTER_KEY', 'C3_MASTER_KEY_ID']);
    expect(textsOf(error)).not.toContain(key);
    expect(textsOf(error)).not.toContain('Bad Id');
  });

  test.each([
    ['another scheme', 'mysql://app_rw:database-password-0001@db.example.org/platform'],
    ['no address', 'database-password-0001'],
  ])(
    '27: refuse a database address with %s, naming DATABASE_APP_URL and not its value',
    (_, value) => {
      const error = refusalOf(envWith({ DATABASE_APP_URL: value }));
      expect(error.settings).toEqual(['DATABASE_APP_URL']);
      expect(textsOf(error)).not.toContain('database-password-0001');
    },
  );

  test.each([
    ['a range of prefix 0', '0.0.0.0/0'],
    ['no address', 'proxy.example.org'],
    ['a prefix out of range', '10.0.0.0/33'],
  ])(
    '27: refuse a proxy list with %s, naming APP_TRUSTED_PROXIES and not its value',
    (_, value) => {
      const error = refusalOf(envWith({ APP_TRUSTED_PROXIES: value }));
      expect(error.settings).toEqual(['APP_TRUSTED_PROXIES']);
      expect(textsOf(error)).not.toContain(value);
    },
  );

  test.each([
    ['a line break', 'Lantern\nHollow'],
    ['a control character', 'Lantern\u0007Hollow'],
    ['nothing but spaces', '   '],
  ])('27: refuse an organisation name with %s, naming ORG_NAME and not its value', (_, value) => {
    const error = refusalOf(envWith({ ORG_NAME: value }));
    expect(error.settings).toEqual(['ORG_NAME']);
    if (value.trim() !== '') expect(textsOf(error)).not.toContain(value);
  });
});
