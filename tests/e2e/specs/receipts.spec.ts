import { randomUUID } from 'node:crypto';

import type { Page } from '@playwright/test';

import { withContext } from '@platform/db/context';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { a11yViolations } from '../support/a11y.ts';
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
import { endProviderSessions, signIn, signInToToday } from '../support/staff-browser.ts';

// docs/slices/P3-02.md, "The reading service": a receipt is photographed, the form comes back at once, and what
// the service reads fills it while the person types, without touching what they typed. Signed in as Ana, the
// System Admin of the seed, in the control panel, for the season's pot.
//
// No worker runs beside the browser tests: `ended` writes what the worker would, through the same functions of
// the database. Tagged `@home`: the captures are written to the home database and removed after each test.
//
// On a phone the Receipt button of a leader opens the camera, and the expense starts with the photograph
// (docs/slices/P1-22.md, 3.11): Nadia, who leads the north team, takes one on Today and is on the page of the new
// expense that reads it.

function account(id: string): FakeAccount {
  const found = FAKE_IDP.users.find((user) => user.id === id);
  if (found === undefined) throw new Error(`No stand-in account ${id}`);
  return found;
}
const ANA = account('user-ana');
const ANA_PERSON = '5eed0001-0000-4000-8000-000000000001';
const NADIA = account('user-nadia');
const NADIA_PERSON = '5eed0203-0001-4000-8000-000000000001';
/** The team Nadia leads. */
const NORTH = '5eed0203-0021-4000-8000-000000000001';
const NEW_EXPENSE = '/admin/money/expenses/new';
const CLIENT = { fills: 227, fails: 229, camera: 231 } as const;

/** A picture of one colour, made in the page: what it shows is read by nobody here. */
async function picture(page: Page): Promise<Buffer> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 600;
    canvas.height = 900;
    const context = canvas.getContext('2d');
    if (context !== null) {
      context.fillStyle = '#f4f1ea';
      context.fillRect(0, 0, 600, 900);
    }
    return canvas.toDataURL('image/jpeg');
  });
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
}

/** Photographs a receipt for the season's pot, and gives the capture the form comes back with. */
async function photograph(page: Page): Promise<string> {
  const photo = await picture(page);
  const place = page.locator('#receipt-team');
  if (await place.isVisible()) await place.selectOption({ label: en['finance.pot'] });
  await expect(page.getByText(en['finance.shot.outside'])).toBeVisible();
  const send = page.locator('.fi-start-send button');
  await page
    .locator('.fi-pick input[type="file"]')
    .first()
    .setInputFiles({ name: `${randomUUID()}.jpg`, mimeType: 'image/jpeg', buffer: photo });
  // The tile sends the form itself; without its script the button does.
  if (await send.isVisible()) await send.click();
  await page.waitForURL((url) => url.searchParams.has('capture'));
  return new URL(page.url()).searchParams.get('capture') ?? '';
}

/** Ends the reading of a capture as the worker does: with what was proposed, or without an answer. */
async function ended(capture: string, proposed: Record<string, unknown> | null): Promise<void> {
  const actor = { person: ANA_PERSON, permissions: [], regions: [], seasons: [], teams: [] };
  await withHomeAdmin((admin) =>
    withContext(admin, { actor }, async (client) => {
      const { rows } = await client.query<{ begun: boolean }>(
        'select receipt_reading_begin($1::uuid, 100, 100) as begun',
        [capture],
      );
      expect(rows[0]?.begun).toBe(true);
      await client.query(
        "select receipt_reading_end($1::uuid, 'cloudflare', $2::jsonb, $3::jsonb)",
        [capture, proposed === null ? null : '{}', JSON.stringify(proposed ?? {})],
      );
    }),
  );
}

/** Whether Nadia's role of a leader is active, as her second step leaves it; the seed has it waiting. */
async function leaderActive(active: boolean): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query('begin');
    await client.query('alter table role_assignment disable trigger user');
    await client.query(
      "update role_assignment set active = $2 where person_id = $1 and role = 'team_leader'",
      [NADIA_PERSON, active],
    );
    await client.query('alter table role_assignment enable trigger user');
    await client.query('commit');
  });
}

test.describe(`a photographed receipt is read beside the form (receipts) ${HOME_TAG}`, () => {
  test.beforeEach(async ({ request }) => {
    await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, [
      { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
    ]);
  });
  test.afterEach(async ({ request }) => {
    await withHomeAdmin(async (client) => {
      await client.query('delete from receipt_extraction where captured_by = $1', [ANA_PERSON]);
      await client.query('delete from receipt_file where added_by = $1', [ANA_PERSON]);
      await client.query("delete from job where kind = 'receipt-reading'");
    });
    await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, []);
    await endProviderSessions(request);
  });

  test('what is read fills the form while the person types, and leaves what they typed', async ({
    page,
    blockedRequests,
  }, testInfo) => {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.fills + testInfo.retry));
    await signIn(page, ANA, NEW_EXPENSE);
    const capture = await photograph(page);

    const read = page.locator('.fi-read');
    await expect(read).toContainText(en['finance.shot.reading']);
    expect(await a11yViolations(page)).toEqual([]);
    const amount = page.locator('#new-amount');
    const merchant = page.locator('#new-merchant');
    await expect(amount).toHaveValue('');
    await merchant.fill('Example Corner Shop');

    await ended(capture, {
      merchant: { value: 'EXAMPLE SRL', confidence: 0.9 },
      amountMinor: { value: 38_727, confidence: 0.95 },
      currency: { value: 'RON', confidence: 0.4 },
      spentOn: { value: '2026-07-02', confidence: 0.9 },
    });
    await expect(amount).toHaveValue('387.27');
    await expect(page.locator('input[name="currency"]:checked')).toHaveValue('RON');
    await expect(page.locator('#new-spentOn')).toHaveValue('2026-07-02');
    await expect(merchant).toHaveValue('Example Corner Shop');
    await expect(read).toContainText(en['finance.shot.filled']);
    await expect(read).not.toContainText(en['finance.shot.reading']);
    // The currency was read unsurely, and stands beside the amount.
    await expect(page.locator('[data-receipt-fills="amount"]')).toContainText(
      en['finance.shot.check'],
    );
    expect(await a11yViolations(page)).toEqual([]);
    expect(page.url()).toContain(capture);
    expect(blockedRequests).toEqual([]);
  });

  test('a reading that gave nothing says so, and only who captured it is told', async ({
    page,
    browser,
  }, testInfo) => {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.fails + testInfo.retry));
    await signIn(page, ANA, NEW_EXPENSE);
    const capture = await photograph(page);
    await ended(capture, null);
    await expect(page.locator('.fi-read')).toContainText(en['finance.shot.unread']);
    await expect(page.locator('[data-reading-said]')).toHaveText(en['finance.shot.unread']);

    const stranger = await browser.newContext();
    const answer = await stranger.request.get(`${APP_ORIGIN}/admin/money/captures/${capture}`, {
      maxRedirects: 0,
    });
    expect(answer.status()).not.toBe(200);
    await stranger.close();
  });
});

test.describe(`the Receipt button opens the camera (receipts) ${HOME_TAG}`, () => {
  test.beforeEach(async ({ request }) => {
    await setFactorEntries(request, FACTORS_ORIGIN, NADIA.id, [
      { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
    ]);
    await leaderActive(true);
  });
  test.afterEach(async ({ request }) => {
    await withHomeAdmin(async (client) => {
      await client.query('delete from receipt_extraction where captured_by = $1', [NADIA_PERSON]);
      await client.query('delete from receipt_file where added_by = $1', [NADIA_PERSON]);
      await client.query("delete from job where kind = 'receipt-reading'");
    });
    await leaderActive(false);
    await setFactorEntries(request, FACTORS_ORIGIN, NADIA.id, []);
    await endProviderSessions(request);
  });

  test('a photograph taken on Today starts the expense, and is left nowhere on the device', async ({
    page,
  }, testInfo) => {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.camera + testInfo.retry));
    await page.setViewportSize({ width: 390, height: 844 });
    await signInToToday(page, NADIA, '?lang=en');
    const photo = await picture(page);
    // The card is the button's place at a desk alone; its field is the one the button opens.
    const card = page.locator('[data-receipt-camera]');
    await expect(card).toHaveAttribute('data-live', '');
    await expect(card).toBeHidden();
    expect(await a11yViolations(page)).toEqual([]);

    const camera = page.waitForEvent('filechooser');
    await page.locator('.pt-receipt').click();
    await (await camera).setFiles({ name: 'receipt.jpg', mimeType: 'image/jpeg', buffer: photo });
    await page.waitForURL((url) => url.searchParams.has('capture'));
    expect(new URL(page.url()).pathname).toBe(`/portal/money/${NORTH}/new`);
    await expect(page.locator('.fi-read')).toContainText(en['finance.shot.reading']);
    expect(await page.evaluate(() => caches.has('portal-photo-1'))).toBe(false);
  });

  test('at a desk the card is there in its place, and takes the photograph too', async ({
    page,
  }, testInfo) => {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.camera + testInfo.retry));
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInToToday(page, NADIA, '?lang=en');
    const photo = await picture(page);
    await expect(page.locator('.pt-receipt')).toBeHidden();
    const card = page.locator('[data-receipt-camera]');
    await expect(card).toBeVisible();
    await card
      .locator('input[type="file"]')
      .setInputFiles({ name: 'receipt.jpg', mimeType: 'image/jpeg', buffer: photo });
    await page.waitForURL((url) => url.searchParams.has('capture'));
    expect(new URL(page.url()).pathname).toBe(`/portal/money/${NORTH}/new`);
  });
});
