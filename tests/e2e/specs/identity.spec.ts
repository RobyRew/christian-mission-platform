import { IDENTITY_PATHS, urlAt } from '@platform/core/identity';

import { expect, test } from '../support/fixtures.ts';
import { APP_ORIGIN, FAKE_IDP, IDP_ORIGIN } from '../support/servers.ts';

test.describe('the stand-in identity provider', () => {
  test('serves its discovery document at the local address', async ({ page, blockedRequests }) => {
    const response = await page.goto(`${IDP_ORIGIN}/oidc/.well-known/openid-configuration`);

    expect(response?.status()).toBe(200);
    expect(await response?.json()).toMatchObject({
      issuer: `${IDP_ORIGIN}/oidc`,
      authorization_endpoint: `${IDP_ORIGIN}/oidc/auth`,
      token_endpoint: `${IDP_ORIGIN}/oidc/token`,
    });
    expect(blockedRequests).toEqual([]);
  });

  test('offers its invented accounts and sends the browser back to the app service', async ({
    page,
    blockedRequests,
  }) => {
    const callback = urlAt(APP_ORIGIN, IDENTITY_PATHS.callback);
    const request = new URLSearchParams({
      client_id: FAKE_IDP.appId,
      redirect_uri: callback,
      response_type: 'code',
      scope: 'openid email',
      state: 'state-under-test',
      code_challenge: 'challenge-under-test',
      code_challenge_method: 'S256',
    });

    await page.goto(`${IDP_ORIGIN}/oidc/auth?${request.toString()}`);
    await expect(page.getByRole('link')).toHaveCount(FAKE_IDP.users.length);
    await page.getByRole('link', { name: /Ana Example/ }).click();
    await page.waitForURL((url) => url.href.startsWith(callback));

    const landed = new URL(page.url());
    expect(landed.origin).toBe(APP_ORIGIN);
    expect(landed.pathname).toBe(IDENTITY_PATHS.callback);
    expect(landed.searchParams.get('state')).toBe('state-under-test');
    expect(landed.searchParams.get('code')).toBeTruthy();
    expect(blockedRequests).toEqual([]);
  });
});
