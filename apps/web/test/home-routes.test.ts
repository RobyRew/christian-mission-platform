/**
 * The home page in the route list of the public site (docs/slices/P1-06.md, "Shared files", acceptance test
 * 21): `/` with `GET`, and the route test of P0-02c, which pairs every route file with an entry, passes over
 * the page file.
 */
import { describe, expect, test } from 'vitest';

import { patternOf } from '@platform/core/routes';

import { methodsFor, PAGE_FILES, PAGE_PATHS, ROUTE_FILES, ROUTES } from '../src/routes.ts';

const HOME_FILE = './pages/index.astro';

describe('test 21: the home page in the route list', () => {
  test('/ is listed with GET alone', () => {
    expect(Object.hasOwn(ROUTES, '/')).toBe(true);
    expect(ROUTES['/']).toEqual(['GET']);
  });

  test('/ answers GET and HEAD by the list, and no other method', () => {
    expect(methodsFor(ROUTES, '/')).toEqual(['GET', 'HEAD']);
  });

  test('the page file is a route file and a page file, and it answers /', () => {
    expect(ROUTE_FILES).toContain(HOME_FILE);
    expect(PAGE_FILES).toContain(HOME_FILE);
    expect(patternOf(HOME_FILE)).toBe('/');
    // A page of the site: the navigation and the sitemap are made from these addresses.
    expect(PAGE_PATHS).toContain('/');
  });

  test('the route test of P0-02c passes over the page file: an entry for every file, a file for every entry', () => {
    const patterns = ROUTE_FILES.map((file) => patternOf(file)).sort();
    expect(patterns).toContain('/');
    expect(new Set(patterns).size).toBe(patterns.length);
    expect(patterns).toEqual(Object.keys(ROUTES).sort());
    expect(patterns.filter((pattern) => pattern === '/')).toHaveLength(1);
  });
});
