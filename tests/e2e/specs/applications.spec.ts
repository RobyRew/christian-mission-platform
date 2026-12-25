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

// docs/slices/P1-13.md (decisions 10 and 28) and P1-S4: what staff do with the table of applications in a
// browser. The rows ticked and the one change made for them, where Enter on a tick must change nothing; the
// sheet of filters of a phone, open while the screen widens; and a view of the table saved, renamed and
// removed. And docs/slices/P1-22.md, 3.1: an answer given on a record, which asks first in a sheet over it, and is
// taken back with its email. Signed in as Ana, the System Admin of the seed.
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

const TABLE = '/admin/applications';
const VIEWS = '/admin/applications/views';
const WAITING = `${TABLE}?status=waitlisted`;
const VIEW_NAME = 'Example: the applications browser test';

const CLIENT = { ticks: 221, sheet: 223, views: 225, answer: 227 } as const;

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

test.describe(`the table of applications (applications) ${HOME_TAG}`, () => {
  test.afterEach(async ({ request }) => {
    await putBack();
    await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, []);
    await endProviderSessions(request);
  });

  test('Enter on a ticked row changes nothing; the menu and its button move the row, without an email', async ({
    page,
    request,
    blockedRequests,
  }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await asAna(page, request, testInfo, { client: CLIENT.ticks, path: WAITING });
    await expectNoScript(page);
    const before = await stored();

    const tick = page.locator('.ap-select input').first();
    await keyTo(page, tick);
    await page.keyboard.press('Space');
    await expect(tick).toBeChecked();
    const posts: string[] = [];
    page.on('request', (sent) => {
      if (sent.method() === 'POST') posts.push(sent.url());
    });
    await page.keyboard.press('Enter');
    // Long enough for a post to leave, which the menu without a status must have stopped.
    await page.waitForTimeout(500);
    expect(posts).toEqual([]);
    expect(await stored()).toEqual(before);
    await expect(tick).toBeChecked();

    const bar = page.locator('#ap-selection');
    const menu = bar.locator('select[name="to"]');
    await keyTo(page, bar.getByLabel(en['applications.selection.email']));
    await page.keyboard.press('Space');
    await keyTo(page, menu);
    await menu.selectOption('in_review');
    expect(await a11yViolations(page)).toEqual([]);
    const answer = await submit(
      page,
      bar.getByRole('button', { name: en['applications.selection.change'], exact: true }),
    );
    expect(answer.status()).toBe(303);
    const after = await stored();
    expect(after).toMatchObject({ status: 'in_review', emails: before.emails });
    expect(after.version).toBeGreaterThan(before.version);
    expect(blockedRequests).toEqual([]);
  });

  test('the sheet of filters of a phone keeps its button to close it when the screen widens', async ({
    page,
    request,
    blockedRequests,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await asAna(page, request, testInfo, { client: CLIENT.sheet, path: TABLE });
    const sheet = page.locator('main .pk-toolbar .pk-filters');
    await expect(sheet).toBeHidden();
    await page.locator('main .pk-toolbar-open').click();
    await expect(sheet).toBeVisible();

    await page.setViewportSize({ width: 1024, height: 768 });
    const close = sheet.getByRole('button', { name: en['panel.close'] });
    await expect(close).toBeVisible();
    // A sheet at the foot of the screen, not a row of controls over the list.
    const box = await sheet.boundingBox();
    expect(box === null ? 0 : Math.round(box.y + box.height)).toBe(768);
    await close.click();
    // Closed, the filters are a row of the page again, and the list under them takes a click.
    await expect(close).toBeHidden();
    await expect(sheet).toBeVisible();
    await page.locator('.ap-name a').first().click();
    await expect(page).toHaveURL((url) =>
      /^\/admin\/applications\/[0-9a-f-]{36}$/.test(url.pathname),
    );
    expect(blockedRequests).toEqual([]);
  });

  test('a view of the table is saved under a name, opened, renamed and removed', async ({
    page,
    request,
    blockedRequests,
  }, testInfo) => {
    await asAna(page, request, testInfo, {
      client: CLIENT.views,
      path: `${VIEWS}?status=waitlisted`,
    });
    await expectNoScript(page);
    await typeInto(page, page.locator('#view-name'), VIEW_NAME);
    const saved = await submit(
      page,
      page.getByRole('button', { name: en['savedViews.button.save'], exact: true }),
    );
    expect(saved.status()).toBe(303);
    const own = page.getByRole('region', { name: en['savedViews.mine.title'] });
    const row = own.getByRole('row').filter({ hasText: VIEW_NAME });
    await expect(row).toHaveCount(1);
    await expect(row.locator('.pk-badge')).toHaveText(en['savedViews.badge.private']);
    expect(await a11yViolations(page)).toEqual([]);

    // Opened, it is the table with the filter it was saved with.
    await row.getByRole('link', { name: VIEW_NAME }).click();
    await expect(page).toHaveURL(
      (url) => url.pathname === TABLE && url.searchParams.get('status') === 'waitlisted',
    );
    await expect(page.locator('.ap-name a')).toHaveCount(1);

    await page.goto(`${APP_ORIGIN}${VIEWS}`);
    await openRow(page, row.locator('details.sv-edit'));
    await typeInto(page, row.locator('input[name="name"]'), `${VIEW_NAME}, renamed`);
    const renamed = await submit(
      page,
      row.getByRole('button', { name: en['savedViews.button.change'], exact: true }),
    );
    expect(renamed.status()).toBe(303);
    await expect(row.getByRole('link')).toHaveText(`${VIEW_NAME}, renamed`);

    await openRow(page, row.locator('details.sv-edit'));
    const removed = await submit(
      page,
      row.getByRole('button', { name: en['savedViews.button.remove'], exact: true }),
    );
    expect(removed.status()).toBe(303);
    await expect(own.getByText(VIEW_NAME)).toHaveCount(0);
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
      path: `${TABLE}/${NOAH.id}?status=waitlisted`,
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
