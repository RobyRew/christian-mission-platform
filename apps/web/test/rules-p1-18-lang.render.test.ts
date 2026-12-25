// The site's Settings (docs/slices/P1-23.md, section 5), which hold the language control of docs/slices/P1-18.md:
// what SiteSettings draws in the bar, at the foot of the menu and in the footer, and how many of them the frame has.
// Every name and address is invented.
import { readFileSync } from 'node:fs';

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { LOCALE_NAMES, LOCALES, translator, type Locale } from '@platform/i18n';
import type { Appearance } from '@platform/ui/appearance';

import SiteFooter from '../src/components/SiteFooter.astro';
import SiteHeader from '../src/components/SiteHeader.astro';
import SiteSettings from '../src/components/SiteSettings.astro';
import type { Navigation } from '../src/navigation.ts';
import { testLocals } from './support/locals.ts';

const PLACES = ['bar', 'menu', 'foot'] as const;
type Place = (typeof PLACES)[number];

async function settingsAt(
  at: Place,
  options: { locale?: Locale; appearance?: Appearance; search?: string } = {},
): Promise<string> {
  const { locale = 'en', appearance, search = '' } = options;
  const container = await AstroContainer.create();
  return container.renderToString(SiteSettings, {
    request: new Request(`https://www.example.org/calendar${search}`),
    props: { at },
    locals: { ...testLocals(locale), appearance },
  });
}

/** Every link of `markup`, with its opening tag, its address and its words. */
function linksOf(markup: string): { tag: string; href: string; words: string; whole: string }[] {
  return [...markup.matchAll(/(<a\b[^>]*>)([\s\S]*?)<\/a>/g)].map(
    ([whole, tag = '', inside = '']) => ({
      whole,
      tag,
      href: (/\shref="([^"]*)"/.exec(tag)?.[1] ?? '')
        .replaceAll('&#38;', '&')
        .replaceAll('&amp;', '&'),
      words: inside
        .replace(/<svg[\s\S]*?<\/svg>/g, '')
        .replace(/<[^>]*>/g, '')
        .trim(),
    }),
  );
}

/** The markup of the sheet's two parts: the language, and light or dark. */
function partsOf(markup: string): [string, string] {
  const parts = markup.match(/<section\b[\s\S]*?<\/section>/g) ?? [];
  expect(parts).toHaveLength(2);
  return [parts[0] ?? '', parts[1] ?? ''];
}

describe('the Settings of the site', () => {
  test.each(PLACES)('at %s are one button and the sheet it opens without a script', async (at) => {
    const markup = await settingsAt(at);
    const id = `site-settings-${at}`;
    const [opener, close, ...more] = markup.match(/<button\b[^>]*>/g) ?? [];
    expect(more).toEqual([]);
    expect(opener).toContain(`popovertarget="${id}"`);
    expect(opener).not.toContain('popovertargetaction');
    expect(close).toContain(`popovertarget="${id}"`);
    expect(close).toContain('popovertargetaction="hide"');
    expect(markup.match(/\spopover="auto"/g)).toHaveLength(1);
    const sheet = /<div\b[^>]*\spopover="auto"[^>]*>/.exec(markup)?.[0];
    expect(sheet).toContain(`id="${id}"`);
    expect(sheet).toContain('role="dialog"');
    expect(sheet).toContain('aria-label="Settings"');
    // The focus goes to the sheet as it opens, so its name is read before its rows.
    expect(sheet).toContain('autofocus');
    expect(sheet).toContain('tabindex="-1"');
    expect(markup).not.toContain('<script');
  });

  test.each(LOCALES)(
    'have a name for a reader where a drawing stands for it, in %s',
    async (locale) => {
      const name = translator(locale)('shell.settings');
      const opener = /<button\b[^>]*>/.exec(await settingsAt('bar', { locale }))?.[0];
      expect(opener).toContain(`aria-label="${name}"`);
      expect(opener).toContain(`title="${name}"`);
    },
  );

  test.each(LOCALES)('name each language in its own name, with a tick on %s', async (current) => {
    const [languages] = partsOf(await settingsAt('bar', { locale: current }));
    const rows = linksOf(languages);
    expect(rows.map(({ words }) => words)).toEqual(LOCALES.map((one) => LOCALE_NAMES[one]));
    for (const [index, locale] of LOCALES.entries()) {
      const row = rows[index];
      expect(row?.tag).toContain(` lang="${locale}"`);
      expect(row?.tag).toContain(` hreflang="${locale}"`);
      expect(row?.href).toBe(`?lang=${locale}`);
      // The one that counts is told by a word for a reader and by a drawing, not by a colour alone.
      expect(row?.tag.includes('aria-current="true"')).toBe(locale === current);
      expect(row?.whole.includes('<svg')).toBe(locale === current);
    }
  });

  test.each([
    ['light', 'light'],
    ['dark', 'dark'],
    ['device', undefined],
  ] as const)('give light, dark and the device, with a tick on %s', async (stands, appearance) => {
    const options = appearance === undefined ? {} : { appearance };
    const [, looks] = partsOf(await settingsAt('bar', options));
    const rows = linksOf(looks);
    expect(rows.map(({ words }) => words)).toEqual(['Light', 'Dark', 'Same as the device']);
    expect(rows.map(({ href }) => href)).toEqual([
      '?appearance=light',
      '?appearance=dark',
      '?appearance=device',
    ]);
    const marked = rows.filter(({ tag }) => tag.includes('aria-current="true"'));
    expect(marked.map(({ href }) => href)).toEqual([`?appearance=${stands}`]);
    expect(rows.filter(({ whole }) => whole.includes('<svg'))).toEqual(marked);
  });

  test('write nothing of the address into the page: a row is the choice alone', async () => {
    const markup = await settingsAt('foot', {
      search: '?q=%22%3E%3Cscript%3Ezz&lang=ro&appearance=dark',
    });
    expect(markup).not.toContain('zz');
    expect(linksOf(markup).map(({ href }) => href)).toEqual([
      ...LOCALES.map((one) => `?lang=${one}`),
      '?appearance=light',
      '?appearance=dark',
      '?appearance=device',
    ]);
  });

  // The sheet asks for the focus as it opens. Where a browser knows no popover the footer's is always in sight, and
  // took the focus as every page loaded, which began at its foot. What is hidden takes none.
  test('stand open in the footer of a browser without popovers, and leave the page at its top', async () => {
    const css = readFileSync(
      new URL('../src/components/site-settings.css', import.meta.url),
      'utf8',
    );
    const [, without = ''] = css.split('@supports not selector(:popover-open) {');
    const ruleOf = (selector: string): string =>
      new RegExp(`\\n  ${selector.replaceAll('.', '\\.')} \\{([^}]*)\\}`).exec(without)?.[1] ?? '';
    const sheet = '.site-settings--foot .site-settings-sheet';
    expect(ruleOf(sheet)).toMatch(/display: block;/);
    expect(ruleOf(sheet)).toMatch(/visibility: hidden;/);
    expect(ruleOf(`${sheet} > section`)).toMatch(/visibility: visible;/);
    // Everything there is to choose stands in the two parts, which are the sheet's own children.
    const markup = await settingsAt('foot');
    expect(linksOf(partsOf(markup).join(''))).toEqual(linksOf(markup));
    expect(markup).toMatch(/<div\b[^>]*\sautofocus[^>]*>\s*<section\b/);
  });

  test('say at the foot of the menu which language and which look stand', async () => {
    const row = async (options: { locale: Locale; appearance?: Appearance }): Promise<string> =>
      (/<button\b[\s\S]*?<\/button>/.exec(await settingsAt('menu', options))?.[0] ?? '')
        .replace(/<svg[\s\S]*?<\/svg>/g, '')
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    expect(await row({ locale: 'en' })).toBe('Settings English, same as the device');
    expect(await row({ locale: 'ro', appearance: 'dark' })).toBe('Setări Română, întunecat');
    expect(await row({ locale: 'es', appearance: 'light' })).toBe('Ajustes Español, claro');
  });
});

describe('the frame', () => {
  const page = {
    path: '/about',
    name: 'nav.about',
    group: 'site',
  } as unknown as Navigation['site'][number];
  const withPage: Navigation = { bar: [page], site: [page], legal: [] };
  const empty: Navigation = { bar: [], site: [], legal: [] };
  const frame = { organisation: 'Lantern Hollow Fellowship', signIn: 'https://app.example.org/' };

  // The menu always holds something, the Settings at least, so its button does not depend on the pages.
  test.each([
    ['with a page', withPage],
    ['without a page', empty],
  ])(
    'has one Settings in the bar, one in the menu and one in the footer, %s',
    async (_name, navigation) => {
      const container = await AstroContainer.create();
      const props = { ...frame, navigation, donates: false };
      const header = await container.renderToString(SiteHeader, {
        props,
        locals: testLocals('en'),
      });
      const footer = await container.renderToString(SiteFooter, {
        props,
        locals: testLocals('en'),
      });
      const places = (markup: string): string[] =>
        [...markup.matchAll(/data-site-settings="(\w+)"/g)].map(([, at = '']) => at);
      expect(places(header)).toEqual(['bar', 'menu']);
      expect(places(footer)).toEqual(['foot']);
      // The menu is a modal dialog: what stands outside it cannot be pressed while it is open.
      expect(header.indexOf('data-site-settings="menu"')).toBeGreaterThan(
        header.indexOf('<dialog'),
      );
      // No language stands in the frame outside of a sheet.
      for (const markup of [header, footer]) {
        const without = markup.replace(/<section\b[\s\S]*?<\/section>/g, '');
        expect(without).not.toContain('hreflang=');
      }
    },
  );
});
