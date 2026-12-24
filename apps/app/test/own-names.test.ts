import { describe, expect, test } from 'vitest';

import { guard, type Loaders } from '../src/guard.ts';
import { PUBLIC, routeOf, type RouteEntry } from '../src/routes.ts';

// docs/slices/P0-02c.md, "The pieces": a name every object carries is no entry of the manifest and no
// method of a route. A pattern and a method are looked up in plain objects, where `constructor`,
// `toString` and `__proto__` would otherwise be found on every one of them.

const CARRIED = ['constructor', 'toString', 'hasOwnProperty', 'valueOf', '__proto__'];

function unreached(): Promise<never> {
  return Promise.reject(new Error('A loader was called.'));
}

const NO_LOADERS: Loaders = {
  session: unreached,
  person: unreached,
  pass: unreached,
  actor: unreached,
  secondFactor: unreached,
};

describe('a name every object carries', () => {
  test('is no route of the manifest', () => {
    for (const name of CARRIED) expect(routeOf(name), name).toBeUndefined();
    expect(routeOf('/healthz')).toBeDefined();
  });

  test('is no method of a route: the answer is 405 and nothing is read', async () => {
    const entry: RouteEntry = { methods: { GET: PUBLIC } };
    for (const method of CARRIED) {
      const outcome = await guard({
        entry,
        method,
        params: {},
        url: new URL('https://app.example.org/healthz'),
        origin: 'pass',
        loaders: NO_LOADERS,
      });
      expect(outcome, method).toEqual({
        pass: false,
        status: 405,
        error: 'method-not-allowed',
        allow: 'GET, HEAD',
      });
    }
  });

  test('a method is compared as it is written: one in lower case is not the method', async () => {
    const outcome = await guard({
      entry: { methods: { GET: PUBLIC } },
      method: 'get',
      params: {},
      url: new URL('https://app.example.org/healthz'),
      origin: 'pass',
      loaders: NO_LOADERS,
    });
    expect(outcome).toMatchObject({ pass: false, status: 405 });
  });
});
