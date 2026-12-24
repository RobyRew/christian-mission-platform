import { createHmac, randomBytes } from 'node:crypto';

import type { APIRequestContext, Page } from '@playwright/test';

import { IDENTITY_PATHS } from '@platform/core/identity';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { factorRequests, resetFactors, setFactorEntries } from '../support/fake-factors.ts';
import { expect, test } from '../support/fixtures.ts';
import { withHomeAdmin } from '../support/home-fixture.ts';
import {
  APP_ORIGIN,
  clientHeaders,
  FACTORS_ORIGIN,
  type FakeAccount,
  FAKE_IDP,
  HOME_TAG,
  IDP_ORIGIN,
  WEB_HOME_ORIGIN,
} from '../support/servers.ts';

// docs/slices/P0-02c.md, part 2, acceptance tests 46 to 49 and the lead's ruling 1 (decision 32): the
// session of `app` in WebKit and Chromium on a phone. `app` runs on the seeded home database and signs in
// through the helper's stand-in provider; it asks the stand-in of the factor list for an account's second
// factors (decision 29). Both stand-ins and every value they hold are invented (support/servers.ts).
//
// Tagged `@home`: these tests write rows of `app_session` in the home database and count them, so they run
// in the invocation of one worker. Each test signs in in a browser context of its own; the second-factor
// answers `app` keeps per account outlive a test, so a test that reads them makes `app` forget them first.

/** One account of the stand-in by its id. */
function account(id: FakeAccount['id']): FakeAccount {
  const found = FAKE_IDP.users.find((user) => user.id === id);
  if (found === undefined) throw new Error('No such stand-in account');
  return found;
}

const ANA = account('user-ana');
/** Ana's name in the seed, which her menu in the control panel is named by. */
const ANA_NAME = 'Ana Example';
const KIT = account('user-kit');
const LEE = account('user-lee');

const ACCOUNT_PATH = '/account';
const ADMIN_PATH = '/admin';

/**
 * The test clients of the sign-in's limit (decision 26), one per test, so that no test spends another's
 * tokens and a retried test starts with tokens of its own (support/servers.ts, `clientHeaders`).
 */
const CLIENT = {
  signIn: 101,
  factor: 102,
  signOut: 103,
  noPerson: 104,
  notListed: 105,
} as const;

/** The address of the sign-in that comes back to `path`, as the guard writes it. */
function signInFor(path: string): string {
  return `${IDENTITY_PATHS.signIn}?returnTo=${encodeURIComponent(path)}`;
}

/**
 * Signs in as `who` through the stand-in's pick list, starting at the sign-in with `returnTo`, and waits
 * until the browser is back on `app`.
 */
async function signIn(page: Page, who: FakeAccount, returnTo = ACCOUNT_PATH): Promise<void> {
  await page.goto(`${APP_ORIGIN}${signInFor(returnTo)}`);
  await expect(page).toHaveURL((url) => url.origin === IDP_ORIGIN);
  await page.getByRole('link', { name: who.username }).click();
  await page.waitForURL(`${APP_ORIGIN}${returnTo}`);
}

/** The status and the error word of an answer of `app` read with the browser's cookies, unredirected. */
async function readAs(page: Page, path: string): Promise<{ status: number; error: unknown }> {
  const response = await page.request.get(`${APP_ORIGIN}${path}`, { maxRedirects: 0 });
  const type = response.headers()['content-type'] ?? '';
  const error = type.includes('application/json')
    ? ((await response.json()) as { error?: unknown }).error
    : undefined;
  return { status: response.status(), error };
}

/**
 * Changes an account at the stand-in provider through its Management API, with the stand-in's
 * machine-to-machine application: the stand-in then sends `User.Data.Updated` to `app`'s receiver, which
 * forgets the account's second-factor answer (decision 23). The event is sent after the answer, so a test
 * waits for its effect.
 */
async function changeAccount(request: APIRequestContext, who: FakeAccount): Promise<void> {
  const basic = Buffer.from(
    `${encodeURIComponent(FAKE_IDP.changer.appId)}:${encodeURIComponent(FAKE_IDP.changer.appSecret)}`,
  ).toString('base64');
  const token = await request.post(`${IDP_ORIGIN}/oidc/token`, {
    headers: { authorization: `Basic ${basic}` },
    form: { grant_type: 'client_credentials', scope: 'all' },
  });
  expect(token.status()).toBe(200);
  const { access_token: bearer } = (await token.json()) as { access_token: string };
  const changed = await request.patch(`${IDP_ORIGIN}/api/users/${encodeURIComponent(who.id)}`, {
    headers: { authorization: `Bearer ${bearer}` },
    data: { name: who.name },
  });
  expect(changed.status()).toBe(200);
}

/**
 * Sends `app`'s receiver one `User.Data.Updated` event about `who`, as the stand-in provider sends one
 * (the same fields, signed with the webhook's key), under the delivery id `deliveryId`, and gives the
 * receiver's answer. Sent here rather than through the stand-in, whose delivery a test cannot wait for: the
 * answer comes once the receiver has handled or dropped the event.
 */
async function sendEvent(
  request: APIRequestContext,
  who: FakeAccount,
  deliveryId: string,
): Promise<{ status: number; body: unknown }> {
  const body = JSON.stringify({
    hookId: 'fake-hook',
    deliveryId,
    event: 'User.Data.Updated',
    createdAt: new Date().toISOString(),
    params: { userId: who.id },
    data: { id: who.id, username: who.username, name: who.name, primaryEmail: who.primaryEmail },
  });
  const signature = createHmac('sha256', FAKE_IDP.webhookSigningKey).update(body).digest('hex');
  const response = await request.post(`${APP_ORIGIN}${IDENTITY_PATHS.webhook}`, {
    headers: { 'content-type': 'application/json', 'logto-signature-sha-256': signature },
    data: body,
    maxRedirects: 0,
  });
  return { status: response.status(), body: (await response.json()) as unknown };
}

/** How many times `app` asked the stand-in for an account's entries since the last reset. */
async function entryReads(request: APIRequestContext, who: FakeAccount): Promise<number> {
  const requests = await factorRequests(request, FACTORS_ORIGIN);
  return requests.filter((asked) => asked.method === 'GET' && asked.account === who.id).length;
}

/** The rows of `app_session` in the home database. */
async function sessionRows(): Promise<number> {
  return withHomeAdmin(async (client) => {
    const result = await client.query<{ rows: number }>(
      'select count(*)::int as rows from app_session',
    );
    return result.rows[0]?.rows ?? 0;
  });
}

test.describe(`the session of app ${HOME_TAG}`, () => {
  test('a sign-in as Ana lands on the account page, which shows her handle', async ({
    page,
    request,
    blockedRequests,
  }) => {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.signIn));

    // Without a session the account page sends the browser to the sign-in, with its path to come back to.
    const signedOut = await request.get(`${APP_ORIGIN}${ACCOUNT_PATH}`, { maxRedirects: 0 });
    expect(signedOut.status()).toBe(303);
    expect(signedOut.headers()['location']).toBe(signInFor(ACCOUNT_PATH));

    await signIn(page, ANA);
    // The account's page in the portal (docs/slices/P2-02.md): the handle in its main region; the side bar's
    // account menu names it too.
    await expect(page.getByRole('main').getByText(`@${ANA.username}`)).toBeVisible();

    // The cookie as the browser keeps it: `sid` on an http origin, not `__Host-sid`. The browser's own
    // store is read rather than the callback's `Set-Cookie`, which WebKit does not hand to a test for a
    // response that redirects.
    const cookies = await page.context().cookies(APP_ORIGIN);
    expect(cookies.some((cookie) => cookie.name.startsWith('__Host-'))).toBe(false);
    const sid = cookies.find((cookie) => cookie.name === 'sid');
    expect(sid?.httpOnly).toBe(true);
    expect(sid?.sameSite).toBe('Lax');
    expect(sid?.secure).toBe(false);
    expect(blockedRequests).toEqual([]);
  });

  test('the administration asks for a second factor enrolled before the sign-in', async ({
    page,
    request,
    blockedRequests,
  }) => {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.factor));
    await resetFactors(request, FACTORS_ORIGIN);
    // An answer `app` kept for Ana from an earlier attempt is forgotten through the provider's event.
    await changeAccount(request, ANA);

    await signIn(page, ANA);

    // With no factor at the stand-in, the seeded System Admin is refused for want of one.
    await expect.poll(async () => (await readAs(page, ADMIN_PATH)).error).toBe('second-factor');
    expect((await readAs(page, ADMIN_PATH)).status).toBe(403);
    expect(await entryReads(request, ANA)).toBeGreaterThan(0);

    // A TOTP entry enrolled after the session signed in, then a change of the account at the provider:
    // `app` forgets its answer, asks the factor list again, and still refuses this session.
    await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, [
      { type: 'Totp', createdAt: new Date().toISOString() },
    ]);
    const before = await entryReads(request, ANA);
    await changeAccount(request, ANA);
    await expect
      .poll(async () => {
        const read = await readAs(page, ADMIN_PATH);
        expect(read).toEqual({ status: 403, error: 'second-factor' });
        return entryReads(request, ANA);
      })
      .toBeGreaterThan(before);

    // A session signed in after the factor was enrolled is let in.
    await page.getByRole('button', { name: en['account.signOut'] }).click();
    await page.waitForURL((url) => url.origin === WEB_HOME_ORIGIN);
    await signIn(page, ANA, ADMIN_PATH);
    const admin = await page.request.get(`${APP_ORIGIN}${ADMIN_PATH}`, { maxRedirects: 0 });
    expect(admin.status()).toBe(200);
    // Today, the first page of the control panel (docs/slices/P1-22.md, section 3.1). The person is behind their
    // picture, at the top on a phone and at the foot of the side bar; the address "More" had leads here.
    await expect(
      page.getByRole('heading', { level: 1, name: en['panel.page.overview'] }),
    ).toBeVisible();
    await page.goto(`${APP_ORIGIN}/admin/more`);
    await expect(page).toHaveURL((url) => url.pathname === ADMIN_PATH);
    await expect(
      page.getByRole('button', { name: `${en['panel.me']}: ${ANA_NAME}`, exact: true }),
    ).toBeVisible();
    expect(blockedRequests).toEqual([]);
  });

  test('the sign-out ends on the public site with the cookie cleared; another origin is refused', async ({
    page,
    blockedRequests,
  }) => {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.signOut));
    await signIn(page, ANA);

    // A sign-out posted from another origin is refused, and the session stands.
    const foreign = await page.request.post(`${APP_ORIGIN}${IDENTITY_PATHS.signOut}`, {
      headers: { origin: WEB_HOME_ORIGIN },
      maxRedirects: 0,
    });
    expect(foreign.status()).toBe(403);
    expect(await readAs(page, ACCOUNT_PATH)).toEqual({ status: 200, error: undefined });

    await page.getByRole('button', { name: en['account.signOut'] }).click();
    await page.waitForURL((url) => url.origin === WEB_HOME_ORIGIN);
    const sid = (await page.context().cookies(APP_ORIGIN)).find((cookie) => cookie.name === 'sid');
    expect(sid).toBeUndefined();

    // The account page sends the browser to the sign-in again, which leads to the provider.
    expect(await readAs(page, ACCOUNT_PATH)).toEqual({ status: 303, error: undefined });
    await page.goto(`${APP_ORIGIN}${ACCOUNT_PATH}`);
    await expect(page).toHaveURL((url) => url.origin === IDP_ORIGIN);
    await expect(page.getByRole('link', { name: ANA.username })).toBeVisible();
    expect(blockedRequests).toEqual([]);
  });

  test('an account with no email and no person signs in and holds no permission', async ({
    page,
    blockedRequests,
  }) => {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.noPerson));
    await signIn(page, KIT);
    // The account's page in the portal (docs/slices/P2-02.md): the handle in its main region; the side bar's
    // account menu names it too.
    await expect(page.getByRole('main').getByText(`@${KIT.username}`)).toBeVisible();
    expect(await readAs(page, ADMIN_PATH)).toEqual({ status: 403, error: 'forbidden' });
    expect(blockedRequests).toEqual([]);
  });

  test('an account the deployment does not list is refused at the callback and keeps no row', async ({
    page,
    request,
    blockedRequests,
  }) => {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.notListed));
    const rows = await sessionRows();

    await page.goto(`${APP_ORIGIN}${signInFor(ACCOUNT_PATH)}`);
    await expect(page).toHaveURL((url) => url.origin === IDP_ORIGIN);
    const [callback] = await Promise.all([
      page.waitForResponse(
        (response) => new URL(response.url()).pathname === IDENTITY_PATHS.callback,
      ),
      page.getByRole('link', { name: LEE.username }).click(),
    ]);
    expect(callback.status()).toBe(403);
    await expect(
      page.getByRole('heading', { name: en['account.notAdmitted.title'] }),
    ).toBeVisible();
    // The page names neither the account nor the list.
    const text = await page.locator('body').innerText();
    const named: string[] = [LEE.id, LEE.username, ...FAKE_IDP.admitted];
    if (LEE.primaryEmail !== null) named.push(LEE.primaryEmail);
    for (const word of named) {
      expect(text).not.toContain(word);
    }

    // Nothing of the sign-in is kept: no row, no cookie, and no route but the public ones opens.
    expect(await sessionRows()).toBe(rows);
    const sid = (await page.context().cookies(APP_ORIGIN)).find((cookie) => cookie.name === 'sid');
    expect(sid === undefined || sid.value === '').toBe(true);
    expect(await readAs(page, ACCOUNT_PATH)).toEqual({ status: 303, error: undefined });
    expect(await readAs(page, ADMIN_PATH)).toEqual({ status: 303, error: undefined });

    // An event about the account is dropped before the helper sees it (ruling 9): nothing of it is kept,
    // its delivery id included. What it would change for a listed account is read once its answer came:
    // the helper keeps the delivery id of an event it handled, and answers that id again as a duplicate
    // without its callbacks. A random id per attempt, so that a retried test starts from none.
    const delivery = randomBytes(8).toString('hex');
    const dropped = await sendEvent(request, LEE, delivery);
    expect(dropped).toEqual({ status: 200, body: { ok: true } });
    expect(await sessionRows()).toBe(rows);

    // Ana's event under the same id is handled as new, so Lee's left no id behind ...
    const first = await sendEvent(request, ANA, delivery);
    expect(first).toEqual({ status: 200, body: { ok: true } });
    // ... and, as the control, the same event of Ana's, which is listed, does: it comes back a duplicate.
    const again = await sendEvent(request, ANA, delivery);
    expect(again).toEqual({ status: 200, body: { ok: true, duplicate: true } });
    expect(blockedRequests).toEqual([]);
  });
});
