import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { APIRequestContext, Locator, Page, TestInfo } from '@playwright/test';

import { SEED_PEOPLE } from '@platform/db/seed/data';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { es } from '../../../packages/i18n/src/messages/es.ts';
import { ro } from '../../../packages/i18n/src/messages/ro.ts';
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
} from '../support/servers.ts';
import {
  accountChanged,
  choose,
  endProviderSessions,
  enterDate,
  expectNoScript,
  follow,
  keyTo,
  signIn,
  stepUp,
  submit,
  typeInto,
} from '../support/staff-browser.ts';

// docs/slices/P1-02.md, part 2, acceptance test 26: in WebKit on a phone, with script turned off in the
// browser and every control reached and pressed with the keyboard, a System Admin without a recent sign-in
// sees the link to the step-up in place of the forms; after the step-up (a new authentication with a second
// factor at the stand-in, rulings 13 to 15) she grants an Editor by email, sees it in the list, gives it an
// end date and revokes it, and the history shows the three steps with who did each; a grant to an account
// without a second factor shows the waiting mark. The second (in two halves, by width) and the third draw the roles
// screen, a refused grant and the second-factor page at the review widths of docs/plan/05-design.md §10 and check
// what a page can be measured for; with `ROLES_SHOTS` set they also save a picture of each for the design
// pass (gate 8). The fourth draws a waiting mark in Romanian and in Spanish, whose words are the longest, at
// the two narrowest widths, and reads that it wraps within its card (ruling 36 after the review of part 2).
//
// The granter is Ana, a System Admin of the seed, whose stand-in account has a second factor that an
// ordinary sign-in skips (support/servers.ts): an ordinary sign-in is not recent, a step-up is. The stand-in
// of the factor list answers a TOTP entry for her, made before her sign-in, since the guard asks a person
// with a staff role for a second factor (docs/slices/P0-02c.md, decision 21). The grantee is Sam, whose
// account the search by email of the factor list's stand-in finds (support/fake-factors.ts); his entries
// decide whether a grant is active or waits.
//
// Tagged `@home`: the tests write assignments in the home database, so they run in the invocation of one
// worker. Every assignment a test writes carries `MARK` as its reason and is revoked after the run, and the
// provider's sessions and `app`'s kept answers of the two accounts' factors are ended and forgotten, so that
// a later spec signs in Ana and Sam as the stand-in starts them.

function account(id: string): FakeAccount {
  const found = FAKE_IDP.users.find((user) => user.id === id);
  if (found === undefined) throw new Error(`No stand-in account ${id}`);
  return found;
}

function personOf(who: FakeAccount): string {
  const found = SEED_PEOPLE.find((person) => person.accountSub === who.id);
  if (found === undefined) throw new Error(`The seed links no person to ${who.id}`);
  return found.id;
}

function emailOf(who: FakeAccount): string {
  if (who.primaryEmail === null) throw new Error(`The stand-in account ${who.id} has no email`);
  return who.primaryEmail;
}

/** The granter: a System Admin of the seed. */
const ANA = account('user-ana');
const ANA_PERSON = personOf(ANA);
/** The grantee: the Coordinator of the seeded season, who holds no Editor's role. */
const SAM = account('user-sam');
const SAM_PERSON = personOf(SAM);
/**
 * An underscore after the @: the outbox takes no such address (`isMailAddress`). A browser's email field
 * refuses it too, so the test posts it as a client that does not check the field does.
 */
const NOT_MAILED = 'lee@exam_ple.org';
/** An account of the provider that never signed in here: no person holds it. */
const LEE = account('user-lee');
const SAM_EMAIL = emailOf(SAM);
const LEE_EMAIL = emailOf(LEE);

const ROLES_PATH = '/admin/roles';
const SECOND_FACTOR_PATH = '/account/second-factor';

/** The reason of every assignment these tests write, by which the clean-up finds them. */
const MARK = 'Example: the roles browser test';

/** The review widths of docs/plan/05-design.md §10, each with its height. */
const WIDTHS = [
  [375, 667],
  [390, 844],
  [430, 932],
  [768, 1024],
  [1280, 800],
  [1440, 900],
] as const;

/**
 * The screens are drawn in one test for the widths of a phone and one for the wider ones, each with a sign-in of its
 * own: some forty pages and eighteen posts of all six widths took one test close to its minute.
 */
const HALVES = [
  { name: 'on a phone', client: 'screens', widths: WIDTHS.slice(0, 3) },
  { name: 'from a tablet up', client: 'wide', widths: WIDTHS.slice(3) },
] as const;

/** Where the design pass's pictures go: under the runner's output, which git ignores. */
const SHOTS_DIR = fileURLToPath(new URL('../test-results/roles-shots/', import.meta.url));

/**
 * The test clients of the sign-in's limit (docs/slices/P0-02c.md, decision 26), one per test and attempt,
 * so that a retried test spends no tokens of the first attempt (support/servers.ts, `clientHeaders`).
 */
const CLIENT = { flow: 161, screens: 163, waiting: 165, marks: 167, wide: 169 } as const;

function clientOf(testInfo: TestInfo, base: number): Record<string, string> {
  return clientHeaders(base + testInfo.retry);
}

/** Answers a TOTP entry for `who`, made an hour before the sign-in that follows. */
async function enrol(request: APIRequestContext, who: FakeAccount): Promise<void> {
  await setFactorEntries(request, FACTORS_ORIGIN, who.id, [
    { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
  ]);
}

/** Answers no entry for `who`: the account has no second factor. */
async function unenrol(request: APIRequestContext, who: FakeAccount): Promise<void> {
  await setFactorEntries(request, FACTORS_ORIGIN, who.id, []);
}

/** Revokes every assignment these tests wrote that is not revoked yet, as Ana revokes one. */
async function revokeMarked(): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query(
      `update role_assignment set revoked_at = now(), revoked_by = $1
        where reason = $2 and revoked_at is null`,
      [ANA_PERSON, MARK],
    );
  });
}

/**
 * Gives Sam an Editor's role in the organisation that waits for his second factor, granted by Ana, written
 * through the superuser's address as the seed writes its assignments.
 */
async function waitingEditor(): Promise<string> {
  const id = randomUUID();
  await withHomeAdmin(async (client) => {
    await client.query(
      `insert into role_assignment (id, person_id, role, scope_type, granted_by, reason, active)
       values ($1, $2, 'editor', 'org', $3, $4, false)`,
      [id, SAM_PERSON, ANA_PERSON, MARK],
    );
  });
  return id;
}

/** The audit entries of an assignment, in order: their action and the person who acted. */
async function auditOf(id: string): Promise<{ action: string; actor: string | null }[]> {
  return withHomeAdmin(async (client) => {
    const result = await client.query<{ action: string; actor: string | null }>(
      `select action, actor_person::text as actor from audit_event
        where entity = 'role_assignment' and entity_id = $1 order by id`,
      [id],
    );
    return result.rows;
  });
}

/** One assignment of the list, by its id. */
function assignment(page: Page, id: string): Locator {
  return page.locator('li.ro-item').filter({ has: page.locator(`[id="assignment-${id}"]`) });
}

/** The value of one fact of an assignment, by the name of the fact (`roles.list.*`). */
function fact(item: Locator, term: string): Locator {
  return item
    .locator('dl > div')
    .filter({ has: item.page().locator('dt', { hasText: term }) })
    .locator('dd');
}

/** The grant form. */
function grantForm(page: Page): Locator {
  return page.getByRole('form', { name: en['roles.grant.title'] });
}

/** The id of the assignment a post that succeeded came back with (`?id=`). */
function doneId(page: Page): string {
  const id = new URL(page.url()).searchParams.get('id');
  if (id === null) throw new Error('The answer of the post named no assignment');
  return id;
}

/**
 * Fills the grant form with the keyboard, an Editor of the organisation for `email`, with `MARK` as its
 * reason and no end, and posts it; gives the answer to the post.
 */
async function grantEditor(page: Page, email: string): Promise<number> {
  const form = grantForm(page);
  await typeInto(page, form.getByLabel(en['roles.field.email'], { exact: true }), email);
  await choose(
    page,
    form.getByLabel(en['roles.field.role'], { exact: true }),
    en['roles.role.editor'],
    'editor',
  );
  await choose(
    page,
    form.getByLabel(en['roles.field.scope'], { exact: true }),
    en['roles.scope.org'],
    'org',
  );
  await typeInto(page, form.getByLabel(en['roles.field.reason'], { exact: true }), MARK);
  const answer = await submit(page, form.getByRole('button', { name: en['roles.button.grant'] }));
  return answer.status();
}

/** A day `days` after today in UTC, as a date field holds it, and as the screen writes it in English. */
function dayAhead(days: number): { iso: string; text: string } {
  const at = new Date(Date.now() + days * 86_400_000);
  const iso = at.toISOString().slice(0, 10);
  const text = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' }).format(
    Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()),
  );
  return { iso, text };
}

/**
 * Checks what a drawn screen can be measured for (05-design.md §9, items 1 and 9, as P1-01 ruling 48 and
 * P1-04 ruling 37 apply them): no script, nothing wider than the viewport, `primaries` primary buttons in
 * `main`, every button, select and link drawn as a button at least 44 pixels high; and saves its picture
 * when `ROLES_SHOTS` is set.
 */
async function review(page: Page, screen: string, width: number, primaries: number): Promise<void> {
  const at = `${screen} at ${String(width)}`;
  await expectNoScript(page);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, at).toBeLessThanOrEqual(0);
  await expect(page.locator('main .rw-btn--primary'), `the primaries of ${at}`).toHaveCount(
    primaries,
  );
  // The controls drawn at this width: the frame of the panel keeps others in `main` for other widths.
  const heights = await page
    .locator('main :is(button, select, .se-button)')
    .filter({ visible: true })
    .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
  for (const height of heights) expect(height, `a control of ${at}`).toBeGreaterThanOrEqual(44);
  if (process.env['ROLES_SHOTS'] !== undefined) {
    await page.screenshot({ path: `${SHOTS_DIR}${screen}-${String(width)}.png`, fullPage: true });
  }
}

test.describe(`the roles screen (roles) ${HOME_TAG}`, () => {
  test.use({ javaScriptEnabled: false });

  test.beforeEach(async ({ request }) => {
    await revokeMarked();
    await endProviderSessions(request);
  });

  test.afterAll(async ({ request }) => {
    await revokeMarked();
    await endProviderSessions(request);
    await unenrol(request, ANA);
    await unenrol(request, SAM);
    await accountChanged(request, ANA);
    await accountChanged(request, SAM);
  });

  test('a System Admin steps up, grants an Editor by email, ends and revokes it, reads its history, and a grant without a second factor waits', async ({
    page,
    request,
    blockedRequests,
  }, testInfo) => {
    await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.flow));
    await enrol(request, ANA);
    await enrol(request, SAM);

    // An ordinary sign-in is not recent: the screen and its list are drawn, and in place of the forms a
    // sentence and the link to the step-up, which comes back to this screen.
    await signIn(page, ANA, ROLES_PATH);
    await expect(page.getByRole('heading', { level: 1, name: en['roles.title'] })).toBeVisible();
    await expectNoScript(page);
    const grantCard = page.getByRole('region', { name: en['roles.grant.title'] });
    await expect(grantCard.getByText(en['roles.stepUp.text'])).toBeVisible();
    await expect(page.locator('main form')).toHaveCount(0);
    await expect(page.getByRole('region', { name: en['roles.list.title'] })).toBeVisible();
    const stepUpLink = grantCard.getByRole('link', { name: en['roles.stepUp.link'] });
    await expect(stepUpLink).toHaveAttribute(
      'href',
      `/auth/step-up?returnTo=${encodeURIComponent(ROLES_PATH)}`,
    );

    // The step-up: a new authentication, with the second factor the stand-in holds for Ana.
    await stepUp(page, stepUpLink, ANA, ROLES_PATH);
    await expectNoScript(page);
    await expect(grantForm(page)).toBeVisible();
    await expect(grantCard.getByText(en['roles.stepUp.text'])).toHaveCount(0);

    // The grant, by the email Sam signs in with; his account has a second factor, so the role is active.
    expect(await grantEditor(page, SAM_EMAIL)).toBe(303);
    await expect(page).toHaveURL((url) => url.pathname === ROLES_PATH);
    expect(new URL(page.url()).searchParams.get('done')).toBe('grant');
    expect(page.url()).not.toContain(encodeURIComponent(SAM_EMAIL));
    expect(page.url()).not.toContain(SAM_EMAIL);
    await expect(page.getByRole('status')).toHaveText(en['roles.done.grant']);
    await expectNoScript(page);
    const granted = doneId(page);
    let item = assignment(page, granted);
    await expect(item).toHaveCount(1);
    await expect(item.getByRole('heading', { level: 3 })).toContainText('Sam Example');
    await expect(item).toContainText(`${en['roles.role.editor']} · ${en['roles.scope.org']}`);
    await expect(item).toContainText(en['roles.state.active']);
    await expect(fact(item, en['roles.list.end'])).toHaveText(en['roles.list.noEnd']);
    await expect(fact(item, en['roles.list.grantedBy'])).toContainText('Ana Example');
    await expect(fact(item, en['roles.list.reason'])).toHaveText(MARK);

    // The end date: the last day, in UTC for the organisation (ruling 19).
    const last = dayAhead(30);
    await enterDate(page, item.getByLabel(en['roles.field.end'], { exact: true }), last.iso);
    const ended = await submit(page, item.getByRole('button', { name: en['roles.button.end'] }));
    expect(ended.status()).toBe(303);
    expect(new URL(page.url()).searchParams.get('done')).toBe('end');
    expect(doneId(page)).toBe(granted);
    await expect(page.getByRole('status')).toHaveText(en['roles.done.end']);
    item = assignment(page, granted);
    const lastDayLine = en['roles.list.lastDay']
      .replace('{day}', last.text)
      .replace('{zone}', 'UTC');
    await expect(fact(item, en['roles.list.end'])).toHaveText(lastDayLine);
    await expect(item.getByLabel(en['roles.field.end'], { exact: true })).toHaveValue(last.iso);

    // The revocation: the role leaves the current list.
    const revoked = await submit(
      page,
      item.getByRole('button', { name: en['roles.button.revoke'] }),
    );
    expect(revoked.status()).toBe(303);
    expect(new URL(page.url()).searchParams.get('done')).toBe('revoke');
    await expect(page.getByRole('status')).toHaveText(en['roles.done.revoke']);
    await expect(assignment(page, granted)).toHaveCount(0);

    // The history: the grant with who granted it, the end that was given, the revocation with who revoked
    // it; and the three changes in the audit trail, each by Ana.
    await follow(page, page.getByRole('link', { name: en['roles.list.showAll'] }), ROLES_PATH);
    expect(new URL(page.url()).searchParams.get('all')).toBe('1');
    await expect(page.getByRole('region', { name: en['roles.list.allTitle'] })).toBeVisible();
    await expectNoScript(page);
    item = assignment(page, granted);
    await expect(item).toContainText(en['roles.state.revoked']);
    await expect(fact(item, en['roles.list.grantedBy'])).toContainText('Ana Example');
    await expect(fact(item, en['roles.list.end'])).toHaveText(lastDayLine);
    await expect(fact(item, en['roles.list.revoked'])).toContainText('By Ana Example');
    await expect(item.locator('form')).toHaveCount(0);
    expect(await auditOf(granted)).toEqual([
      { action: 'role_assignment.grant', actor: ANA_PERSON },
      { action: 'role_assignment.change_end', actor: ANA_PERSON },
      { action: 'role_assignment.revoke', actor: ANA_PERSON },
    ]);

    // A grant to the same account once it has no second factor waits, and the list marks it.
    await unenrol(request, SAM);
    expect(await grantEditor(page, SAM_EMAIL)).toBe(303);
    expect(new URL(page.url()).searchParams.get('done')).toBe('grantWaiting');
    await expect(page.getByRole('status')).toHaveText(en['roles.done.grantWaiting']);
    const waiting = assignment(page, doneId(page));
    await expect(waiting).toContainText(`${en['roles.role.editor']} · ${en['roles.scope.org']}`);
    const mark = waiting.locator('.ro-waiting');
    await expect(mark).toHaveText(en['roles.state.waiting']);
    await expectNoScript(page);

    // Revoked again from the screen, so that the run leaves no role behind.
    const cleared = await submit(
      page,
      waiting.getByRole('button', { name: en['roles.button.revoke'] }),
    );
    expect(cleared.status()).toBe(303);
    expect(blockedRequests).toEqual([]);
  });

  for (const { name, client, widths } of HALVES) {
    test(`the roles screen, a refused grant and the second-factor page at the review widths ${name}`, async ({
      page,
      request,
      blockedRequests,
    }, testInfo) => {
      await mkdir(SHOTS_DIR, { recursive: true });
      await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT[client]));
      await enrol(request, ANA);
      await waitingEditor();

      // Without a recent sign-in: the link to the step-up, and no primary.
      await signIn(page, ANA, ROLES_PATH);
      for (const [width, height] of widths) {
        await page.setViewportSize({ width, height });
        const response = await page.goto(`${APP_ORIGIN}${ROLES_PATH}`);
        expect(response?.status()).toBe(200);
        await review(page, 'roles-step-up', width, 0);
      }

      await page.setViewportSize({ width: WIDTHS[0][0], height: WIDTHS[0][1] });
      await page.goto(`${APP_ORIGIN}${ROLES_PATH}`);
      await stepUp(
        page,
        page.getByRole('link', { name: en['roles.stepUp.link'] }),
        ANA,
        ROLES_PATH,
      );

      for (const [width, height] of widths) {
        await page.setViewportSize({ width, height });
        const response = await page.goto(`${APP_ORIGIN}${ROLES_PATH}`);
        expect(response?.status()).toBe(200);
        await expect(grantForm(page)).toBeVisible();
        // The seed holds more than one role that waits for its person's second factor.
        await expect(page.locator('.ro-waiting').first()).toHaveText(en['roles.state.waiting']);
        await review(page, 'roles', width, 1);

        // The history: the ended and the revoked beside the rest, each revoked one with who revoked it.
        const history = await page.goto(`${APP_ORIGIN}${ROLES_PATH}?all=1`);
        expect(history?.status()).toBe(200);
        await expect(page.getByRole('region', { name: en['roles.list.allTitle'] })).toBeVisible();
        await review(page, 'roles-history', width, 1);

        // A grant to an account that never signed in here: its address is invited, and the screen says so.
        await page.goto(`${APP_ORIGIN}${ROLES_PATH}`);
        expect(await grantEditor(page, LEE_EMAIL)).toBe(303);
        await expect(page.getByText(en['roles.done.invited'])).toBeVisible();
        await review(page, 'invited', width, 1);

        // A grant to an address the outbox does not take, posted from the screen as it is first drawn: 422,
        // the fault beside the email, in the line above, and the values kept, the email included.
        await page.goto(`${APP_ORIGIN}${ROLES_PATH}`);
        // The form's own check is set aside: the refusal read here is the server's.
        await grantForm(page)
          .locator('xpath=ancestor-or-self::form')
          .evaluate((form) => {
            (form as HTMLFormElement).noValidate = true;
          });
        expect(await grantEditor(page, NOT_MAILED)).toBe(422);
        const email = grantForm(page).getByLabel(en['roles.field.email'], { exact: true });
        await expect(email).toHaveValue(NOT_MAILED);
        await expect(email).toHaveAttribute('aria-invalid', 'true');
        await expect(email).toHaveAccessibleDescription(
          new RegExp(en['roles.fault.email'].replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'),
        );
        await expect(page.getByRole('alert')).toContainText(en['roles.refused.invalid']);
        await review(page, 'refused-address', width, 1);

        // A grant of a role Sam already waits for: 409, its sentence above the screen.
        await page.goto(`${APP_ORIGIN}${ROLES_PATH}`);
        expect(await grantEditor(page, SAM_EMAIL)).toBe(409);
        await expect(page.getByRole('alert')).toHaveText(en['roles.refused.alreadyHeld']);
        await review(page, 'refused-held', width, 1);

        // The second-factor page read after a step-up: nothing of Ana's waits, and it leads on to the
        // door, which opens Today (docs/slices/P1-23.md, section 2).
        const factorPage = await page.goto(`${APP_ORIGIN}${SECOND_FACTOR_PATH}`);
        expect(factorPage?.status()).toBe(200);
        await expect(page.getByText(en['account.secondFactor.done'])).toBeVisible();
        await expect(page.getByText(en['account.secondFactor.none'])).toBeVisible();
        await expect(
          page.getByRole('link', { name: en['account.secondFactor.goOn'] }),
        ).toHaveAttribute('href', '/');
        await review(page, 'second-factor-done', width, 1);
      }
      expect(blockedRequests).toEqual([]);
    });
  }

  test('the second-factor page of a person whose role waits, at the review widths', async ({
    page,
    request,
    blockedRequests,
  }, testInfo) => {
    await mkdir(SHOTS_DIR, { recursive: true });
    await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.waiting));
    await unenrol(request, SAM);
    await accountChanged(request, SAM);
    await waitingEditor();

    await signIn(page, SAM, SECOND_FACTOR_PATH);
    for (const [width, height] of WIDTHS) {
      await page.setViewportSize({ width, height });
      const response = await page.goto(`${APP_ORIGIN}${SECOND_FACTOR_PATH}`);
      expect(response?.status()).toBe(200);
      const waiting = page.getByRole('list', { name: en['account.secondFactor.waiting.title'] });
      await expect(waiting.getByRole('listitem')).toHaveCount(1);
      await expect(waiting.getByRole('listitem')).toContainText(en['roles.role.editor']);
      // The step is a page of its own under the person's settings (docs/slices/P1-23.md, section 5.1).
      await expect(page.locator('a.pn-back')).toHaveAttribute('href', '/me');
      await expect(
        page.getByRole('link', { name: en['account.secondFactor.action'] }),
      ).toHaveAttribute('href', `/auth/step-up?returnTo=${encodeURIComponent(SECOND_FACTOR_PATH)}`);
      await review(page, 'second-factor-waiting', width, 1);
    }
    // The way to the step-up is reached with the keyboard.
    await keyTo(page, page.getByRole('link', { name: en['account.secondFactor.action'] }));
    expect(blockedRequests).toEqual([]);
  });

  test('a waiting mark in Romanian and in Spanish wraps within its card at 375 and 390 (ruling 36)', async ({
    page,
    request,
    blockedRequests,
  }, testInfo) => {
    await mkdir(SHOTS_DIR, { recursive: true });
    await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.marks));
    await enrol(request, ANA);
    const id = await waitingEditor();

    // An ordinary sign-in draws the list as a step-up does; only the forms wait for the step-up.
    await signIn(page, ANA, ROLES_PATH);
    for (const [locale, messages] of [
      ['ro', ro],
      ['es', es],
    ] as const) {
      for (const [width, height] of WIDTHS.slice(0, 2)) {
        const at = `the waiting mark in ${locale} at ${String(width)}`;
        await page.setViewportSize({ width, height });
        const response = await page.goto(`${APP_ORIGIN}${ROLES_PATH}?lang=${locale}`);
        expect(response?.status(), at).toBe(200);
        await expect(page.locator('html'), at).toHaveAttribute('lang', locale);
        const mark = assignment(page, id).locator('.ro-waiting');
        await expect(mark, at).toHaveText(messages['roles.state.waiting']);
        // The mark, its item and its card each within the one that holds it, and none wider than itself.
        const sizes = await mark.evaluate((element) => {
          const card = element.closest('.pk-card');
          const item = element.closest('li');
          if (card === null || item === null) return undefined;
          const box = (node: Element): { left: number; right: number } => {
            const rect = node.getBoundingClientRect();
            return { left: rect.left, right: rect.right };
          };
          const spill = (node: Element): number => node.scrollWidth - node.clientWidth;
          return {
            mark: box(element),
            item: box(item),
            card: box(card),
            spills: [spill(element), spill(item), spill(card)],
          };
        });
        expect(sizes, `${at}: the mark lies in an item of a card`).toBeDefined();
        if (sizes === undefined) continue;
        expect(sizes.mark.left, `${at}: its left edge`).toBeGreaterThanOrEqual(sizes.item.left);
        expect(sizes.mark.right, `${at}: its right edge in the item`).toBeLessThanOrEqual(
          sizes.item.right,
        );
        expect(sizes.mark.right, `${at}: its right edge in the card`).toBeLessThanOrEqual(
          sizes.card.right,
        );
        expect(sizes.card.right, `${at}: the card in the page`).toBeLessThanOrEqual(width);
        for (const spill of sizes.spills)
          expect(spill, `${at}: nothing spills`).toBeLessThanOrEqual(0);
        await review(page, `roles-waiting-${locale}`, width, 0);
      }
    }
    expect(blockedRequests).toEqual([]);
  });
});
