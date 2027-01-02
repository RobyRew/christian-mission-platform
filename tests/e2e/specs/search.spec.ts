import type { APIRequestContext, Locator, Page, TestInfo } from '@playwright/test';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { a11yViolations, settled } from '../support/a11y.ts';
import { setFactorEntries } from '../support/fake-factors.ts';
import { expect, test } from '../support/fixtures.ts';
import {
  APP_ORIGIN,
  clientHeaders,
  FACTORS_ORIGIN,
  FAKE_IDP,
  HOME_TAG,
} from '../support/servers.ts';
import { endProviderSessions, keyTo, signIn } from '../support/staff-browser.ts';

// The search of the control panel: docs/slices/P1-22.md, 3.2. By the keyboard over any page: "/" opens it, the arrows
// go through what is found, Return opens the first line and Escape gives the page back. On a phone where scripts do
// not run: Menu, the form and the page that answers it. Whoever sees no number of a person finds none here; what is
// typed stands in no address the browser asks for; and a thing to do opens the page that does it
// (docs/slices/P1-23.md, section 9). And where a phone has the search of whoever has no Menu.
//
// Tagged `@home`: the tests sign in as people of the seed and read the home database. They change nothing in it but
// the sessions and the record of what was read.

type Who = 'user-ana' | 'user-teo';

const account = (id: Who): (typeof FAKE_IDP.users)[number] => {
  const found = FAKE_IDP.users.find((user) => user.id === id);
  if (found === undefined) throw new Error(`No stand-in account for ${id}`);
  return found;
};

const CLIENT = { keys: 233, phone: 235, treasurer: 237 } as const;
const PEOPLE = '/people?lang=en';
const SEARCH = '/admin/search';

async function as(
  page: Page,
  request: APIRequestContext,
  testInfo: TestInfo,
  a: { who: Who; client: number; path: string },
): Promise<void> {
  await page.context().setExtraHTTPHeaders(clientHeaders(a.client + testInfo.retry));
  await setFactorEntries(request, FACTORS_ORIGIN, a.who, [
    { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
  ]);
  await signIn(page, account(a.who), a.path);
}

/** Every address the page asks for from now on, one after another. */
function addressesOf(page: Page): string[] {
  const asked: string[] = [];
  page.on('request', (request) => asked.push(request.url()));
  return asked;
}

const search = (page: Page): Locator => page.getByRole('search', { name: en['search.title'] });
const field = (page: Page): Locator =>
  search(page).getByRole('textbox', { name: en['search.field'], exact: true });
/** The lines found: each a link in the lists under the field, without the calls and the letters beside them. */
const lines = (page: Page): Locator => search(page).locator('[data-search-hit]');

test.describe('the search of the control panel', { tag: HOME_TAG }, () => {
  test.beforeEach(async ({ request }) => {
    await endProviderSessions(request);
  });

  test.afterEach(async ({ request }) => {
    for (const who of ['user-ana', 'user-teo'] as const) {
      await setFactorEntries(request, FACTORS_ORIGIN, who, []);
    }
    await endProviderSessions(request);
  });

  test('opens with a key over any page, shows what is typed, and Return opens the first line', async ({
    page,
    request,
  }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await as(page, request, testInfo, { who: 'user-ana', client: CLIENT.keys, path: PEOPLE });
    const asked = addressesOf(page);
    await expect(search(page)).toBeHidden();

    await page.keyboard.press('/');
    await expect(field(page)).toBeFocused();
    // The key that opened it is no letter of the search.
    await expect(field(page)).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(search(page)).toBeHidden();
    await page.keyboard.press('ControlOrMeta+K');
    await expect(field(page)).toBeFocused();

    // Without its accent, in small letters.
    await page.keyboard.type('sofia');
    await expect(lines(page)).toHaveCount(1);
    await expect(lines(page).first()).toContainText('Sofía Example');
    await expect(search(page).locator('mark')).toHaveText('Sofía');
    await expect(
      search(page).getByRole('link', { name: 'Call Sofía Example', exact: true }),
    ).toHaveAttribute('href', /^tel:\+/);
    await settled(page);
    expect(await a11yViolations(page)).toEqual([]);

    // The arrows go into the lines and back to the field.
    await page.keyboard.press('ArrowDown');
    await expect(lines(page).first()).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(field(page)).toBeFocused();

    await Promise.all([page.waitForEvent('load'), page.keyboard.press('Enter')]);
    await expect(page).toHaveURL((url) => /^\/people\/[0-9a-f-]+$/.test(url.pathname));
    expect(asked.filter((address) => /sofia/i.test(address))).toEqual([]);

    // What was opened stands first in the empty search.
    await page.keyboard.press('/');
    await expect(lines(page).first()).toContainText('Sofía Example');
    // "/" is a letter in a field.
    await page.keyboard.type('a/b');
    await expect(field(page)).toHaveValue('a/b');
  });

  test('keeps the letters typed as it opens, and those of before give way to them', async ({
    page,
    request,
  }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await as(page, request, testInfo, { who: 'user-ana', client: CLIENT.keys, path: PEOPLE });
    /**
     * Opens it with its keys and types in the same moment, before the browser says that it is open, as on a slow device.
     * One that is open is closed in that moment too: its field still holds the focus as it opens again.
     */
    const openTyping = (typed: string): Promise<void> =>
      page.locator('[data-search]').evaluate((root, letters) => {
        (root as HTMLElement).togglePopover(false);
        root.ownerDocument.body.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'k',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
        const held = root.ownerDocument.activeElement as HTMLInputElement;
        held.setRangeText(letters, held.selectionStart ?? 0, held.selectionEnd ?? 0, 'end');
      }, typed);

    await openTyping('sof');
    await page.keyboard.type('ia');
    await expect(field(page)).toHaveValue('sofia');
    await expect(lines(page).first()).toContainText('Sofía Example');

    await page.keyboard.press('Escape');
    await expect(search(page)).toBeHidden();
    await openTyping('nad');
    await page.keyboard.type('ia');
    await expect(field(page)).toHaveValue('nadia');
    await expect(lines(page).first()).toContainText('Nadia Example');

    await openTyping('sof');
    await page.keyboard.type('ia');
    await expect(field(page)).toHaveValue('sofia');
    await expect(lines(page).first()).toContainText('Sofía Example');

    // Its button opens it without a script.
    await page.keyboard.press('Escape');
    await expect(search(page)).toBeHidden();
    await page.getByRole('button', { name: en['search.field'], exact: true }).first().click();
    await page.keyboard.type('nadia');
    await expect(field(page)).toHaveValue('nadia');
  });

  test('its button gives the focus back, and every season is one press away', async ({
    page,
    request,
  }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await as(page, request, testInfo, { who: 'user-ana', client: CLIENT.keys, path: PEOPLE });
    const button = page
      .getByRole('complementary')
      .getByRole('button', { name: en['search.field'], exact: true });
    await keyTo(page, button);
    await page.keyboard.press('Enter');
    await page.keyboard.type('nadja');
    await expect(search(page).getByText('Nothing called “nadja”.').first()).toBeVisible();
    await expect(search(page).getByRole('heading', { name: en['search.near'] })).toBeVisible();
    await expect(lines(page).first()).toContainText('Nadia Example');

    await keyTo(page, search(page).getByRole('button', { name: en['search.every'] }));
    await page.keyboard.press('Enter');
    await expect(search(page).getByText(en['search.everywhere'])).toBeVisible();
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue('nadja');

    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();
  });

  test('a thing to do is found by its other words, and Return opens the page that does it', async ({
    page,
    request,
  }, testInfo) => {
    await as(page, request, testInfo, { who: 'user-ana', client: CLIENT.keys, path: PEOPLE });
    await page.keyboard.press('/');
    await page.keyboard.type('add team');
    await expect(search(page).getByRole('heading', { name: en['search.do'] })).toBeVisible();
    await expect(lines(page).first()).toContainText(en['search.do.newTeam']);
    await Promise.all([page.waitForEvent('load'), page.keyboard.press('Enter')]);
    await expect(page).toHaveURL(
      (url) => url.pathname === '/teams' && url.searchParams.get('add') === 'team',
    );
  });

  test('a Treasurer finds a contribution by its name, without a number and without an address', async ({
    page,
    request,
  }, testInfo) => {
    await as(page, request, testInfo, {
      who: 'user-teo',
      client: CLIENT.treasurer,
      path: '/money?lang=en',
    });
    await page.keyboard.press('/');
    await page.keyboard.type('sofia');
    await expect(lines(page)).toHaveCount(1);
    await expect(
      search(page).getByRole('heading', { name: en['panel.page.contributions'] }),
    ).toBeVisible();
    await expect(search(page).locator('a[href^="tel:"], a[href^="mailto:"]')).toHaveCount(0);

    // Their bar on a phone has no Menu: the search stands on the line of the title, beside their picture.
    for (const width of [390, 360, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const button = await page.locator('.sr-open--small').boundingBox();
      const picture = await page.locator('.sh-me--small').boundingBox();
      if (button === null || picture === null) throw new Error('The search or the picture is away');
      expect(button.x, String(width)).toBeGreaterThanOrEqual(0);
      expect(button.x + button.width, String(width)).toBeLessThanOrEqual(picture.x);
      const apart = button.y + button.height / 2 - (picture.y + picture.height / 2);
      expect(Math.abs(apart), String(width)).toBeLessThanOrEqual(4);
    }
  });

  test.describe('on a phone where scripts do not run', () => {
    test.use({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });

    test('Menu holds the search, and Return opens the page with what was found', async ({
      page,
      request,
    }, testInfo) => {
      await as(page, request, testInfo, { who: 'user-ana', client: CLIENT.phone, path: PEOPLE });
      const asked = addressesOf(page);
      await page.locator('.sh-dock').getByRole('button', { name: en['app.menu'] }).click();
      await page
        .getByRole('complementary')
        .getByRole('button', { name: en['search.field'], exact: true })
        .click();
      await expect(field(page)).toBeVisible();
      await field(page).fill('north');
      await Promise.all([page.waitForEvent('load'), field(page).press('Enter')]);

      await expect(page).toHaveURL((url) => url.origin === APP_ORIGIN && url.pathname === SEARCH);
      await expect(field(page)).toHaveValue('north');
      await expect(lines(page).first()).toContainText('North');
      expect(asked.filter((address) => /north/i.test(address))).toEqual([]);
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        const wide = await page
          .locator('html')
          .evaluate((element) => element.scrollWidth - element.clientWidth);
        expect(wide, `at ${String(width)}`).toBe(0);
      }

      // "Cancel" leads back to the page it was opened from.
      const back = search(page).getByRole('link', { name: en['search.cancel'], exact: true });
      await expect(back).toHaveAttribute('href', PEOPLE);
    });
  });
});
