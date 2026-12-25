import { describe, expect, test } from 'vitest';

import { type Method, patternOf } from '@platform/core/routes';

import { MOVED_PATHS } from '../src/moved.ts';
import { pagePaths } from '../src/navigation.ts';
import { methodsFor, PAGE_FILES, PAGE_PATHS, ROUTE_FILES, ROUTES } from '../src/routes.ts';

describe('the page files of the public site', () => {
  test('are found where the pages are kept', () => {
    expect(PAGE_FILES).toEqual(
      expect.arrayContaining([
        './pages/404.astro',
        './pages/500.astro',
        './pages/preview/shell.astro',
      ]),
    );
    expect(PAGE_FILES.every((file) => /^\.\/pages\/.+\.astro$/.test(file))).toBe(true);
  });

  test('give the addresses of the site, without the error pages, the preview pages and the ones that lead on', () => {
    expect(PAGE_PATHS).toEqual(pagePaths(PAGE_FILES).filter((path) => !MOVED_PATHS.includes(path)));
    // Those that lead on have their file and are no page of the site (src/moved.ts).
    for (const path of MOVED_PATHS) expect(pagePaths(PAGE_FILES)).toContain(path);
    expect(PAGE_PATHS).not.toContain('/404');
    expect(PAGE_PATHS.some((path) => path.startsWith('/preview'))).toBe(false);
  });
});

describe('the routes of the public site', () => {
  test('have an entry for every route file and a file for every entry', () => {
    expect(ROUTE_FILES.length).toBeGreaterThan(0);
    expect(ROUTE_FILES).toContain('./pages/404.astro');
    const patterns = ROUTE_FILES.map((file) => patternOf(file)).sort();
    expect(new Set(patterns).size).toBe(patterns.length);
    expect(patterns).toEqual(Object.keys(ROUTES).sort());
  });

  test('are the files under the pages, each an astro page or a ts endpoint', () => {
    expect(ROUTE_FILES).toContain('./pages/healthz.ts');
    expect(ROUTE_FILES.filter((file) => !/^\.\/pages\/.+\.(astro|ts)$/.test(file))).toEqual([]);
  });

  // The two forms of P1-09 take a post (acceptance test 8 of docs/slices/P1-09.md), and so does the donate
  // action (docs/slices/P1-10.md, part 2, 1); every other entry is read only.
  const POSTED = new Set(['/contact', '/contact/location', '/donate', '/newsletter']);

  test('are read only except the forms and the donate action: these name GET and POST, every other entry GET alone', () => {
    for (const pattern of POSTED) expect(Object.keys(ROUTES), pattern).toContain(pattern);
    for (const [pattern, named] of Object.entries(ROUTES)) {
      expect(named, pattern).toEqual(POSTED.has(pattern) ? ['GET', 'POST'] : ['GET']);
    }
  });

  // A list the test gives: the site's own routes are nearly all read only, and a list of such routes
  // cannot tell a function that reads its entry from one that does not.
  const LIST: Readonly<Record<string, readonly Method[]>> = {
    '/contact': ['POST', 'GET'],
    '/hooks/in': ['POST'],
    '/page': ['GET'],
  };

  test('give a route the methods of its entry, with HEAD beside GET and nowhere else', () => {
    expect(methodsFor(LIST, '/contact')).toEqual(['GET', 'HEAD', 'POST']);
    expect(methodsFor(LIST, '/hooks/in')).toEqual(['POST']);
    expect(methodsFor(LIST, '/page')).toEqual(['GET', 'HEAD']);
  });

  test('give GET and HEAD only to a route without an entry', () => {
    expect(methodsFor(LIST, '/_image')).toEqual(['GET', 'HEAD']);
    expect(methodsFor({}, '/contact')).toEqual(['GET', 'HEAD']);
    expect(Object.keys(ROUTES)).not.toContain('/_image');
    expect(methodsFor(ROUTES, '/_image')).toEqual(['GET', 'HEAD']);
  });

  test('take a name every object carries for a route without an entry', () => {
    for (const name of ['constructor', 'toString', '__proto__']) {
      expect(methodsFor(LIST, name), name).toEqual(['GET', 'HEAD']);
    }
  });

  test('give every route of the site what its entry names', () => {
    for (const [pattern, named] of Object.entries(ROUTES)) {
      for (const method of named) expect(methodsFor(ROUTES, pattern), pattern).toContain(method);
    }
  });
});
