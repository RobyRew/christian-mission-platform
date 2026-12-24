import type { APIRequestContext, Locator, Page } from '@playwright/test';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { ro } from '../../../packages/i18n/src/messages/ro.ts';
import { setFactorEntries } from '../support/fake-factors.ts';
import { expect, test } from '../support/fixtures.ts';
import { withHomeAdmin } from '../support/home-fixture.ts';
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
// list of the wide bar is shell.spec.ts's. In the control panel the menu of the person's picture and the list of the
// languages in it are popovers (docs/slices/P1-22.md, section 2): they open, and close on Escape and on a press
// outside, without a script, and changing the language keeps the page as it was filtered.
//
// The first two tests read a page without a database. The panel's is tagged `@home`: it signs in as Ana, the
// System Admin of the seed, and reads the home database; it writes her session and the language she chooses, which is
// put back as the seed has it.

const PREVIEW = `${WEB_ORIGIN}/preview/shell`;

const ANA = (() => {
  const found = FAKE_IDP.users.find((user) => user.id === 'user-ana');
  if (found === undefined) throw new Error('No stand-in account for Ana');
  return found;
})();

const ANA_PERSON = '5eed0001-0000-4000-8000-000000000001';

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
    // The language is kept on the person, and the other specs read the panel in English.
    await withHomeAdmin((client) =>
      client.query(`update person set locale = 'en' where id = $1`, [ANA_PERSON]),
    );
    await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, []);
    await endProviderSessions(request);
  });

  /**
   * Signs in as Ana on a screen wide enough for the side bar, whose foot has the menu of her picture.
   */
  async function asAna(page: Page, request: APIRequestContext, path: string): Promise<void> {
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.panel));
    await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, [
      { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
    ]);
    await signIn(page, ANA, path);
  }

  /** Opens the menu of the picture and the list of the languages in it, with the keyboard alone. */
  async function openLanguages(
    page: Page,
  ): Promise<{ person: Locator; menu: Locator; button: Locator; list: Locator }> {
    const person = page.locator('button.pf-me').filter({ visible: true });
    await keyTo(page, person);
    await page.keyboard.press('Enter');
    const menu = page.getByRole('group', { name: en['panel.me'], exact: true });
    await expect(menu).toBeVisible();
    const button = menu.locator('button.app-language-button');
    await keyTo(page, button);
    await page.keyboard.press('Enter');
    const list = menu.getByRole('navigation', { name: en['app.frame.language'], exact: true });
    await expect(list).toBeVisible();
    return { person, menu, button, list };
  }

  test('changes the language by the keyboard alone and keeps the list filtered as it was', async ({
    page,
    request,
  }) => {
    const filtered = '/admin/applications?status=waitlisted';
    await asAna(page, request, `${filtered}&lang=en`);
    await expectNoScript(page);

    const languages = (await openLanguages(page)).list;

    // Each language in its own name and marked with its own code; the one in use told to a screen reader too. Each is
    // a button of one form: the language is kept as the person's own (docs/slices/P1-22.md, section 2).
    await expect(languages.getByRole('button')).toHaveText(['English', 'Română', 'Español']);
    const romanian = languages.getByRole('button', { name: 'Română', exact: true });
    await expect(romanian).toHaveAttribute('lang', 'ro');
    await expect(languages.locator('[aria-current="true"]')).toHaveText('English');

    await follow(page, romanian, '/admin/applications');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(ro['panel.place.people']);
    expect(new URL(page.url()).searchParams.get('status')).toBe('waitlisted');
    expect(new URL(page.url()).searchParams.has('lang')).toBe(false);
    expect(new URL(page.url()).origin).toBe(APP_ORIGIN);
  });

  test('closes alone on Escape, with the focus on its button, and the next Escape closes the menu', async ({
    page,
    request,
  }) => {
    await asAna(page, request, '/admin/applications?lang=en');
    const { person, menu, button, list } = await openLanguages(page);

    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
    await expect(menu).toBeVisible();
    await expect(button).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(person).toBeFocused();
  });

  test('closes on Escape from one of its languages, and the keyboard goes on in the menu', async ({
    page,
    request,
  }) => {
    await asAna(page, request, '/admin/applications?lang=en');
    const { person, menu, list } = await openLanguages(page);
    await keyTo(page, list.getByRole('button', { name: 'Español', exact: true }));

    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
    await expect(menu).toBeVisible();
    // A browser gives the focus back for the first of two open popovers alone: the next step is the menu's.
    await keyTo(page, menu.getByRole('button', { name: en['account.signOut'], exact: true }), 2);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(person).toBeFocused();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });

  test('closes with its menu on a press outside them', async ({ page, request }) => {
    await asAna(page, request, '/admin/applications?lang=en');
    const { menu, list } = await openLanguages(page);
    await page.getByRole('heading', { level: 1 }).click();
    await expect(list).toBeHidden();
    await expect(menu).toBeHidden();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });
});
