/**
 * What the site's frame draws for a visitor, for somebody signed in to the app and for somebody who may edit
 * (docs/slices/P1-23.md, section 2). The pages are the previews of the frame, so nothing is read from a database.
 * Every name and address is invented.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { LOCALES, translator, type Locale } from '@platform/i18n';

import NotFound from '../src/pages/preview/not-found.astro';
import Shell from '../src/pages/preview/shell.astro';
import type { SignedIn } from '../src/signed-in.ts';
import { testLocals, testSettings } from './support/locals.ts';

const APP = 'https://app.example.org';

async function draw(
  signedIn: SignedIn | undefined,
  options: { path?: string; locale?: Locale; page?: typeof Shell } = {},
): Promise<string> {
  const { path = '/about', locale = 'en', page = Shell } = options;
  const container = await AstroContainer.create();
  return container.renderToString(page, {
    request: new Request(`https://www.example.org${path}`),
    partial: false,
    locals: {
      ...testLocals(locale, { path, settings: testSettings({ WEB_PREVIEW: 'on' }) }),
      signedIn,
    },
  });
}

/** The links of `markup` that carry `mark`: where each leads, and its words. */
function links(markup: string, mark: string): { href: string; words: string }[] {
  return [...markup.matchAll(new RegExp(`<a\\b[^>]*\\s${mark}\\b[^>]*>[\\s\\S]*?</a>`, 'g'))].map(
    ([link]) => ({
      href: /\shref="([^"]*)"/.exec(link)?.[1] ?? '',
      words: link
        .replace(/<svg[\s\S]*?<\/svg>/g, '')
        .replace(/<[^>]*>/g, '')
        .trim(),
    }),
  );
}

const door = (markup: string): { href: string; words: string }[] => links(markup, 'data-sign-in');
const edits = (markup: string): { href: string; words: string }[] =>
  links(markup, 'data-edit-page');

describe('the way into the app', () => {
  // The bar, the top line of the open menu, and the footer.
  test.each(LOCALES)(
    'is the sign-in for a visitor, three times and to one address, in %s',
    async (locale) => {
      const words = translator(locale)('shell.signIn');
      const one = { href: `${APP}/`, words };
      expect(door(await draw(undefined, { locale }))).toEqual([one, one, one]);
    },
  );

  test.each(LOCALES)(
    'is the app itself for whoever is signed in, in the same three places, in %s',
    async (locale) => {
      const words = translator(locale)('shell.openApp');
      const one = { href: `${APP}/`, words };
      for (const word of ['yes', 'edit'] as const) {
        const markup = await draw(word, { locale });
        expect(door(markup)).toEqual([one, one, one]);
        expect(markup).not.toContain(translator(locale)('shell.signIn'));
      }
    },
  );
});

describe('the way to the page’s editor', () => {
  test('is for whoever may edit alone, in the bar and in the menu', async () => {
    expect(edits(await draw(undefined))).toEqual([]);
    expect(edits(await draw('yes'))).toEqual([]);
    const one = { href: `${APP}/admin/pages/about`, words: 'Edit this page' };
    expect(edits(await draw('edit'))).toEqual([one, one]);
  });

  test('leads to the editor of the page one reads, and is not there on a page without one', async () => {
    const home = edits(await draw('edit', { path: '/' }));
    expect(home.map(({ href }) => href)).toEqual([
      `${APP}/admin/pages/home`,
      `${APP}/admin/pages/home`,
    ]);
    expect(edits(await draw('edit', { path: '/gallery' }))).toEqual([]);
  });

  test('is not on a page that says an address is wrong, whatever the address', async () => {
    expect(edits(await draw('edit', { page: NotFound }))).toEqual([]);
  });
});

test('nothing else of a page differs for whoever is signed in', async () => {
  const rest = (markup: string): string =>
    markup
      .replace(/<a\b[^>]*\sdata-edit-page\b[^>]*>[\s\S]*?<\/a>/g, '')
      .replace(/<a\b[^>]*\sdata-sign-in\b[^>]*>[\s\S]*?<\/a>/g, '')
      .replace(/\s+/g, ' ');
  const visitor = rest(await draw(undefined));
  expect(visitor).toContain('data-site-bar');
  expect(rest(await draw('yes'))).toBe(visitor);
  expect(rest(await draw('edit'))).toBe(visitor);
});
