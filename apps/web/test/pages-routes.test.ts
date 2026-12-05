/**
 * The six content pages in the route list and the navigation of the public site (docs/slices/P1-07.md,
 * decision 2, "src/routes.ts"; acceptance test 12): each path with `GET`, a page file for each, and the
 * navigation made from the six.
 */
import { describe, expect, test } from 'vitest';

import { patternOf } from '@platform/core/routes';

import { navigation } from '../src/navigation.ts';
import { methodsFor, PAGE_FILES, PAGE_PATHS, ROUTE_FILES, ROUTES } from '../src/routes.ts';

const SIX = ['/about', '/get-involved', '/mission', '/privacy', '/rules', '/terms'] as const;

const names = (pages: readonly { name: string }[]): string[] => pages.map(({ name }) => name);

describe('test 12: the six content pages in the route list', () => {
  test.each(SIX)('%s is listed with GET alone', (path) => {
    expect(Object.hasOwn(ROUTES, path)).toBe(true);
    expect(ROUTES[path]).toEqual(['GET']);
    expect(methodsFor(ROUTES, path)).toEqual(['GET', 'HEAD']);
  });

  test.each(SIX)('%s has its page file, which answers it', (path) => {
    const file = `./pages${path}.astro`;
    expect(ROUTE_FILES).toContain(file);
    expect(PAGE_FILES).toContain(file);
    expect(patternOf(file)).toBe(path);
    expect(PAGE_PATHS).toContain(path);
  });

  // The pairing of every route file with an entry is routes.test.ts's; here each of the six is answered by
  // exactly one route file, so no second file (an `index.astro` in a folder) shadows it.
  test.each(SIX)('%s is answered by one route file only', (path) => {
    const patterns = ROUTE_FILES.map((file) => patternOf(file));
    expect(patterns.filter((pattern) => pattern === path)).toHaveLength(1);
  });
});

describe('test 12: the navigation with the six files', () => {
  const six = new Set(PAGE_PATHS.filter((path) => (SIX as readonly string[]).includes(path)));

  test('the six files give the six paths', () => {
    expect([...six].sort()).toEqual([...SIX]);
  });

  test('the bar holds Mission, About, Get involved, Rules & preparation', () => {
    expect(names(navigation(six).bar)).toEqual([
      'nav.mission',
      'nav.about',
      'nav.getInvolved',
      'nav.rules',
    ]);
  });

  test('the site group holds those four and the legal group Privacy and Terms', () => {
    const found = navigation(six);
    expect(names(found.site)).toEqual(['nav.mission', 'nav.about', 'nav.getInvolved', 'nav.rules']);
    expect(names(found.legal)).toEqual(['nav.privacy', 'nav.terms']);
    expect(found.legal.map(({ path }) => path)).toEqual(['/privacy', '/terms']);
  });

  test('the home page beside the six changes no group', () => {
    const found = navigation(new Set([...six, '/']));
    expect(names(found.bar)).toEqual(['nav.mission', 'nav.about', 'nav.getInvolved', 'nav.rules']);
    expect(names(found.legal)).toEqual(['nav.privacy', 'nav.terms']);
  });
});
