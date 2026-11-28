import { describe, expect, test } from 'vitest';

import { type Method, patternOf } from '@platform/core/routes';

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

  test('give the addresses of the site, without the error pages and the preview pages', () => {
    expect(PAGE_PATHS).toEqual(pagePaths(PAGE_FILES));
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

  test('are read only: a visitor sends nothing yet, so every entry names GET alone', () => {
    for (const [pattern, named] of Object.entries(ROUTES)) expect(named, pattern).toEqual(['GET']);
  });

  // A list the test gives: every route of the site is read only yet, and a list of such routes cannot
  // tell a function that reads its entry from one that does not.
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
