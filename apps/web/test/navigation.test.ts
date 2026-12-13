import { describe, expect, test } from 'vitest';

import {
  BAR_LINKS,
  LAUNCH_PAGES,
  navigation,
  pagePaths,
  pathOfPageFile,
} from '../src/navigation.ts';

const names = (pages: readonly { name: string }[]): string[] => pages.map(({ name }) => name);

describe('the launch pages', () => {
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
});

describe('navigation', () => {
  test('is empty for a site without pages', () => {
    expect(navigation(new Set())).toEqual({ bar: [], site: [], legal: [] });
    expect(navigation(new Set(['/', '/unlisted']))).toEqual({ bar: [], site: [], legal: [] });
  });

  test('keeps the entries whose page exists, in the order of the list', () => {
    const found = navigation(new Set(['/contact', '/about', '/terms', '/']));
    expect(names(found.site)).toEqual(['nav.about', 'nav.contact']);
    expect(names(found.bar)).toEqual(['nav.about', 'nav.contact']);
    expect(names(found.legal)).toEqual(['nav.terms']);
  });

  test('gives the bar the first four pages of the site and the menu all of them', () => {
    const found = navigation(new Set(LAUNCH_PAGES.map(({ path }) => path)));
    expect(BAR_LINKS).toBe(4);
    expect(names(found.bar)).toEqual([
      'nav.mission',
      'nav.about',
      'nav.resources',
      'nav.getInvolved',
    ]);
    expect(names(found.site)).toEqual([
      'nav.mission',
      'nav.about',
      'nav.resources',
      'nav.getInvolved',
      'nav.rules',
      'nav.calendar',
      'nav.testimonials',
      'nav.gallery',
      'nav.contact',
    ]);
    expect(names(found.legal)).toEqual(['nav.privacy', 'nav.terms']);
  });

  // docs/slices/P1-S2.md, acceptance test 9.
  test('gives the same bar with the calendar as without it', () => {
    const paths = LAUNCH_PAGES.map(({ path }) => path);
    expect(paths).toContain('/calendar');
    const without = navigation(new Set(paths.filter((path) => path !== '/calendar')));
    expect(navigation(new Set(paths)).bar).toEqual(without.bar);
  });

  test('never puts a legal page in the bar', () => {
    const found = navigation(new Set(['/privacy', '/terms']));
    expect(found.bar).toEqual([]);
    expect(found.site).toEqual([]);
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
