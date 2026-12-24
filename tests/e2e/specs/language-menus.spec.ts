import type { APIRequestContext, Locator, Page } from '@playwright/test';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { ro } from '../../../packages/i18n/src/messages/ro.ts';
import { setFactorEntries } from '../support/fake-factors.ts';
import { expect, test } from '../support/fixtures.ts';
import {
  APP_ORIGIN,
  clientHeaders,
  FACTORS_ORIGIN,
  FAKE_IDP,
  HOME_TAG,
  WEB_ORIGIN,
} from '../support/servers.ts';
import {
  endProviderSessions,
  expectNoScript,
  follow,
  keyTo,
  signIn,
} from '../support/staff-browser.ts';

// The language menus: docs/slices/P1-18.md, decision 1, and docs/slices/P1-05.md, acceptance tests 15 and 16.
// On the public site an open list closes on Escape and on a press elsewhere; the list of the phone's sheet
// closes alone, with the sheet still open around it, and Escape hands the focus back to the list's button. The
// list of the wide bar is shell.spec.ts's. In the control panel the menu opens without a script, and changing
// the language keeps the page as it was filtered.
//
// The first two tests read a page without a database. The panel's is tagged `@home`: it signs in as Ana, the
// System Admin of the seed, and reads the home database; it writes nothing but her session.

const PREVIEW = `${WEB_ORIGIN}/preview/shell`;

const ANA = (() => {
  const found = FAKE_IDP.users.find((user) => user.id === 'user-ana');
  if (found === undefined) throw new Error('No stand-in account for Ana');
  return found;
})();

const CLIENT = { panel: 240 } as const;

/** Opens a language list with the keyboard, which leaves the focus on its button in every browser. */
async function openList(page: Page, menu: Locator): Promise<Locator> {
  const button = menu.locator('summary');
  await button.focus();
  await page.keyboard.press('Enter');
  const list = menu.getByRole('list', { name: en['shell.language'], exact: true });
  await expect(list).toBeVisible();
  return list;
}

test.describe('a language list of the public site', () => {
  test('in the phone’s menu closes alone on Escape: the menu stays, and the next Escape closes it', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    const menuButton = page.getByRole('button', { name: en['shell.menu'], exact: true });
    await menuButton.focus();
    await page.keyboard.press('Enter');
    const sheet = page.getByRole('dialog', { name: en['shell.menu'], exact: true });
    await expect(sheet).toBeVisible();

    // A sheet that closes stays open for its way out, marked as closing: open and not so marked is staying.
    const stays = async (): Promise<void> => {
      const dialog = page.locator('#site-menu');
      await expect(dialog).not.toHaveClass(/is-closing/);
      await expect(dialog).toHaveAttribute('open', '');
    };

    const menu = sheet.locator('[data-language-menu]');
    const list = await openList(page, menu);
    // From a language of the list, not only from its button.
    await keyTo(page, list.getByRole('link', { name: 'Română', exact: true }));
    await page.keyboard.press('Escape');

    await expect(list).toBeHidden();
    await stays();
    await expect(menu.locator('summary')).toBeFocused();

    // A press elsewhere in the sheet closes the list and leaves the sheet as it is.
    await openList(page, menu);
    await sheet.getByRole('heading', { name: en['shell.menu'], exact: true }).click();
    await expect(list).toBeHidden();
    await stays();

    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(menuButton).toBeFocused();
  });

  test('in the footer closes on Escape and on a press outside, and the language stays', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    const footer = page.getByRole('contentinfo');
    const menu = footer.locator('[data-language-menu]');

    const list = await openList(page, menu);
    await keyTo(page, list.getByRole('link', { name: 'Español', exact: true }));
    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
    await expect(menu.locator('summary')).toBeFocused();

    await openList(page, menu);
    await footer.click({ position: { x: 2, y: 2 } });
    await expect(list).toBeHidden();

    await expect(page).toHaveURL(PREVIEW);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });
});

test.describe('the language menu of the control panel', { tag: HOME_TAG }, () => {
  test.beforeEach(async ({ request }) => {
    await endProviderSessions(request);
  });

  test.afterEach(async ({ request }) => {
    await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, []);
    await endProviderSessions(request);
  });

  async function asAna(page: Page, request: APIRequestContext, path: string): Promise<void> {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.panel));
    await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, [
      { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
    ]);
    await signIn(page, ANA, path);
  }

  test('changes the language by the keyboard alone and keeps the list filtered as it was', async ({
    page,
    request,
  }) => {
    const filtered = '/admin/applications?status=waitlisted';
    // Wide enough for the side bar, whose account menu holds the language.
    await page.setViewportSize({ width: 1200, height: 900 });
    await asAna(page, request, `${filtered}&lang=en`);
    await expectNoScript(page);

    const account = page.locator('details.pn-account');
    await keyTo(page, account.locator('> summary'));
    await page.keyboard.press('Enter');
    const menu = account.locator('details.app-language-menu');
    await keyTo(page, menu.locator('> summary'));
    await page.keyboard.press('Enter');

    // Each language in its own name and marked with its own code; the one in use told to a screen reader too.
    const languages = menu.getByRole('navigation', { name: en['app.frame.language'], exact: true });
    await expect(languages.getByRole('link')).toHaveText(['English', 'Română', 'Español']);
    const romanian = languages.getByRole('link', { name: 'Română', exact: true });
    await expect(romanian).toHaveAttribute('lang', 'ro');
    await expect(languages.locator('[aria-current="true"]')).toHaveText('English');

    await follow(page, romanian, '/admin/applications');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(ro['panel.page.applications']);
    expect(new URL(page.url()).searchParams.get('status')).toBe('waitlisted');
    expect(new URL(page.url()).origin).toBe(APP_ORIGIN);
  });
});
