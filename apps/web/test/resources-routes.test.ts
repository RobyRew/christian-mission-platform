/**
 * The address of the resources in the route list of the public site (docs/slices/P1-08.md, "apps/web — part
 * 1", acceptance test 24): `/resources` with `GET`, so that a `POST` is answered 405 with `Allow: GET, HEAD`
 * by the middleware, which writes the methods of `methodsFor` into that header. It leads on to the materials of Get
 * ready (docs/slices/P1-22.md, "Every old address of the site"). The answer itself is read from a running server in
 * tests/e2e/specs/resources.spec.ts.
 */
import { describe, expect, test } from 'vitest';

import { patternOf } from '@platform/core/routes';

import { methodsFor, PAGE_FILES, PAGE_PATHS, ROUTE_FILES, ROUTES } from '../src/routes.ts';

const PATH = '/resources';
const FILE = './pages/resources.astro';

describe('test 24: the resources page in the route list', () => {
  test('/resources is listed with GET alone', () => {
    expect(Object.hasOwn(ROUTES, PATH)).toBe(true);
    expect(ROUTES[PATH]).toEqual(['GET']);
  });

  test('/resources answers GET and HEAD by the list, and no other method', () => {
    const allowed = methodsFor(ROUTES, PATH);
    expect(allowed).toEqual(['GET', 'HEAD']);
    expect(allowed).not.toContain('POST');
    // The header the middleware sends with its 405 (src/middleware.ts): the allowed methods, joined.
    expect(allowed.join(', ')).toBe('GET, HEAD');
  });

  test('the page file is a route file and a page file, and it answers /resources', () => {
    expect(ROUTE_FILES).toContain(FILE);
    expect(PAGE_FILES).toContain(FILE);
    expect(patternOf(FILE)).toBe(PATH);
    // It leads on: the navigation and the sitemap are made from these addresses and do not name it.
    expect(PAGE_PATHS).not.toContain(PATH);
  });

  test('one route file answers /resources, and every route file has its entry', () => {
    const patterns = ROUTE_FILES.map((file) => patternOf(file));
    expect(patterns.filter((pattern) => pattern === PATH)).toHaveLength(1);
    expect(new Set(patterns).size).toBe(patterns.length);
    expect([...patterns].sort()).toEqual(Object.keys(ROUTES).sort());
  });
});
