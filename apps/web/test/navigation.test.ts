import { describe, expect, test } from 'vitest';

import { LOCALES, translator } from '@platform/i18n';

import { LAUNCH_PAGES, navigation, pagePaths, pathOfPageFile } from '../src/navigation.ts';

const names = (pages: readonly { name: string }[]): string[] => pages.map(({ name }) => name);

describe('the pages of the navigation', () => {
  test('each have their own address and their own name', () => {
    expect(new Set(LAUNCH_PAGES.map(({ path }) => path)).size).toBe(LAUNCH_PAGES.length);
    expect(new Set(LAUNCH_PAGES.map(({ name }) => name)).size).toBe(LAUNCH_PAGES.length);
    expect(LAUNCH_PAGES.every(({ path }) => /^\/[a-z-]+$/.test(path))).toBe(true);
  });

  test('use the addresses of the legal pages the identity provider links to', () => {
    expect(LAUNCH_PAGES.filter(({ group }) => group === 'legal').map(({ path }) => path)).toEqual([
      '/privacy',
      '/terms',
    ]);
  });

  // docs/slices/P1-22.md, section 2, "The site"; docs/slices/P1-23.md, picture 40.
  test('are Get ready, About us and Donate, each with a line of what it holds', () => {
    const { site } = navigation(new Set(LAUNCH_PAGES.map(({ path }) => path)));
    expect(site.map(({ path }) => path)).toEqual(['/rules', '/about', '/get-involved']);
    const t = translator('en');
    expect(site.map(({ name }) => t(name))).toEqual(['Get ready', 'About us', 'Donate']);
    for (const locale of LOCALES) {
      const lines = site.map(({ line }) => (line === undefined ? '' : translator(locale)(line)));
      expect(new Set(lines).size).toBe(3);
      expect(lines).not.toContain('');
    }
  });
});

describe('navigation', () => {
  test('is empty for a site without pages', () => {
    expect(navigation(new Set())).toEqual({ site: [], legal: [] });
    expect(navigation(new Set(['/', '/unlisted', '/gallery', '/newsletter']))).toEqual({
      site: [],
      legal: [],
    });
  });

  test('keeps the entries whose page exists, in the order of the list', () => {
    const found = navigation(new Set(['/get-involved', '/rules', '/terms', '/']));
    expect(names(found.site)).toEqual(['nav.rules', 'shell.donate']);
    expect(names(found.legal)).toEqual(['nav.terms']);
  });

  test('keeps the legal pages apart, for the footer', () => {
    const found = navigation(new Set(['/privacy', '/terms']));
    expect(found.site).toEqual([]);
    expect(names(found.legal)).toEqual(['nav.privacy', 'nav.terms']);
  });
});

describe('pathOfPageFile', () => {
  test.each([
    ['./pages/index.astro', '/'],
    ['./pages/about.astro', '/about'],
    ['./pages/mission/index.astro', '/mission'],
    ['./pages/get-involved.astro', '/get-involved'],
    ['./pages/resources/songs.astro', '/resources/songs'],
  ])('reads %s as %s', (file, path) => {
    expect(pathOfPageFile(file)).toBe(path);
  });

  test.each([
    './pages/404.astro',
    './pages/500.astro',
    './pages/preview/shell.astro',
    './pages/preview/index.astro',
    './pages/resources/[slug].astro',
    './pages/[...rest].astro',
    './pages/_draft.astro',
    './pages/mission/_parts/hero.astro',
    './pages/healthz.ts',
    './components/Header.astro',
  ])('gives nothing for %s', (file) => {
    expect(pathOfPageFile(file)).toBeUndefined();
  });

  test('is applied to a list of files, sorted', () => {
    expect(
      pagePaths([
        './pages/terms.astro',
        './pages/404.astro',
        './pages/index.astro',
        './pages/about.astro',
      ]),
    ).toEqual(['/', '/about', '/terms']);
  });
});
