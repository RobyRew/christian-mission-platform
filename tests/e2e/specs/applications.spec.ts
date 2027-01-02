import type { APIRequestContext, Page, TestInfo } from '@playwright/test';

import { SEED_APPLICATIONS, SEED_PEOPLE } from '@platform/db/seed/data';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { a11yViolations } from '../support/a11y.ts';
import { setFactorEntries } from '../support/fake-factors.ts';
import { expect, test } from '../support/fixtures.ts';
import { withHomeAdmin } from '../support/home-fixture.ts';
import {
  APP_ORIGIN,
  clientHeaders,
  FACTORS_ORIGIN,
  FAKE_IDP,
  HOME_TAG,
} from '../support/servers.ts';
import {
  endProviderSessions,
  expectNoScript,
  keyTo,
  openRow,
  signIn,
  submit,
  typeInto,
} from '../support/staff-browser.ts';

// docs/slices/P1-13.md (decisions 10 and 28), P1-S4 and docs/slices/P1-22.md, 3.4: what staff do with the list of
// people in a browser. The rows ticked and the one change made for them, where Enter on a tick must change nothing but
// opens the sheet that asks for a status; the sheet that narrows the list, on a phone and while the screen widens; the
// status of a row on a phone; what the bar of the ticked rows draws on a small desk; the title with a long word and with
// large text; an address of the list from before; and a list saved, opened, renamed and removed. And
// 3.1 of the same: an answer given on a record, which asks first in a sheet over it, and is taken back with its email.
// Signed in as Ana, the System Admin of the seed.
//
// Tagged `@home`: the tests write the home database, in the invocation of one worker. Noah's application of
// the seed, on the waiting list, is the one moved, and is put back after each test with what the move wrote;
// a saved view of these tests is told by its name.

const ANA = (() => {
  const found = FAKE_IDP.users.find((user) => user.id === 'user-ana');
  if (found === undefined) throw new Error('No stand-in account for Ana');
  return found;
})();

/** Noah's application, on the waiting list. */
const NOAH = (() => {
  const person = SEED_PEOPLE.find((each) => each.givenName === 'Noah');
  const found = SEED_APPLICATIONS.find((each) => each.personId === person?.id);
  if (found?.status !== 'waitlisted') throw new Error('The seed has no Noah on its waiting list');
  return found;
})();

const PEOPLE = '/people';
const EVERYONE = '/everyone';
/** The list where it stood before (docs/slices/P1-23.md, section 4). */
const BEFORE = '/admin/applications';
const WAITING = `${PEOPLE}?status=waitlisted`;
const VIEW_NAME = 'Example: the applications browser test';

const CLIENT = {
  ticks: 221,
  sheet: 223,
  views: 225,
  answer: 227,
  before: 229,
  everyone: 231,
  title: 188,
  desk: 192,
} as const;

async function asAna(
  page: Page,
  request: APIRequestContext,
  testInfo: TestInfo,
  a: { client: number; path: string },
): Promise<void> {
  await page.context().setExtraHTTPHeaders(clientHeaders(a.client + testInfo.retry));
  await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, [
    { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
  ]);
  await signIn(page, ANA, a.path);
}

interface Stored {
  status: string;
  version: number;
  emails: number;
}

/** Noah's application as it is stored, and how many emails of a status wait or went to anyone. */
async function stored(): Promise<Stored> {
  return withHomeAdmin(async (client) => {
    const { rows } = await client.query<Stored>(
      `select status, version,
              (select count(*)::integer from email_outbox
                where kind like 'application.%' and state <> 'recalled') as emails
         from application where id = $1`,
      [NOAH.id],
    );
    const [row] = rows;
    if (row === undefined) throw new Error('Noah’s application is gone');
    return row;
  });
}

/** Puts Noah's application back as the seed wrote it, and takes the views of these tests away. */
async function putBack(): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query('begin');
    await client.query('alter table application disable trigger user');
    await client.query('alter table application_event disable trigger user');
    await client.query('delete from application_undo where application_id = $1', [NOAH.id]);
    // The lines of its history the tests wrote, and the emails they name.
    await client.query(
      `with gone as (
         delete from application_event where application_id = $1
            and (kind = 'undone' or (from_status = 'waitlisted' and to_status in ('in_review', 'declined')))
         returning outbox_id)
       delete from email_outbox where id in (select outbox_id from gone)`,
      [NOAH.id],
    );
    await client.query('update application set status = $2, version = $3 where id = $1', [
      NOAH.id,
      NOAH.status,
      NOAH.version,
    ]);
    await client.query('alter table application_event enable trigger user');
    await client.query('alter table application enable trigger user');
    await client.query('delete from saved_view where name like $1', [`${VIEW_NAME}%`]);
    await client.query('commit');
  });
}

test.describe(`the list of people (applications) ${HOME_TAG}`, () => {
  test.afterEach(async ({ request }) => {
    await putBack();
    await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, []);
    await endProviderSessions(request);
  });

  test('Enter on a ticked row changes nothing and asks for a status; the button of one moves the row, without an email', async ({
    page,
    request,
    blockedRequests,
  }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await asAna(page, request, testInfo, { client: CLIENT.ticks, path: WAITING });
    const before = await stored();

    const tick = page.locator('[data-pick-row] input[name="item"]').first();
    const bar = page.locator('[data-pick-bar]');
    await expect(bar).toBeHidden();
    await keyTo(page, tick);
    await page.keyboard.press('Space');
    await expect(tick).toBeChecked();
    await expect(bar).toBeVisible();
    const asked = await submit(page, tick);
    expect(asked.status()).toBe(200);
    expect(await stored()).toEqual(before);

    // The list again, with the same row ticked, and the sheet of the statuses over it.
    await expect(tick).toBeChecked();
    const sheet = page.getByRole('dialog', { name: en['applications.selection.change'] });
    await expect(sheet).toBeVisible();
    expect(await a11yViolations(page)).toEqual([]);
    const email = sheet.getByRole('checkbox', { name: en['applications.selection.email'] });
    await expect(email).toBeChecked();
    await keyTo(page, email);
    await page.keyboard.press('Space');
    const answer = await submit(
      page,
      sheet.getByRole('button', { name: en['applications.status.in_review'], exact: true }),
    );
    expect(answer.status()).toBe(303);
    const after = await stored();
    expect(after).toMatchObject({ status: 'in_review', emails: before.emails });
    expect(after.version).toBeGreaterThan(before.version);
    expect(blockedRequests).toEqual([]);
  });

  test('on a phone the status of a row takes a finger, and the sheet that narrows stays one when the screen widens', async ({
    page,
    request,
    blockedRequests,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await asAna(page, request, testInfo, { client: CLIENT.sheet, path: WAITING });

    // With a row ticked the page ends over the bar at its foot, on however many lines the bar stands.
    const last = page.locator('[data-pick-row]').last();
    await last.locator('input[name="item"]').check();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => {
        scrollTo(0, document.documentElement.scrollHeight);
      });
      const row = await last.boundingBox();
      const bar = await page.locator('[data-pick-bar]').boundingBox();
      expect((row?.y ?? 0) + (row?.height ?? 0)).toBeLessThanOrEqual(bar?.y ?? 0);
    }
    await last.locator('input[name="item"]').uncheck();
    await page.setViewportSize({ width: 390, height: 844 });

    const status = page.locator('.ap-status-open').first();
    const size = await status.boundingBox();
    expect(size?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(size?.width ?? 0).toBeGreaterThanOrEqual(44);

    const sheet = page.getByRole('dialog', { name: en['applications.list.filter'] });
    await expect(sheet).toBeHidden();
    await page
      .getByRole('main')
      .getByRole('button', { name: en['applications.list.filter'] })
      .click();
    await expect(sheet).toBeVisible();
    expect(await a11yViolations(page)).toEqual([]);

    await page.setViewportSize({ width: 1024, height: 768 });
    const close = sheet.getByRole('button', { name: en['panel.close'] });
    await expect(close).toBeVisible();
    await close.click();
    await expect(sheet).toBeHidden();
    // The list under it takes a click.
    await page.locator('.ap-person-name a').first().click();
    await expect(page).toHaveURL((url) => /^\/people\/[0-9a-f-]{36}$/.test(url.pathname));
    expect(blockedRequests).toEqual([]);
  });

  test('on a small desk the bar has its own buttons alone, and its list of acts opens over the button', async ({
    page,
    request,
    blockedRequests,
  }, testInfo) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await asAna(page, request, testInfo, { client: CLIENT.desk, path: WAITING });
    await page.locator('[data-pick-row] input[name="item"]').first().check();
    const bar = page.locator('[data-pick-bar]');
    await expect(bar).toBeVisible();
    // The status line of a phone has two buttons of its own, which a desk has at the end of its title.
    for (const hand of await page.locator('.ap-foot .ap-hand').all())
      await expect(hand).toBeHidden();

    const more = bar.locator('button[popovertarget="ap-acts"]');
    await more.click();
    const acts = page.locator('#ap-acts');
    await expect(acts).toBeVisible();
    const [list, button] = [await acts.boundingBox(), await more.boundingBox()];
    if (list === null || button === null) throw new Error('The acts or their button have no place');
    expect(list.y + list.height).toBeLessThanOrEqual(button.y);
    expect(button.y - (list.y + list.height)).toBeLessThanOrEqual(24);
    expect(Math.abs(list.x + list.width - (button.x + button.width))).toBeLessThanOrEqual(2);
    expect(blockedRequests).toEqual([]);
  });

  test('a title of one long word breaks, and an ordinary word stands whole with the text at 200%', async ({
    page,
    request,
    blockedRequests,
  }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await asAna(page, request, testInfo, { client: CLIENT.title, path: WAITING });
    // Set by a script: the policy of the page takes no style sheet of a test.
    await page.evaluate(() => {
      document.documentElement.style.setProperty('font-size', '200%', 'important');
    });
    const title = page.getByRole('heading', { level: 1 });
    /** On how many lines the title stands, and whether the page has to be moved sideways. */
    const drawn = (text: string) =>
      title.evaluate((heading, word) => {
        heading.textContent = word;
        const range = document.createRange();
        range.selectNodeContents(heading);
        return {
          lines: new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size,
          sideways: document.documentElement.scrollWidth > window.innerWidth,
        };
      }, text);
    // The letters of the device, and those of the devices that have none of Apple's, which are wider.
    // Measured before its file came, a word would stand in the letters of the machine.
    await page.evaluate(() => document.fonts.load("760 28px 'Inter Variable'"));
    for (const letters of ['', "'Inter Variable'"]) {
      await title.evaluate((heading, family) => {
        heading.style.setProperty('font-family', family, 'important');
      }, letters);
      for (const width of [320, 390, 1024, 1440]) {
        const at = `${letters}, ${String(width)}`;
        await page.setViewportSize({ width, height: 844 });
        expect(await drawn('Responsabilidades'), at).toEqual({ lines: 1, sideways: false });
        const long = await drawn('Exemplificare'.repeat(7));
        expect(long.lines, at).toBeGreaterThan(1);
        expect(long.sideways, at).toBe(false);
      }
    }
    expect(blockedRequests).toEqual([]);
  });

  test('an address of the list from before leads on to the same people', async ({
    page,
    request,
    blockedRequests,
  }, testInfo) => {
    await asAna(page, request, testInfo, { client: CLIENT.before, path: WAITING });
    const narrowed = await page.goto(`${APP_ORIGIN}${BEFORE}?status=waitlisted&sort=-age`);
    expect(narrowed?.status()).toBe(200);
    // It named no season, and was of every season.
    await expect(page).toHaveURL(`${APP_ORIGIN}${PEOPLE}?season=all&status=waitlisted&sort=-age`);
    await expect(page.locator('.ap-name a')).toHaveCount(1);
    await page.goto(`${APP_ORIGIN}${BEFORE}`);
    await expect(page).toHaveURL(`${APP_ORIGIN}${PEOPLE}`);
    expect(blockedRequests).toEqual([]);
  });

  test('All people stand a person to a line at a desk, with the years between the name and the team', async ({
    page,
    request,
    blockedRequests,
  }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await asAna(page, request, testInfo, { client: CLIENT.everyone, path: EVERYONE });
    const rows = page.getByRole('row').filter({ has: page.getByRole('cell') });
    await expect(rows.first()).toBeVisible();
    for (const row of await rows.all()) {
      const box = await row.boundingBox();
      expect(box?.height ?? 0).toBeLessThan(100);
    }
    const cells = await rows
      .first()
      .getByRole('cell')
      .evaluateAll((all) =>
        all
          .filter((cell) => cell.getClientRects().length > 0)
          .map((cell) => Math.round(cell.getBoundingClientRect().left)),
      );
    expect(cells.length).toBeGreaterThan(3);
    expect(cells).toEqual([...new Set(cells)].sort((one, other) => one - other));

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(rows.first()).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0);
    expect(blockedRequests).toEqual([]);
  });

  test('a list is saved under a name, opened, renamed and removed in the sheet that narrows', async ({
    page,
    request,
    blockedRequests,
  }, testInfo) => {
    await asAna(page, request, testInfo, { client: CLIENT.views, path: `${WAITING}&narrow=1` });
    const sheet = page.getByRole('dialog', { name: en['applications.list.filter'] });
    await expect(sheet).toBeVisible();
    const keep = sheet.locator('details', {
      has: page.locator('summary', { hasText: en['applications.list.saveView'] }),
    });
    const mine = sheet.locator('details', {
      has: page.locator('summary', { hasText: en['savedViews.mine.title'] }),
    });
    const names = sheet.getByRole('navigation', { name: en['panel.page.views'] });

    await openRow(page, keep);
    await typeInto(page, keep.locator('input[name="name"]'), VIEW_NAME);
    const saved = await submit(
      page,
      keep.getByRole('button', { name: en['savedViews.button.save'], exact: true }),
    );
    expect(saved.status()).toBe(303);
    await expect(names.getByRole('link', { name: VIEW_NAME, exact: true })).toHaveCount(1);
    expect(await a11yViolations(page)).toEqual([]);

    // Opened from another list, it is the one with the filter it was saved with.
    await page.goto(`${APP_ORIGIN}${PEOPLE}?narrow=1`);
    await names.getByRole('link', { name: VIEW_NAME, exact: true }).click();
    await expect(page).toHaveURL(
      (url) => url.pathname === PEOPLE && url.searchParams.get('status') === 'waitlisted',
    );
    await expect(page.locator('.ap-person-name a')).toHaveCount(1);

    await page.goto(`${APP_ORIGIN}${PEOPLE}?narrow=1`);
    await openRow(page, mine);
    const own = mine.locator('li', { has: page.locator(`input[value="${VIEW_NAME}"]`) });
    await typeInto(page, own.locator('input[name="name"]'), `${VIEW_NAME}, renamed`);
    const renamed = await submit(
      page,
      own.getByRole('button', { name: en['savedViews.button.change'], exact: true }),
    );
    expect(renamed.status()).toBe(303);
    await expect(
      names.getByRole('link', { name: `${VIEW_NAME}, renamed`, exact: true }),
    ).toHaveCount(1);

    await openRow(page, mine);
    const again = mine.locator('li', { has: page.locator(`input[value="${VIEW_NAME}, renamed"]`) });
    const removed = await submit(
      page,
      again.getByRole('button', { name: en['savedViews.button.remove'], exact: true }),
    );
    expect(removed.status()).toBe(303);
    await expect(sheet.getByText(VIEW_NAME)).toHaveCount(0);
    expect(blockedRequests).toEqual([]);
  });

  test('declining asks in a sheet over the record, Escape goes back, and the answer is taken back with its email', async ({
    page,
    request,
    blockedRequests,
  }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await asAna(page, request, testInfo, {
      client: CLIENT.answer,
      path: `${PEOPLE}/${NOAH.id}?status=waitlisted`,
    });
    await expectNoScript(page);
    const before = await stored();
    const strip = page.locator('#ap-answer');
    const decline = strip.getByRole('button', { name: en['applications.move.decline'] });

    // Enter on the box of the email presses none of the answers.
    const posts: string[] = [];
    page.on('request', (sent) => {
      if (sent.method() === 'POST') posts.push(sent.url());
    });
    await keyTo(page, strip.getByRole('checkbox'));
    await page.keyboard.press('Enter');
    // Long enough for a post to leave.
    await page.waitForTimeout(500);
    expect(posts).toEqual([]);

    // The first press asks. The sheet takes the focus on its title, and keeps Tab inside.
    expect((await submit(page, decline)).status()).toBe(200);
    const title = en['applications.ask.one.declined'].replace('{name}', 'Noah Example');
    const sheet = page.getByRole('dialog', { name: title });
    await expect(sheet.getByRole('heading', { name: title })).toBeFocused();
    expect(await a11yViolations(page)).toEqual([]);
    expect(await stored()).toEqual(before);

    // Escape goes back to the record, with the focus on the button it was asked from.
    await Promise.all([page.waitForEvent('load'), page.keyboard.press('Escape')]);
    await expect(sheet).toHaveCount(0);
    await expect(decline).toBeFocused();
    expect(await stored()).toEqual(before);

    // Answered: nobody else is on the waiting list, so the record stays open, with the line and its Undo.
    await submit(page, decline);
    const answered = await submit(
      page,
      sheet.getByRole('button', { name: en['applications.move.decline'], exact: true }),
    );
    expect(answered.status()).toBe(303);
    expect(await stored()).toMatchObject({ status: 'declined', emails: before.emails + 1 });
    const line = page.locator('#done-line');
    await expect(line).toContainText(en['applications.changed.declined'].replace('{name}', 'Noah'));
    await expect(line).toContainText(en['applications.changed.last']);
    await expect(strip).toHaveCount(0);

    // Taken back within the 30 seconds: the application as it was, and no email of it left to go.
    const undone = await submit(
      page,
      page.getByRole('button', { name: en['panel.undo'], exact: true }),
    );
    expect(undone.status()).toBe(303);
    await expect(page).toHaveURL((url) => url.searchParams.get('done') === 'undone');
    await expect(line).toContainText(en['applications.undo.done']);
    await expect(strip).toHaveCount(1);
    expect(await stored()).toMatchObject({ status: before.status, emails: before.emails });
    expect(blockedRequests).toEqual([]);
  });
});
