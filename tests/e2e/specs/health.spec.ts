import { expect, test } from '../support/fixtures.ts';
import { APP_ORIGIN, WEB_ORIGIN } from '../support/servers.ts';

const services = [
  ['web', WEB_ORIGIN],
  ['app', APP_ORIGIN],
] as const;

for (const [name, origin] of services) {
  test(`${name} answers its health route`, async ({ page, blockedRequests }) => {
    const response = await page.goto(`${origin}/healthz`);

    expect(response?.status()).toBe(200);
    expect(response?.headers()['cache-control']).toBe('no-store');
    expect(await response?.json()).toEqual({ status: 'ok', service: name });
    expect(blockedRequests).toEqual([]);
  });
}

// docs/plan/02-architecture.md §1: the public site holds no session and sets no session cookie.
test('web sets no cookie', async ({ page, context }) => {
  const response = await page.goto(`${WEB_ORIGIN}/healthz`);

  expect(await response?.headerValue('set-cookie')).toBeNull();
  expect(await context.cookies()).toEqual([]);
});
