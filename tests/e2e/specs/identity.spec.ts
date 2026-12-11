import type { Request } from '@playwright/test';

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

    // `app`'s session helper did not issue this state and holds no sign-in for this browser: its callback
    // sends the browser to `afterError` with `auth_error=1`, the page of a sign-in that did not complete
    // (docs/slices/P1-02.md, part 2, ruling 13), where it stays. No page is committed at the callback, so
    // the redirects are read from the request that reaches that page.
    const reachedFailedPage = page.waitForRequest(
      (sent) =>
        sent.isNavigationRequest() &&
        new URL(sent.url()).origin === APP_ORIGIN &&
        new URL(sent.url()).pathname === '/auth/failed',
    );
    await page.getByRole('link', { name: /Ana Example/ }).click();
    const hops: URL[] = [];
    for (
      let hop: Request | null = await reachedFailedPage;
      hop !== null;
      hop = hop.redirectedFrom()
    ) {
      hops.unshift(new URL(hop.url()));
    }

    const at = hops.findIndex(
      (hop) => hop.origin === APP_ORIGIN && hop.pathname === IDENTITY_PATHS.callback,
    );
    expect(at).toBeGreaterThan(0);
    // The stand-in sends the browser from its own origin to the callback, with a code and the state it
    // was given.
    expect(hops[at - 1]?.origin).toBe(IDP_ORIGIN);
    const landed = hops[at];
    expect(landed?.href.startsWith(callback)).toBe(true);
    expect(landed?.searchParams.get('state')).toBe('state-under-test');
    expect(landed?.searchParams.get('code')).toBeTruthy();
    // From the callback to the page of a sign-in that did not complete, with the error mark
    // (docs/slices/P1-02.md, part 2, ruling 13), where the browser stays.
    expect(hops.slice(at + 1).map((hop) => hop.href)).toEqual([
      `${APP_ORIGIN}/auth/failed?auth_error=1`,
    ]);

    await page.waitForURL(`${APP_ORIGIN}/auth/failed?auth_error=1`);
    expect(blockedRequests).toEqual([]);
  });
});
