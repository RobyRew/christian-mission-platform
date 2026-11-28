import { expect, test } from '../support/fixtures.ts';
import { APP_ORIGIN, WEB_ORIGIN } from '../support/servers.ts';

// docs/slices/P0-02c.md, acceptance test 26: the guard as `app` serves it. Every request to `app` passes
// the guard of the route it reached; a route that is not in the manifest, and a method a route does not
// name, are refused before any code of a route runs.

test('app answers its health route to a read, with and without its body', async ({ request }) => {
  const read = await request.get(`${APP_ORIGIN}/healthz`);
  expect(read.status()).toBe(200);
  expect(await read.json()).toEqual({ status: 'ok', service: 'app' });

  const head = await request.head(`${APP_ORIGIN}/healthz`);
  expect(head.status()).toBe(200);
});

test('app refuses an address that is no route of its manifest', async ({ request }) => {
  for (const path of ['/no-such-route', '/auth/sign-in', '/_image']) {
    const response = await request.get(`${APP_ORIGIN}${path}`, { maxRedirects: 0 });
    expect(response.status(), path).toBe(404);
    // The guard's own answer, not a page of the framework's.
    expect(response.headers()['cache-control'], path).toBe('no-store');
    expect(await response.json(), path).toEqual({ error: 'not-found' });
  }
});

test('app refuses a method its health route does not name, and says which it answers', async ({
  request,
}) => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const response = await request.fetch(`${APP_ORIGIN}/healthz`, { method });
    expect(response.status(), method).toBe(405);
    expect(response.headers()['allow'], method).toBe('GET, HEAD');
    expect(response.headers()['cache-control'], method).toBe('no-store');
    expect(await response.json(), method).toEqual({ error: 'method-not-allowed' });
  }
});

// The public site reads its methods from its own list of routes (decision 16 of the same slice).
test('web refuses a write of a route that is only read, and says which methods it answers', async ({
  request,
}) => {
  const response = await request.fetch(`${WEB_ORIGIN}/healthz`, { method: 'POST' });
  expect(response.status()).toBe(405);
  expect(response.headers()['allow']).toBe('GET, HEAD');
});
