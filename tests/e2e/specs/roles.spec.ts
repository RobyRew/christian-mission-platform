import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { APIRequestContext, Locator, Page, TestInfo } from '@playwright/test';

import { SEED_PEOPLE } from '@platform/db/seed/data';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { es } from '../../../packages/i18n/src/messages/es.ts';
import { ro } from '../../../packages/i18n/src/messages/ro.ts';
import {
  ACCESS_PATH,
  confirmIt,
  giveEditor,
  giveForm,
  openGive,
  pressGive,
} from '../support/access.ts';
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
  endProviderSessions,
  enterDate,
  expectNoScript,
  follow,
  keyTo,
  signIn,
  submit,
} from '../support/staff-browser.ts';

// docs/slices/P1-02.md, part 2, acceptance test 26, on Access (docs/slices/P1-23.md, section 5): in WebKit on a phone,
// with script turned off in the browser and every control reached and pressed with the keyboard, a System Admin without
// a recent sign-in gives an Editor's role by email and is asked for her second step; after it (a new authentication with
// a second factor at the stand-in, rulings 13 to 15) the sheet holds what she typed, and nothing was given before she
// presses the button again. She sees the role in the list, gives it a last day and takes it back, and "Ended roles" and
// the record of changes hold who did each; a role given to an account without a second factor says that its second step
// is missing. The second (in two halves, by width) and the third draw Access, a refused form and the second-factor page
// at the review widths of docs/plan/05-design.md §10 and check what a page can be measured for; with `ROLES_SHOTS` set
// they also save a picture of each for the design pass (gate 8). The fourth draws a missing second step in Romanian and
// in Spanish at the two narrowest widths, and reads that it stays within its row (ruling 36 after the review of part 2).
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

/** The row of whoever holds the assignment `id`, by the link of the role to its sheet. */
function row(page: Page, id: string): Locator {
  return page.locator('li.ro-person').filter({ has: page.locator(`a[href*="open=${id}"]`) });
}

/** The sheet of the assignment `id`, opened from its row with the keyboard. */
async function openSheet(page: Page, id: string): Promise<Locator> {
  await follow(page, row(page, id).locator(`a[href*="open=${id}"]`), ACCESS_PATH);
  const sheet = page.locator(`[id="assignment-${id}"]`);
  await expect(sheet).toBeVisible();
  return sheet;
}

/** The value of one fact of a sheet, by the name of the fact (`access.fact.*`). */
function fact(sheet: Locator, term: string): Locator {
  return sheet
    .locator('dl > div')
    .filter({ has: sheet.page().locator('dt', { hasText: term }) })
    .locator('dd');
}

/** How many assignments of these tests are in force. */
async function standing(): Promise<number> {
  return withHomeAdmin(async (client) => {
    const { rows } = await client.query<{ count: number }>(
      `select count(*)::integer as count from role_assignment where reason = $1 and revoked_at is null`,
      [MARK],
    );
    return rows[0]?.count ?? 0;
  });
}

/** The id of the assignment a post that succeeded came back with (`?id=`). */
function doneId(page: Page): string {
  const id = new URL(page.url()).searchParams.get('id');
  if (id === null) throw new Error('The answer of the post named no assignment');
  return id;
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

/** From this width on the frame draws the actions of the title's line 40 pixels high (layouts/one.css, 80rem). */
const DESK = 1280;

/**
 * Checks what a drawn screen can be measured for (05-design.md §9, items 1 and 9, as P1-01 ruling 48 and
 * P1-04 ruling 37 apply them): nothing wider than the viewport, `primaries` primary buttons in `main`, or in the sheet
 * that stands over it, and every button, select and link drawn as a button at least 44 pixels high; and saves its
 * picture when `ROLES_SHOTS` is set. A page without a sheet holds no script; a sheet has its own, which opens it as a
 * modal one, and is read here without it.
 */
async function review(page: Page, screen: string, width: number, primaries: number): Promise<void> {
  const at = `${screen} at ${String(width)}`;
  const sheet = page.locator('main dialog[open]');
  const over = (await sheet.count()) > 0;
  if (!over) await expectNoScript(page);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, at).toBeLessThanOrEqual(0);
  await expect(
    (over ? sheet.last() : page.locator('main')).locator('.rw-btn--primary'),
    `the primaries of ${at}`,
  ).toHaveCount(primaries);
  // The controls drawn at this width: the frame of the panel keeps others in `main` for other widths, and a question
  // begins with a button that is neither seen nor reached (components/panel/Question.astro).
  const controls = await page
    .locator('main :is(button, select, .se-button):not(.pn-hidden)')
    .filter({ visible: true })
    .evaluateAll((elements) =>
      elements.map((element) => ({
        height: element.getBoundingClientRect().height,
        inTitle: element.closest('.pn-actions') !== null,
      })),
    );
  for (const { height, inTitle } of controls) {
    const least = inTitle && width >= DESK ? 40 : 44;
    expect(height, `a control of ${at}`).toBeGreaterThanOrEqual(least);
  }
  if (process.env['ROLES_SHOTS'] !== undefined) {
    await page.screenshot({ path: `${SHOTS_DIR}${screen}-${String(width)}.png`, fullPage: true });
  }
}

test.describe(`Access (roles) ${HOME_TAG}`, () => {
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

  test('a System Admin gives an Editor by email through the second step, ends it and takes it back, reads what is over, and a role without a second factor says so', async ({
    page,
    request,
    blockedRequests,
  }, testInfo) => {
    await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.flow));
    await enrol(request, ANA);
    await enrol(request, SAM);

    // An ordinary sign-in is not recent: the list and its sheets are drawn all the same.
    await signIn(page, ANA, ACCESS_PATH);
    await expect(
      page.getByRole('heading', { level: 1, name: en['panel.section.access'] }),
    ).toBeVisible();
    await expectNoScript(page);
    await expect(page.getByRole('region', { name: en['access.office'] })).toBeVisible();
    await follow(
      page,
      page.getByRole('link', { name: en['access.give'], exact: true }),
      ACCESS_PATH,
    );

    // The post asks for the second step, and has given nothing; what was typed comes back with the step.
    expect(await giveEditor(page, SAM_EMAIL, MARK)).toBe(403);
    expect(await standing()).toBe(0);
    await confirmIt(page, ANA, SAM_EMAIL);
    expect(await standing()).toBe(0);

    // The same form, pressed again: Sam's account has a second factor, so the role is active.
    expect((await pressGive(page)).status()).toBe(303);
    await expect(page).toHaveURL((url) => url.pathname === ACCESS_PATH);
    expect(new URL(page.url()).searchParams.get('done')).toBe('grant');
    expect(page.url()).not.toContain(encodeURIComponent(SAM_EMAIL));
    expect(page.url()).not.toContain(SAM_EMAIL);
    await expect(page.getByRole('status')).toHaveText(en['roles.done.grant']);
    await expectNoScript(page);
    const granted = doneId(page);
    await expect(row(page, granted)).toHaveCount(1);
    await expect(row(page, granted)).toContainText('Sam Example');
    await expect(row(page, granted)).toContainText(en['roles.role.editor']);
    await expect(row(page, granted)).toContainText(en['access.second.on']);
    let sheet = await openSheet(page, granted);
    await expect(fact(sheet, en['access.role'])).toContainText(en['roles.role.editor']);
    await expect(fact(sheet, en['access.fact.by'])).toContainText('Ana Example');
    await expect(fact(sheet, en['access.fact.reason'])).toHaveText(MARK);

    // The last day, in UTC for the organisation (ruling 19).
    const last = dayAhead(30);
    const lastDay = en['access.lastDay.optional'];
    await enterDate(page, sheet.getByLabel(lastDay, { exact: true }), last.iso);
    const ended = await submit(page, sheet.getByRole('button', { name: en['access.saveDay'] }));
    expect(ended.status()).toBe(303);
    expect(new URL(page.url()).searchParams.get('done')).toBe('end');
    expect(doneId(page)).toBe(granted);
    await expect(page.getByRole('status')).toHaveText(en['roles.done.end']);
    await expect(row(page, granted)).toContainText(en['access.until'].replace('{day}', last.text));

    // Taken back: the role leaves the list.
    sheet = await openSheet(page, granted);
    await expect(sheet.getByLabel(lastDay, { exact: true })).toHaveValue(last.iso);
    const revoked = await submit(page, sheet.getByRole('button', { name: en['access.takeBack'] }));
    expect(revoked.status()).toBe(303);
    expect(new URL(page.url()).searchParams.get('done')).toBe('revoke');
    await expect(page.getByRole('status')).toHaveText(en['roles.done.revoke']);
    await expect(row(page, granted)).toHaveCount(0);

    // What is over: the role with who took it back, and nothing to change; and the three changes in the record, each
    // by Ana.
    await follow(
      page,
      page.getByRole('link', { name: en['access.past'], exact: true }),
      ACCESS_PATH,
    );
    expect(new URL(page.url()).searchParams.get('all')).toBe('1');
    await expectNoScript(page);
    const over = page
      .getByRole('region', { name: en['access.past'] })
      .locator('li.ro-person--over')
      .filter({ hasText: 'Sam Example' })
      .first();
    await expect(over).toContainText(en['roles.role.editor']);
    await expect(over).toContainText(
      en['access.past.taken'].replace('{name}', 'Ana Example').replace('{day}', dayAhead(0).text),
    );
    await expect(over.locator('a, form')).toHaveCount(0);
    expect(await auditOf(granted)).toEqual([
      { action: 'role_assignment.grant', actor: ANA_PERSON },
      { action: 'role_assignment.change_end', actor: ANA_PERSON },
      { action: 'role_assignment.revoke', actor: ANA_PERSON },
    ]);

    // A role given to the same account once it has no second factor waits, and the list says what is missing.
    await unenrol(request, SAM);
    await openGive(page);
    expect(await giveEditor(page, SAM_EMAIL, MARK)).toBe(303);
    expect(new URL(page.url()).searchParams.get('done')).toBe('grantWaiting');
    await expect(page.getByRole('status')).toHaveText(en['roles.done.grantWaiting']);
    const waiting = doneId(page);
    await expect(row(page, waiting)).toContainText(en['roles.role.editor']);
    await expect(row(page, waiting).locator('.ro-second--missing')).toContainText(
      en['access.second.missing'],
    );
    await expectNoScript(page);

    // Taken back from its sheet, so that the run leaves no role behind.
    sheet = await openSheet(page, waiting);
    const cleared = await submit(page, sheet.getByRole('button', { name: en['access.takeBack'] }));
    expect(cleared.status()).toBe(303);
    expect(blockedRequests).toEqual([]);
  });

  for (const { name, client, widths } of HALVES) {
    test(`Access, a refused form and the second-factor page at the review widths ${name}`, async ({
      page,
      request,
      blockedRequests,
    }, testInfo) => {
      await mkdir(SHOTS_DIR, { recursive: true });
      await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT[client]));
      await enrol(request, ANA);
      await waitingEditor();

      // Without a recent sign-in: the list, the sheet, and the question of the second step over the refused form.
      await signIn(page, ANA, ACCESS_PATH);
      for (const [width, height] of widths) {
        await page.setViewportSize({ width, height });
        const response = await page.goto(`${APP_ORIGIN}${ACCESS_PATH}`);
        expect(response?.status()).toBe(200);
        // The seed holds more than one role that waits for its person's second factor.
        await expect(page.locator('.ro-second--missing').first()).toContainText(
          en['access.second.missing'],
        );
        await review(page, 'access', width, 1);
        await openGive(page);
        await review(page, 'give-access', width, 1);
        expect(await giveEditor(page, LEE_EMAIL, MARK)).toBe(403);
        const question = page.getByRole('dialog', { name: en['secondStep.title'] });
        await expect(question).toBeVisible();
        await expect(question.locator('.rw-btn--primary')).toHaveCount(1);
      }

      await confirmIt(page, ANA, LEE_EMAIL);

      for (const [width, height] of widths) {
        await page.setViewportSize({ width, height });

        // What is over, beside the rest, each role that was taken back with who did.
        const over = await page.goto(`${APP_ORIGIN}${ACCESS_PATH}?all=1`);
        expect(over?.status()).toBe(200);
        await expect(page.getByRole('region', { name: en['access.past'] })).toBeVisible();
        await review(page, 'ended-roles', width, 1);

        // A role for an account that never signed in here: its address is invited, and the screen says so.
        await openGive(page);
        expect(await giveEditor(page, LEE_EMAIL, MARK)).toBe(303);
        await expect(page.getByText(en['roles.done.invited'])).toBeVisible();
        await review(page, 'invited', width, 1);

        // An address the outbox does not take, posted from the sheet as it is first drawn: 422, the fault beside the
        // email, in the line above, and the values kept, the email included.
        await openGive(page);
        // The form's own check is set aside: the refusal read here is the server's.
        await giveForm(page)
          .locator('xpath=ancestor-or-self::form')
          .evaluate((form) => {
            (form as HTMLFormElement).noValidate = true;
          });
        expect(await giveEditor(page, NOT_MAILED, MARK)).toBe(422);
        const email = giveForm(page).getByLabel(en['roles.field.email'], { exact: true });
        await expect(email).toHaveValue(NOT_MAILED);
        await expect(email).toHaveAttribute('aria-invalid', 'true');
        await expect(email).toHaveAccessibleDescription(
          new RegExp(en['roles.fault.email'].replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'),
        );
        await expect(page.getByRole('alert')).toContainText(en['roles.refused.invalid']);
        await review(page, 'refused-address', width, 1);

        // A role Sam already waits for: 409, its sentence in the sheet.
        await openGive(page);
        expect(await giveEditor(page, SAM_EMAIL, MARK)).toBe(409);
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

  test('a missing second step in Romanian and in Spanish stays within its row at 375 and 390 (ruling 36)', async ({
    page,
    request,
    blockedRequests,
  }, testInfo) => {
    await mkdir(SHOTS_DIR, { recursive: true });
    await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.marks));
    await enrol(request, ANA);
    const id = await waitingEditor();

    await signIn(page, ANA, ACCESS_PATH);
    for (const [locale, messages] of [
      ['ro', ro],
      ['es', es],
    ] as const) {
      for (const [width, height] of WIDTHS.slice(0, 2)) {
        const at = `the missing second step in ${locale} at ${String(width)}`;
        await page.setViewportSize({ width, height });
        const response = await page.goto(`${APP_ORIGIN}${ACCESS_PATH}?lang=${locale}`);
        expect(response?.status(), at).toBe(200);
        await expect(page.locator('html'), at).toHaveAttribute('lang', locale);
        const mark = row(page, id).locator('.ro-second--missing');
        await expect(mark, at).toContainText(messages['access.second.missing']);
        // The mark and its row each within the one that holds it, and neither wider than itself.
        const sizes = await mark.evaluate((element) => {
          const item = element.closest('li');
          const part = element.closest('section');
          if (item === null || part === null) return undefined;
          const box = (node: Element): { left: number; right: number } => {
            const rect = node.getBoundingClientRect();
            return { left: rect.left, right: rect.right };
          };
          const spill = (node: Element): number => node.scrollWidth - node.clientWidth;
          return {
            mark: box(element),
            item: box(item),
            part: box(part),
            spills: [spill(element), spill(item), spill(part)],
          };
        });
        expect(sizes, `${at}: the mark lies in a row of a part`).toBeDefined();
        if (sizes === undefined) continue;
        expect(sizes.mark.left, `${at}: its left edge`).toBeGreaterThanOrEqual(sizes.item.left);
        expect(sizes.mark.right, `${at}: its right edge in the row`).toBeLessThanOrEqual(
          sizes.item.right,
        );
        expect(sizes.item.right, `${at}: the row in its part`).toBeLessThanOrEqual(
          sizes.part.right,
        );
        expect(sizes.part.right, `${at}: the part in the page`).toBeLessThanOrEqual(width);
        for (const spill of sizes.spills)
          expect(spill, `${at}: nothing spills`).toBeLessThanOrEqual(0);
        await review(page, `second-step-missing-${locale}`, width, 1);
      }
    }
    expect(blockedRequests).toEqual([]);
  });
});
