// Acceptance test 11 of docs/slices/P1-15.md (decision 16): the footer's social links are settings of
// `web`, each an `https:` address on its network's host with no user name, port, query or fragment; set, the
// footer shows a text link named after the network in the same window, with nothing of the network
// loaded; unset, nothing.
//
// The footer is drawn inside the site's frame with the container API, so that the links show whichever way
// the frame hands the settings to the footer. No season is featured: the frame reads no database.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test, vi } from 'vitest';

import { SettingsError } from '@platform/core/settings';
import { translator, type Locale } from '@platform/i18n';

import Site from '../src/layouts/Site.astro';
import type * as PicturesModule from '../src/pictures.ts';
import { loadSettings } from '../src/settings.ts';
import { testLocals, testSettings } from './support/locals.ts';

// Every page reads the drawn pictures for its preview (docs/slices/P1-21.md); these tests draw it without any.
vi.mock('../src/pictures.ts', async (importOriginal) => {
  const original = await importOriginal<typeof PicturesModule>();
  return { ...original, picturesFor: () => Promise.resolve([]) };
});

const NEEDED = {
  WEB_ORIGIN: 'https://www.example.org',
  APP_ORIGIN: 'https://app.example.org',
  ORG_NAME: 'Example Mission',
};

const INSTAGRAM = 'https://www.instagram.com/example.mission';
const FACEBOOK = 'https://facebook.com/example.mission';

const SOCIAL = { SOCIAL_INSTAGRAM_URL: INSTAGRAM, SOCIAL_FACEBOOK_URL: FACEBOOK };

/** The names of the settings `env` is refused for, or none. */
function invalid(env: Record<string, string | undefined>): readonly string[] {
  try {
    loadSettings(env);
  } catch (error) {
    if (error instanceof SettingsError) return error.settings;
    throw error;
  }
  return [];
}

/** Values each of the two settings refuses: `<host>` stands for the setting's own network. */
const REFUSED = [
  ['http:', 'http://<host>/example.mission'],
  ['another host', 'https://example.org/example.mission'],
  ['a host that only ends with the network', 'https://<host>.secret-host.example/example.mission'],
  ['a subdomain other than www', 'https://m.<host>/example.mission'],
  ['a user name', 'https://someone@<host>/example.mission'],
  ['a user name and password', 'https://someone:secret-word@<host>/example.mission'],
  // Ruling 28: a port written is refused whatever it is; the parser drops the default one, so the value as
  // written is what is read.
  ['the default port written', 'https://<host>:443/example.mission'],
  ['the default port written with a leading zero', 'https://<host>:0443/example.mission'],
  ['an empty port', 'https://<host>:/example.mission'],
  ['another port', 'https://<host>:8443/example.mission'],
  ['a query', 'https://<host>/example.mission?ref=secret-query'],
  ['a fragment', 'https://<host>/example.mission#secret-fragment'],
  // The parser reads a backslash as a slash and escapes a space, so only the value as written shows them.
  ['a backslash', 'https://<host>/example\\mission'],
  ['a space', 'https://<host>/example mission'],
  ['no address', 'secret-host.example'],
  ['a script', 'javascript:alert(1)'],
] as const;

const NETWORKS = [
  { setting: 'SOCIAL_INSTAGRAM_URL', host: 'instagram.com', other: 'facebook.com' },
  { setting: 'SOCIAL_FACEBOOK_URL', host: 'facebook.com', other: 'instagram.com' },
] as const;

describe("acceptance 11: web's settings of the social links", () => {
  test('11: each is optional: without them the settings hold no social address', () => {
    const settings = loadSettings(NEEDED);
    expect(JSON.stringify(settings)).not.toMatch(/instagram|facebook/i);
  });

  test('11: each takes an https address on its network host, with or without www', () => {
    const settings = JSON.stringify(loadSettings({ ...NEEDED, ...SOCIAL }));
    expect(settings).toContain(INSTAGRAM);
    expect(settings).toContain(FACEBOOK);

    const other = JSON.stringify(
      loadSettings({
        ...NEEDED,
        SOCIAL_INSTAGRAM_URL: 'https://instagram.com/example.mission',
        SOCIAL_FACEBOOK_URL: 'https://www.facebook.com/example.mission',
      }),
    );
    expect(other).toContain('https://instagram.com/example.mission');
    expect(other).toContain('https://www.facebook.com/example.mission');
  });

  test('11: one may be set without the other', () => {
    const only = JSON.stringify(loadSettings({ ...NEEDED, SOCIAL_FACEBOOK_URL: FACEBOOK }));
    expect(only).toContain(FACEBOOK);
    expect(only).not.toMatch(/instagram/i);
  });

  for (const { setting, host, other } of NETWORKS) {
    test.each(REFUSED)(
      `11: ${setting} refuses %s, naming the setting and not the value`,
      (_, form) => {
        const value = form.replaceAll('<host>', host);
        expect(invalid({ ...NEEDED, [setting]: value })).toEqual([setting]);
        try {
          loadSettings({ ...NEEDED, [setting]: value });
          expect.unreachable();
        } catch (error) {
          expect(error).toBeInstanceOf(SettingsError);
          expect(String(error)).toBe(`SettingsError: Invalid settings: ${setting}`);
          expect(String(error)).not.toMatch(/secret|someone|example\.mission|alert/);
        }
      },
    );

    test(`11: ${setting} refuses the other network's host`, () => {
      expect(invalid({ ...NEEDED, [setting]: `https://${other}/example.mission` })).toEqual([
        setting,
      ]);
    });
  }

  test('11: both refused are both named, in order', () => {
    expect(
      invalid({
        ...NEEDED,
        SOCIAL_INSTAGRAM_URL: 'http://instagram.com/example.mission',
        SOCIAL_FACEBOOK_URL: 'https://facebook.com/example.mission?ref=x',
      }),
    ).toEqual(['SOCIAL_FACEBOOK_URL', 'SOCIAL_INSTAGRAM_URL']);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The footer drawn
// ---------------------------------------------------------------------------------------------------------

/** The frame of the About page in `locale`, on a deployment with `extra` settings, with no database. */
async function drawn(locale: Locale, extra: Record<string, string>): Promise<string> {
  const settings = testSettings(extra);
  const locals: App.Locals = {
    ...testLocals(locale, { path: '/about', settings }),
    featured: Promise.resolve(null),
  };
  const container = await AstroContainer.create();
  return container.renderToString(Site, {
    props: { title: 'About' },
    locals,
    slots: { default: '<p>The page.</p>' },
  });
}

/** The footer of a drawn frame. */
function footerOf(markup: string): string {
  const match = /<footer\b[\s\S]*?<\/footer>/i.exec(markup);
  expect(match, 'the frame draws a footer').not.toBeNull();
  return match?.[0] ?? '';
}

interface Anchor {
  attributes: string;
  href: string;
  text: string;
}

/** The links of `markup` whose address is on `host`, with or without `www.`. */
function linksTo(markup: string, host: string): Anchor[] {
  const anchors: Anchor[] = [];
  for (const match of markup.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attributes = match[1] ?? '';
    const href = /\bhref="([^"]*)"/i.exec(attributes)?.[1] ?? '';
    if (!URL.canParse(href.replaceAll('&amp;', '&'))) continue;
    const linkHost = new URL(href.replaceAll('&amp;', '&')).hostname;
    if (linkHost !== host && linkHost !== `www.${host}`) continue;
    anchors.push({
      attributes,
      href,
      text: (match[2] ?? '')
        .replace(/<[^>]*>/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
    });
  }
  return anchors;
}

/** The name of a link that draws a sign and its words. */
function nameOf(anchor: Anchor | undefined): string | undefined {
  // Written beside the sign since docs/slices/P1-22.md, section 2, "The site", and by nothing else.
  expect(anchor?.attributes).not.toMatch(/\baria-label=/i);
  return anchor?.text;
}

describe('acceptance 11: the footer drawn', () => {
  test('11: the messages of the links are written in the three languages', () => {
    for (const locale of ['en', 'ro', 'es'] as const) {
      const t = translator(locale);
      for (const key of ['footer.instagram', 'footer.facebook'] as const) {
        expect(t(key)).not.toBe(key);
        expect(t(key).trim()).not.toBe('');
      }
    }
  });

  test.each(['en', 'ro', 'es'] as const)(
    '11: with both settings the footer shows one link per network, named after it, in %s',
    async (locale) => {
      const t = translator(locale);
      const footer = footerOf(await drawn(locale, SOCIAL));

      const instagram = linksTo(footer, 'instagram.com');
      const facebook = linksTo(footer, 'facebook.com');
      expect(instagram).toHaveLength(1);
      expect(facebook).toHaveLength(1);
      expect(instagram[0]?.href).toBe(INSTAGRAM);
      expect(facebook[0]?.href).toBe(FACEBOOK);
      // The sign is drawn on the page itself; the link's name is the network's.
      expect(nameOf(instagram[0])).toBe(t('footer.instagram'));
      expect(nameOf(facebook[0])).toBe(t('footer.facebook'));

      // In the same window: no target, and nothing that opens another.
      for (const link of [...instagram, ...facebook]) {
        expect(link.attributes).not.toMatch(/\btarget=/i);
        expect(link.attributes).not.toMatch(/\bonclick=/i);
      }
    },
  );

  test('11: nothing of either network is loaded: no image, script, frame or embed', async () => {
    const markup = await drawn('en', SOCIAL);
    for (const match of markup.matchAll(
      /<(img|script|iframe|embed|object|link|source)\b[^>]*>/gi,
    )) {
      expect(match[0]).not.toMatch(/instagram|facebook|fbcdn|cdninstagram/i);
    }
    // The networks' names stand only in the two links' addresses and the words of the messages.
    const outsideLinks = markup.replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, '');
    expect(outsideLinks).not.toMatch(/instagram\.com|facebook\.com/i);
  });

  test('11: with one setting the footer shows that link only', async () => {
    const footer = footerOf(await drawn('en', { SOCIAL_INSTAGRAM_URL: INSTAGRAM }));
    expect(linksTo(footer, 'instagram.com')).toHaveLength(1);
    expect(linksTo(footer, 'facebook.com')).toHaveLength(0);
  });

  test.each(['en', 'ro', 'es'] as const)(
    '11: without the settings the footer shows no social link in %s',
    async (locale) => {
      const markup = await drawn(locale, {});
      const footer = footerOf(markup);
      expect(linksTo(footer, 'instagram.com')).toHaveLength(0);
      expect(linksTo(footer, 'facebook.com')).toHaveLength(0);
      expect(markup).not.toMatch(/instagram|facebook/i);
    },
  );
});
