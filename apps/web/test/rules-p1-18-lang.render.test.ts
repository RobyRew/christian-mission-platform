// P1-18, the language control of the public site: what LanguageSwitch draws in the bar, the menu sheet and
// the footer, and what the site's header holds in its sheet. Every name and address is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { LOCALE_NAMES, LOCALES, type Locale } from '@platform/i18n';

import LanguageSwitch from '../src/components/LanguageSwitch.astro';
import SiteHeader from '../src/components/SiteHeader.astro';
import type { Navigation } from '../src/navigation.ts';
import { testLocals } from './support/locals.ts';

type Place = 'bar' | 'sheet' | 'footer';

async function switchAt(at: Place, locale: Locale): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(LanguageSwitch, {
    props: { at },
    locals: testLocals(locale),
  });
}

async function headerOf(navigation: Navigation, donateButtonId?: string): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(SiteHeader, {
    props: {
      navigation,
      organisation: 'Lantern Hollow Fellowship',
      signIn: 'https://app.example.org/',
      ...(donateButtonId ? { donateButtonId } : {}),
    },
    locals: testLocals('en'),
  });
}

/** The opening tags of every `<a>` in `markup` that carries an hreflang. */
function languageLinks(markup: string): string[] {
  return markup.match(/<a\b[^>]*\shreflang=[^>]*>/g) ?? [];
}

function listOf(markup: string): string {
  const match = /<ul\b[\s\S]*?<\/ul>/.exec(markup);
  return match ? match[0] : '';
}

function summaryOf(markup: string): string {
  const match = /<summary\b[\s\S]*?<\/summary>/.exec(markup);
  return match ? match[0] : '';
}

describe('the language control', () => {
  test.each(['bar', 'sheet', 'footer'] as const)(
    'at %s draws one details with one list holding every language link, and no link outside it',
    async (at) => {
      const markup = await switchAt(at, 'en');
      expect(markup.match(/<details\b/g)).toHaveLength(1);
      expect(markup.match(/<ul\b/g)).toHaveLength(1);
      expect(languageLinks(listOf(markup))).toHaveLength(LOCALES.length);
      // The same links, all of them inside the list.
      expect(languageLinks(markup)).toHaveLength(LOCALES.length);
      expect(languageLinks(summaryOf(markup))).toHaveLength(0);
    },
  );

  test.each(LOCALES)(
    'each row has hreflang and lang equal to its locale and a ?lang= address; only the current one (%s) is marked',
    async (current) => {
      const markup = await switchAt('bar', current);
      const rows = languageLinks(listOf(markup));
      expect(rows).toHaveLength(LOCALES.length);
      for (const locale of LOCALES) {
        const row = rows.find((tag) => tag.includes(`hreflang="${locale}"`));
        expect(row).toBeDefined();
        expect(row).toContain(`lang="${locale}"`);
        expect(row).toContain(`href="?lang=${locale}"`);
        if (locale === current) expect(row).toContain('aria-current="true"');
        else expect(row).not.toContain('aria-current');
      }
      expect(markup.match(/aria-current/g)).toHaveLength(1);
      // The check mark is drawn once, inside the current row.
      const currentRow = new RegExp(`<a\\b[^>]*hreflang="${current}"[^>]*>[\\s\\S]*?</a>`).exec(
        markup,
      );
      expect(currentRow?.[0]).toContain('<svg');
      expect(listOf(markup).match(/<svg/g)).toHaveLength(1);
    },
  );

  test('the bar trigger names only the current language to a reader, and holds every name for its width', async () => {
    const markup = await switchAt('bar', 'ro');
    const summary = summaryOf(markup);
    // Every name is laid in one grid cell; those not current are invisible and hidden from a reader.
    for (const locale of LOCALES) {
      const cell = new RegExp(`<span\\b[^>]*lang="${locale}"[^>]*>`).exec(summary);
      expect(cell?.[0]).toBeDefined();
      expect(summary).toContain(LOCALE_NAMES[locale]);
      if (locale === 'ro') {
        expect(cell?.[0]).not.toContain('invisible');
        expect(cell?.[0]).not.toContain('aria-hidden');
      } else {
        expect(cell?.[0]).toContain('invisible');
        expect(cell?.[0]).toContain('aria-hidden="true"');
        expect(cell?.[0]).toContain('col-start-1 row-start-1');
      }
    }
  });

  test('the sheet trigger names the current language only, to the eye and to a reader', async () => {
    const summary = summaryOf(await switchAt('sheet', 'es'));
    // The other names are laid under it for its width, as in the bar.
    const read = summary.replace(/<span\b[^>]*aria-hidden="true"[^>]*>[^<]*<\/span>/g, (span) => {
      expect(span).toContain('invisible');
      return '';
    });
    expect(read).toContain(LOCALE_NAMES.es);
    expect(read).not.toContain(LOCALE_NAMES.en);
    expect(read).not.toContain(LOCALE_NAMES.ro);
  });

  test('the list scrolls past eight rows: max height of eight targets and the padding, overflow-y auto', async () => {
    const list = /<ul\b[^>]*>/.exec(await switchAt('bar', 'en'))?.[0] ?? '';
    expect(list).toContain('max-h-[calc(var(--spacing-target)_*_8_+_var(--spacing)_*_2)]');
    expect(list).toContain('overflow-y-auto');
  });

  test('without a script the details is a plain details with no open attribute and plain links', async () => {
    const markup = await switchAt('footer', 'en');
    expect(/<details\b[^>]*>/.exec(markup)?.[0]).not.toMatch(/\sopen\b/);
    for (const row of languageLinks(markup)) expect(row).toMatch(/href="\?lang=(en|ro|es)"/);
  });

  test('the footer list opens above its trigger inside the screen; the bar list sits under it at its width', async () => {
    const footer = /<ul\b[^>]*>/.exec(await switchAt('footer', 'en'))?.[0] ?? '';
    expect(footer).toContain('bottom-full');
    expect(footer).toContain('start-0');
    expect(footer).toContain('min-w-full');
    expect(footer).not.toContain('top-full');
    const bar = /<ul\b[^>]*>/.exec(await switchAt('bar', 'en'))?.[0] ?? '';
    expect(bar).toContain('top-full');
    expect(bar).toContain('-inset-x-px');
    expect(bar).not.toContain('bottom-full');
  });
});

describe('the site header', () => {
  const page = {
    path: '/about',
    name: 'nav.about',
    group: 'site',
  } as unknown as Navigation['site'][number];
  const withPage: Navigation = { bar: [page], site: [page], legal: [] };
  const empty: Navigation = { bar: [], site: [], legal: [] };

  // The sheet always holds something, the sign-in at least, so its control does not depend on the pages.
  test.each([
    ['with a page', withPage],
    ['without a page', empty],
  ])('the bar and the sheet each hold one language control, %s', async (_name, navigation) => {
    const markup = await headerOf(navigation);
    expect(markup.match(/data-language-menu/g)).toHaveLength(2);
  });
});
