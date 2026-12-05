/**
 * The two form pages in the route list of the public site (docs/slices/P1-09.md, "The pieces": `src/routes.ts`
 * and the two page files, acceptance test 8): `/contact` and `/contact/location` with `GET` and `POST`, and
 * the route test of P0-02c, which pairs every route file with an entry, passes over the two page files.
 */
import { describe, expect, test } from 'vitest';

import { patternOf } from '@platform/core/routes';

import { methodsFor, PAGE_FILES, ROUTE_FILES, ROUTES } from '../src/routes.ts';

const PAGES = [
  ['/contact', './pages/contact/index.astro'],
  ['/contact/location', './pages/contact/location.astro'],
] as const;

describe('test 8: the contact pages in the route list', () => {
  test.each(PAGES)('%s is listed with GET and POST', (pattern) => {
    expect(Object.hasOwn(ROUTES, pattern)).toBe(true);
    expect([...(ROUTES[pattern] ?? [])].sort()).toEqual(['GET', 'POST']);
  });

  test.each(PAGES)('%s answers GET, HEAD and POST by the list, and no other method', (pattern) => {
    expect([...methodsFor(ROUTES, pattern)].sort()).toEqual(['GET', 'HEAD', 'POST']);
  });

  test.each(PAGES)(
    'the page file of %s is a route file and a page file that answers it',
    (pattern, file) => {
      expect(ROUTE_FILES).toContain(file);
      expect(PAGE_FILES).toContain(file);
      expect(patternOf(file)).toBe(pattern);
    },
  );

  test('the route test of P0-02c passes over the two page files: an entry for every file, a file for every entry', () => {
    const patterns = ROUTE_FILES.map((file) => patternOf(file)).sort();
    for (const [pattern] of PAGES) {
      expect(patterns.filter((each) => each === pattern)).toHaveLength(1);
    }
    expect(new Set(patterns).size).toBe(patterns.length);
    expect(patterns).toEqual(Object.keys(ROUTES).sort());
  });
});
