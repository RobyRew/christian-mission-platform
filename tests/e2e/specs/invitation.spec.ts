import { randomUUID } from 'node:crypto';

import type { APIRequestContext, Locator, Page, TestInfo } from '@playwright/test';

import { SEED_PEOPLE } from '@platform/db/seed/data';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { ACCESS_PATH, confirmIt, giveEditor, openGive, pressGive } from '../support/access.ts';
import { setFactorEntries } from '../support/fake-factors.ts';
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
} from '../support/servers.ts';
import {
  accountChanged,
  endProviderSessions,
  expectNoScript,
  follow,
  keyTo,
  signIn,
  submit,
  typeInto,
} from '../support/staff-browser.ts';

// The invitation to a role by email, whole (migrations/0061_role_invitation.sql, 0074_invitation_resend.sql), from
// Access (docs/slices/P1-23.md, section 5): in the browser, with script turned off and every control reached with the
// keyboard, Ana, a System Admin of the seed, gives an Editor's role to an address nobody here uses, through the second
// step; the list shows the invitation by its masked address only, with a sheet of its own. The link of the queued
// message, opened signed out, leads through the sign-in of an account that never signed in here (Ines,
// support/servers.ts) and back to the invitation; reading it changes nothing, the post accepts, and the Editor's role,
// a staff role, waits for the second factor (docs/slices/P1-02.md, decision 7). Ines's provider holds no address, so
// she types the one the link came to; a wrong one is refused first (docs/hardening.md, review H6, P1-S5.1). The list
// then no longer shows it, and the same link answers as a bad token does. A second invitation, opened by Ana, whose
// provider holds another address, tells her it was sent to another address and draws no form (H6, P1-S5.1); cancelled
// from its sheet, it answers as a bad token too.
//
// Tagged `@home`: it writes in the home database, so it runs in the invocation of one worker. Every
// invitation and assignment it writes carries `MARK` as its reason, and both are closed after the run.

function account(id: string): FakeAccount {
  const found = FAKE_IDP.users.find((user) => user.id === id);
  if (found === undefined) throw new Error(`No stand-in account ${id}`);
  return found;
}

/** The one who invites: a System Admin of the seed, whose account has a second factor. */
const ANA = account('user-ana');
const ANA_PERSON = SEED_PEOPLE.find((person) => person.accountSub === ANA.id)?.id ?? '';
/** The one invited: an account that never signed in here and holds no email at the provider. */
const INES = account('user-ines');

const SECOND_FACTOR_PATH = '/account/second-factor';
const MARK = 'Example: the invitation browser test';
const CLIENT = 171;
/** The masked form of every address of this file, which starts with `ines.`. */
const MASKED = 'i…@example.org';

function clientOf(testInfo: TestInfo): Record<string, string> {
  return clientHeaders(CLIENT + testInfo.retry);
}

async function enrol(request: APIRequestContext, who: FakeAccount): Promise<void> {
  await setFactorEntries(request, FACTORS_ORIGIN, who.id, [
    { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
  ]);
}

/** Closes what a run of this file left open: its invitations and its assignments. */
async function closeMarked(): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query(
      `update role_invitation set revoked_at = now(), revoked_by = $1
        where reason = $2 and revoked_at is null and accepted_at is null`,
      [ANA_PERSON, MARK],
    );
    await client.query(
      `update role_assignment set revoked_at = now(), revoked_by = $1
        where reason = $2 and revoked_at is null`,
      [ANA_PERSON, MARK],
    );
    // A retried run signs Ines in as an account that never signed in here again.
    await client.query('update person set account_sub = null where account_sub = $1', [INES.id]);
  });
}

/** The link of the last `role.invitation` queued to `address`. */
async function linkMailedTo(address: string): Promise<string> {
  return withHomeAdmin(async (client) => {
    const found = await client.query<{ body_text: string }>(
      `select body_text from email_outbox where kind = 'role.invitation' and recipient = $1
        order by created_at desc limit 1`,
      [address],
    );
    const link = new RegExp(
      `${APP_ORIGIN.replaceAll('.', '\\.')}/invite/[A-Za-z0-9_-]{43}[^\\s]*`,
    ).exec(found.rows[0]?.body_text ?? '')?.[0];
    if (link === undefined) throw new Error('The invitation holds no link');
    return link;
  });
}

/** The state of an invitation and the assignments of Ines's person, as the database holds them. */
async function stateOf(id: string): Promise<{ accepted: boolean; roles: string[] }> {
  return withHomeAdmin(async (client) => {
    const invitation = await client.query<{ accepted: boolean }>(
      'select accepted_at is not null as accepted from role_invitation where id = $1',
      [id],
    );
    const roles = await client.query<{ role: string }>(
      `select a.role || ':' || a.active::text as role from role_assignment a
         join person p on p.id = a.person_id
        where p.account_sub = $1 and a.revoked_at is null order by a.role`,
      [INES.id],
    );
    return {
      accepted: invitation.rows[0]?.accepted ?? false,
      roles: roles.rows.map((row) => row.role),
    };
  });
}

/** The row of an invitation that is open, by the link of its role to its sheet. */
function invitation(page: Page, id: string): Locator {
  return page
    .locator('li.ro-person--invited')
    .filter({ has: page.locator(`a[href*="open=${id}"]`) });
}

/** The sheet of an invitation, opened from its row with the keyboard. */
async function openSheet(page: Page, id: string): Promise<Locator> {
  await follow(page, invitation(page, id).locator(`a[href*="open=${id}"]`), ACCESS_PATH);
  const sheet = page.locator(`[id="invitation-${id}"]`);
  await expect(sheet).toBeVisible();
  return sheet;
}

/**
 * Gives an Editor's role to `email` from the sheet "Give access", by the keyboard, after an ordinary sign-in: the post
 * asks for the second step, and the same button is pressed again when the sheet is back. Gives the id of the invitation.
 */
async function invite(page: Page, email: string): Promise<string> {
  await openGive(page);
  expect(await giveEditor(page, email, MARK)).toBe(403);
  await confirmIt(page, ANA, email);
  expect((await pressGive(page)).status()).toBe(303);
  const url = new URL(page.url());
  expect(url.pathname).toBe(ACCESS_PATH);
  expect(url.searchParams.get('done')).toBe('invited');
  expect(page.url()).not.toContain(encodeURIComponent(email));
  const id = url.searchParams.get('id');
  if (id === null) throw new Error('The answer of the form named no invitation');
  return id;
}

/** Signs out: the browser forgets its session and the provider ends its own. */
async function signOut(page: Page, request: APIRequestContext): Promise<void> {
  await page.context().clearCookies();
  await endProviderSessions(request);
}

/** The status and the heading a link answers with. */
async function answerOf(page: Page, link: string): Promise<{ status: number; heading: string }> {
  const response = await page.goto(link);
  return {
    status: response?.status() ?? 0,
    heading: (await page.getByRole('heading', { level: 1 }).textContent())?.trim() ?? '',
  };
}

/** What the sheet of an invitation can be measured for at a width: nothing wider than the page, and tall controls. */
async function review(page: Page, sheet: Locator, at: string): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, at).toBeLessThanOrEqual(0);
  const heights = await sheet
    .locator(':is(button, input:not([type="hidden"]))')
    .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
  expect(heights.length, at).toBeGreaterThan(0);
  for (const height of heights) expect(height, `a control of ${at}`).toBeGreaterThanOrEqual(44);
}

test.describe(`an invitation to a role by email (invitation) ${HOME_TAG}`, () => {
  test.use({ javaScriptEnabled: false });

  test.beforeEach(async ({ request }) => {
    await closeMarked();
    await endProviderSessions(request);
  });

  test.afterAll(async ({ request }) => {
    await closeMarked();
    await endProviderSessions(request);
    await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, []);
    await accountChanged(request, ANA);
  });

  test('invited, listed masked, accepted through the sign-in, gone from the list; a used or cancelled link answers as a bad token', async ({
    page,
    request,
    blockedRequests,
  }, testInfo) => {
    // Four sign-ins and two step-ups at the stand-in, each a few seconds in WebKit.
    test.setTimeout(240_000);
    await page.context().setExtraHTTPHeaders(clientOf(testInfo));
    await enrol(request, ANA);
    const address = `ines.${randomUUID().slice(0, 8)}@example.org`;

    // Ana invites the address; the list shows it by its masked form, and its sheet says who invited.
    await signIn(page, ANA, ACCESS_PATH);
    const id = await invite(page, address);
    await expect(page.getByRole('status')).toHaveText(en['roles.done.invited']);
    await expectNoScript(page);
    await expect(invitation(page, id)).toContainText(MASKED);
    await expect(invitation(page, id)).toContainText(en['roles.role.editor']);
    const sheet = await openSheet(page, id);
    await expect(sheet).toContainText('Ana Example');
    await expect(page.locator('main')).not.toContainText(address);
    for (const [width, height] of [
      [390, 844],
      [1440, 900],
    ] as const) {
      await page.setViewportSize({ width, height });
      await review(page, sheet, `the sheet of an invitation at ${String(width)}`);
    }

    // The link of the queued message, opened signed out, leads through the card of the door, the sign-in and back.
    const link = await linkMailedTo(address);
    await signOut(page, request);
    await page.goto(link);
    await keyTo(page, page.getByRole('link', { name: en['door.continue'], exact: true }));
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL((url) => url.origin === IDP_ORIGIN);
    await keyTo(page, page.getByRole('link', { name: INES.username }));
    await page.keyboard.press('Enter');
    await page.waitForURL(
      (url) => url.origin === APP_ORIGIN && url.pathname.startsWith('/invite/'),
    );
    await expect(page.getByRole('heading', { level: 1, name: en['invite.title'] })).toBeVisible();
    await expectNoScript(page);
    // Reading it changed nothing.
    expect(await stateOf(id)).toEqual({ accepted: false, roles: [] });

    // An address that is not the one the link came to is refused, and nothing is accepted.
    // The label of the address holds its hint too, so each field is found by its name.
    const accept = page.locator('main form');
    await typeInto(page, accept.locator('input[name="email"]'), `other.${address}`);
    await typeInto(page, accept.locator('input[name="givenName"]'), 'Ines');
    await typeInto(page, accept.locator('input[name="familyName"]'), 'Example');
    const wrong = await submit(page, page.getByRole('button', { name: en['invite.accept'] }));
    expect(wrong.status()).toBe(422);
    await expect(page.getByRole('alert')).toHaveText(en['invite.fault.address']);
    expect(await stateOf(id)).toEqual({ accepted: false, roles: [] });

    // The post accepts: the address the link came to and the names, and the Editor's role waits.
    await typeInto(page, accept.locator('input[name="email"]'), address);
    await typeInto(page, accept.locator('input[name="givenName"]'), 'Ines');
    await typeInto(page, accept.locator('input[name="familyName"]'), 'Example');
    const accepted = await submit(page, page.getByRole('button', { name: en['invite.accept'] }));
    expect(accepted.status()).toBe(303);
    await expect(page).toHaveURL((url) => url.pathname === SECOND_FACTOR_PATH);
    const waiting = page.getByRole('list', { name: en['account.secondFactor.waiting.title'] });
    await expect(waiting.getByRole('listitem')).toContainText(en['roles.role.editor']);
    expect(await stateOf(id)).toEqual({ accepted: true, roles: ['editor:false'] });

    // The same link again answers as a bad token does.
    const bad = await answerOf(page, `${APP_ORIGIN}/invite/${'A'.repeat(43)}`);
    expect(bad).toEqual({ status: 410, heading: en['invite.gone.title'] });
    expect(await answerOf(page, link)).toEqual(bad);

    // Back on Access, the list no longer shows it; a second invitation, cancelled from its sheet, answers as a bad
    // token too.
    await signOut(page, request);
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, ANA, ACCESS_PATH);
    await expect(invitation(page, id)).toHaveCount(0);
    const second = `ines.${randomUUID().slice(0, 8)}@example.org`;
    const secondId = await invite(page, second);
    const secondLink = await linkMailedTo(second);
    // Ana's provider holds her own address, not the invited one: she is told so, and given no form.
    expect(await answerOf(page, secondLink)).toEqual({
      status: 403,
      heading: en['invite.elsewhere.title'],
    });
    await expect(page.locator('main form')).toHaveCount(0);
    await page.goto(`${APP_ORIGIN}${ACCESS_PATH}`);
    const last = await openSheet(page, secondId);
    const cancelled = await submit(
      page,
      last.getByRole('button', { name: en['roles.button.cancelInvitation'] }),
    );
    expect(cancelled.status()).toBe(303);
    expect(new URL(page.url()).searchParams.get('done')).toBe('inviteCancelled');
    await expect(page.getByRole('status')).toHaveText(en['roles.done.inviteCancelled']);
    await expect(invitation(page, secondId)).toHaveCount(0);
    expect(await answerOf(page, secondLink)).toEqual(bad);
    expect(blockedRequests).toEqual([]);
  });
});
