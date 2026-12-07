import { IDENTITY_PATHS } from '@platform/core/identity';

import { expect, test } from '../support/fixtures.ts';
import { APP_ORIGIN, IDP_ORIGIN, WEB_ORIGIN } from '../support/servers.ts';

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
  for (const path of ['/no-such-route', '/_image']) {
    const response = await request.get(`${APP_ORIGIN}${path}`, { maxRedirects: 0 });
    expect(response.status(), path).toBe(404);
    // The guard's own answer, not a page of the framework's.
    expect(response.headers()['cache-control'], path).toBe('no-store');
    expect(await response.json(), path).toEqual({ error: 'not-found' });
  }
});

// Part 2 of the same slice, decision 22: the sign-in is a route of the manifest, the session helper's
// `signIn`, which sends the browser to the identity provider.
test('app answers its sign-in with a redirect to the identity provider', async ({ request }) => {
  const response = await request.get(`${APP_ORIGIN}${IDENTITY_PATHS.signIn}`, { maxRedirects: 0 });
  expect(response.status()).toBe(302);
  expect(new URL(response.headers()['location'] ?? '', APP_ORIGIN).origin).toBe(IDP_ORIGIN);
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

// docs/slices/P0-10.md, part A: what every answer of both services carries.
for (const [name, origin] of [
  ['web', WEB_ORIGIN],
  ['app', APP_ORIGIN],
] as const) {
  test(`${name} sends back the id of a request that came with one in form, and a new one otherwise`, async ({
    request,
  }) => {
    const kept = await request.get(`${origin}/healthz`, {
      headers: { 'X-Request-Id': 'abcdef-0123456789' },
    });
    expect(kept.headers()['x-request-id']).toBe('abcdef-0123456789');

    const replaced = await request.get(`${origin}/healthz`, {
      headers: { 'X-Request-Id': 'not in form' },
    });
    expect(replaced.headers()['x-request-id']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );

    const given = await request.get(`${origin}/healthz`);
    expect(given.headers()['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  test(`${name} carries the content policy header on a route and on a refusal`, async ({
    request,
  }) => {
    for (const path of ['/healthz', '/no-such-route']) {
      const response = await request.get(`${origin}${path}`);
      const policy = response.headers()['content-security-policy'] ?? '';
      expect(policy, path).toContain("frame-ancestors 'none'");
      expect(policy, path).toContain("base-uri 'none'");
      expect(policy, path).toContain("object-src 'none'");
      expect(policy, path).toContain("form-action 'self'");
    }
  });
}
