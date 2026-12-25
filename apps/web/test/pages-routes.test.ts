/**
 * The content pages in the route list and the navigation of the public site (docs/slices/P1-07.md,
 * decision 2, "src/routes.ts"; acceptance test 12): each path with `GET`, a page file for each, and the
 * navigation made from them. `/mission`, the sixth of them, leads on to the home page (docs/slices/P1-22.md, "Every
 * old address of the site"): its file and its entry stay, and it is no page of the site any more.
 */
import { describe, expect, test } from 'vitest';

import { patternOf } from '@platform/core/routes';

import { navigation } from '../src/navigation.ts';
import { methodsFor, PAGE_FILES, PAGE_PATHS, ROUTE_FILES, ROUTES } from '../src/routes.ts';

const FIVE = ['/about', '/get-involved', '/privacy', '/rules', '/terms'] as const;

const names = (pages: readonly { name: string }[]): string[] => pages.map(({ name }) => name);

describe('test 12: the content pages in the route list', () => {
  test.each(FIVE)('%s is listed with GET alone', (path) => {
    expect(Object.hasOwn(ROUTES, path)).toBe(true);
    expect(ROUTES[path]).toEqual(['GET']);
    expect(methodsFor(ROUTES, path)).toEqual(['GET', 'HEAD']);
  });

  test.each(FIVE)('%s has its page file, which answers it', (path) => {
    const file = `./pages${path}.astro`;
    expect(ROUTE_FILES).toContain(file);
    expect(PAGE_FILES).toContain(file);
    expect(patternOf(file)).toBe(path);
    expect(PAGE_PATHS).toContain(path);
  });

  // The pairing of every route file with an entry is routes.test.ts's; here each of them is answered by
  // exactly one route file, so no second file (an `index.astro` in a folder) shadows it.
  test.each(FIVE)('%s is answered by one route file only', (path) => {
    const patterns = ROUTE_FILES.map((file) => patternOf(file));
    expect(patterns.filter((pattern) => pattern === path)).toHaveLength(1);
  });
});

describe('test 12: the page that leads on', () => {
  test('/mission keeps its entry and its file, and is no page of the site', () => {
    expect(ROUTES['/mission']).toEqual(['GET']);
    expect(ROUTE_FILES).toContain('./pages/mission.astro');
    expect(PAGE_PATHS).not.toContain('/mission');
  });
});

describe('test 12: the navigation with their files', () => {
  const five = new Set(PAGE_PATHS.filter((path) => (FIVE as readonly string[]).includes(path)));

  test('the files give the paths', () => {
    expect([...five].sort()).toEqual([...FIVE]);
  });

  test('the site group holds Get ready, About us and Donate, the legal group Privacy and Terms', () => {
    const found = navigation(five);
    expect(names(found.site)).toEqual(['nav.rules', 'pages.about.title', 'shell.donate']);
    expect(names(found.legal)).toEqual(['nav.privacy', 'nav.terms']);
    expect(found.legal.map(({ path }) => path)).toEqual(['/privacy', '/terms']);
  });

  test('the home page beside them changes no group', () => {
    expect(navigation(new Set([...five, '/']))).toEqual(navigation(five));
  });
});
