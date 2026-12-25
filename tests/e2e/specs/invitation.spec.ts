import { randomUUID } from 'node:crypto';

import type { APIRequestContext, Locator, Page, TestInfo } from '@playwright/test';

import { SEED_PEOPLE } from '@platform/db/seed/data';

import { en } from '../../../packages/i18n/src/messages/en.ts';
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
  choose,
  endProviderSessions,
  expectNoScript,
  keyTo,
  signIn,
  stepUp,
  submit,
  typeInto,
} from '../support/staff-browser.ts';

// The invitation to a role by email, whole (migrations/0061_role_invitation.sql, 0074_invitation_resend.sql):
// in the browser, with script turned off and every control reached with the keyboard, Ana, a System Admin
// of the seed, steps up and grants an Editor to an address nobody here uses; the screen's list of open
// invitations shows it by its masked address only. The link of the queued message, opened signed out, leads
// through the sign-in of an account that never signed in here (Ines, support/servers.ts) and back to the
// invitation; reading it changes nothing, the post accepts, and the Editor's role, a staff role, waits for
// the second factor (docs/slices/P1-02.md, decision 7). Ines's provider holds no address, so she types the
// one the link came to; a wrong one is refused first (docs/hardening.md, review H6, P1-S5.1). The list then
// no longer shows it, and the same link answers as a bad token does. A second invitation, opened by Ana,
// whose provider holds another address, tells her it was sent to another address and draws no form (H6,
// P1-S5.1); cancelled from the list, it answers as a bad token too.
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

const ROLES_PATH = '/admin/roles';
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

/** The card of the open invitations, and one invitation of it by its id. */
function invitations(page: Page): Locator {
  return page.getByRole('region', { name: en['roles.invitations.title'] });
}

function invitation(page: Page, id: string): Locator {
  return page.locator('li.ro-invitation').filter({ has: page.locator(`[id="invitation-${id}"]`) });
}

/** Grants an Editor of the organisation to `email` from the grant form, by the keyboard; gives the id. */
async function invite(page: Page, email: string): Promise<string> {
  const form = page.getByRole('form', { name: en['roles.grant.title'] });
  await typeInto(page, form.getByLabel(en['roles.field.email'], { exact: true }), email);
  await choose(
    page,
    form.getByLabel(en['roles.field.role'], { exact: true }),
    en['roles.role.editor'],
    'editor',
  );
  await typeInto(page, form.getByLabel(en['roles.field.reason'], { exact: true }), MARK);
  const answer = await submit(page, form.getByRole('button', { name: en['roles.button.grant'] }));
  expect(answer.status()).toBe(303);
  const url = new URL(page.url());
  expect(url.searchParams.get('done')).toBe('invited');
  expect(page.url()).not.toContain(encodeURIComponent(email));
  const id = url.searchParams.get('id');
  if (id === null) throw new Error('The answer of the grant named no invitation');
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

/** What the screen can be measured for at a width: nothing wider than the page, one primary, tall controls. */
async function review(page: Page, at: string): Promise<void> {
  await expectNoScript(page);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, at).toBeLessThanOrEqual(0);
  await expect(page.locator('main .rw-btn--primary'), at).toHaveCount(1);
  const heights = await invitations(page)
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

    // Ana steps up and invites the address; the list shows it by its masked form, with who invited.
    await signIn(page, ANA, ROLES_PATH);
    await stepUp(page, page.getByRole('link', { name: en['roles.stepUp.link'] }), ANA, ROLES_PATH);
    const id = await invite(page, address);
    await expect(page.getByRole('status')).toHaveText(en['roles.done.invited']);
    const item = invitation(page, id);
    await expect(item.getByRole('heading', { level: 3 })).toHaveText(MASKED);
    await expect(item).toContainText(`${en['roles.role.editor']} · ${en['roles.scope.org']}`);
    await expect(item).toContainText('Ana Example');
    await expect(page.locator('main')).not.toContainText(address);
    for (const [width, height] of [
      [390, 844],
      [1440, 900],
    ] as const) {
      await page.setViewportSize({ width, height });
      await review(page, `the open invitations at ${String(width)}`);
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

    // Back on the screen, the list no longer shows it; a second invitation, cancelled from the list,
    // answers as a bad token too.
    await signOut(page, request);
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, ANA, ROLES_PATH);
    await expect(invitation(page, id)).toHaveCount(0);
    await stepUp(page, page.getByRole('link', { name: en['roles.stepUp.link'] }), ANA, ROLES_PATH);
    const second = `ines.${randomUUID().slice(0, 8)}@example.org`;
    const secondId = await invite(page, second);
    const secondLink = await linkMailedTo(second);
    // Ana's provider holds her own address, not the invited one: she is told so, and given no form.
    expect(await answerOf(page, secondLink)).toEqual({
      status: 403,
      heading: en['invite.elsewhere.title'],
    });
    await expect(page.locator('main form')).toHaveCount(0);
    await page.goto(`${APP_ORIGIN}${ROLES_PATH}`);
    const cancelled = await submit(
      page,
      invitation(page, secondId).getByRole('button', { name: en['roles.button.cancelInvitation'] }),
    );
    expect(cancelled.status()).toBe(303);
    expect(new URL(page.url()).searchParams.get('done')).toBe('inviteCancelled');
    await expect(page.getByRole('status')).toHaveText(en['roles.done.inviteCancelled']);
    await expect(invitation(page, secondId)).toHaveCount(0);
    expect(await answerOf(page, secondLink)).toEqual(bad);
    expect(blockedRequests).toEqual([]);
  });
});
