import type { APIRequestContext, Locator, Page } from '@playwright/test';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { ro } from '../../../packages/i18n/src/messages/ro.ts';
import { settled } from '../support/a11y.ts';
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
import { endProviderSessions, follow, keyTo, signIn } from '../support/staff-browser.ts';

// The language menus: docs/slices/P1-18.md, decision 1, and docs/slices/P1-05.md, acceptance tests 15 and 16.
// On the public site the languages stand in Settings (docs/slices/P1-23.md, section 5), a small sheet that closes on
// Escape and on a press elsewhere; the one of the phone's menu closes alone, with the menu still open around it, and
// Escape hands the focus back to its button. The one of the wide bar is shell.spec.ts's. Behind the sign-in the language is a choice on the page of the person's own
// settings, kept on the person, and the frame's menus are popovers (docs/slices/P1-23.md, section 3), of which the
// seasons' is opened here: they open, and close on Escape and on a press outside, without a script.
//
// The first two tests read a page without a database. The ones behind the sign-in are tagged `@home`: they sign in as
// Ana, the System Admin of the seed, and read the home database; one writes her session and the language she chooses,
// which is put back as the seed has it.

const PREVIEW = `${WEB_ORIGIN}/preview/shell`;

const ANA = (() => {
  const found = FAKE_IDP.users.find((user) => user.id === 'user-ana');
  if (found === undefined) throw new Error('No stand-in account for Ana');
  return found;
})();

const ANA_PERSON = '5eed0001-0000-4000-8000-000000000001';

const CLIENT = { panel: 240 } as const;

/** Opens a Settings of the site with the keyboard and gives its list of languages. */
async function openLanguages(page: Page, settings: Locator): Promise<Locator> {
  await settings.locator('> button').focus();
  await page.keyboard.press('Enter');
  const list = settings.getByRole('list', { name: en['shell.language'], exact: true });
  await expect(list).toBeVisible();
  return list;
}

test.describe('the languages of the public site', () => {
  test('in the phone’s menu closes alone on Escape: the menu stays, and the next Escape closes it', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    const menuButton = page.getByRole('button', { name: en['shell.menu'], exact: true });
    await menuButton.focus();
    await page.keyboard.press('Enter');
    const sheet = page.getByRole('dialog', { name: en['shell.menu'], exact: true });
    await expect(sheet).toBeVisible();

    // A menu that closes stays open for its way out, marked as closing: open and not so marked is staying.
    const stays = async (): Promise<void> => {
      const dialog = page.locator('#site-menu');
      await expect(dialog).not.toHaveClass(/is-closing/);
      await expect(dialog).toHaveAttribute('open', '');
    };

    const settings = sheet.locator('[data-site-settings]');
    const list = await openLanguages(page, settings);
    // From a language of the list, not only from its button.
    await keyTo(page, list.getByRole('link', { name: 'Română', exact: true }));
    await page.keyboard.press('Escape');

    await expect(list).toBeHidden();
    await stays();
    await expect(settings.locator('> button')).toBeFocused();

    // A press elsewhere in the menu closes Settings and leaves the menu as it is.
    await openLanguages(page, settings);
    await page.mouse.click(20, 20);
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
    const settings = footer.locator('[data-site-settings]');

    const list = await openLanguages(page, settings);
    await keyTo(page, list.getByRole('link', { name: 'Español', exact: true }));
    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
    await expect(settings.locator('> button')).toBeFocused();

    await openLanguages(page, settings);
    // Above the sheet, which comes from the bottom of a phone's screen.
    await page.mouse.click(4, 80);
    await expect(list).toBeHidden();

    await expect(page).toHaveURL(PREVIEW);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });
});

test.describe('the language and the menus behind the sign-in', { tag: HOME_TAG }, () => {
  test.beforeEach(async ({ request }) => {
    await endProviderSessions(request);
  });

  test.afterEach(async ({ request }) => {
    // The language is kept on the person, and the other specs read the app in English.
    await withHomeAdmin((client) =>
      client.query(`update person set locale = 'en' where id = $1`, [ANA_PERSON]),
    );
    await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, []);
    await endProviderSessions(request);
  });

  /**
   * Signs in as Ana on a screen wide enough for the side bar, which has the menu of the seasons.
   */
  async function asAna(page: Page, request: APIRequestContext, path: string): Promise<void> {
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.panel));
    await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, [
      { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
    ]);
    await signIn(page, ANA, path);
  }

  /** Opens the menu of the seasons from the name of the one that stands, with the keyboard alone. */
  async function openSeasons(page: Page): Promise<{ season: Locator; menu: Locator }> {
    const season = page.locator('button.sh-pick').filter({ visible: true });
    await keyTo(page, season);
    await page.keyboard.press('Enter');
    const menu = page.getByRole('navigation', { name: en['panel.season.pick'], exact: true });
    await expect(menu).toBeVisible();
    return { season, menu };
  }

  test('changes the language by the keyboard alone, and the office is read in it from then on', async ({
    page,
    request,
  }) => {
    await asAna(page, request, '/me?lang=en');

    // Each language in its own name and marked with its own code; the one in use told to a screen reader too.
    const languages = page.getByRole('group', {
      name: en['shell.language'],
      exact: true,
    });
    await expect(languages.getByRole('button')).toHaveText([
      /^\s*English/,
      /^\s*Română/,
      /^\s*Español/,
    ]);
    const romanian = languages.getByRole('button', { name: /^Română/ });
    await expect(romanian).toHaveAttribute('lang', 'ro');
    await expect(languages.locator('[aria-pressed="true"]')).toContainText('English');

    await follow(page, romanian, '/me');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
    // The section is open again and says that the choice is kept.
    await expect(page.locator('[data-you="language"] [role="status"]')).toHaveText(ro['you.saved']);
    expect(new URL(page.url()).searchParams.has('lang')).toBe(false);
    expect(new URL(page.url()).origin).toBe(APP_ORIGIN);

    await page.goto(`${APP_ORIGIN}/people?status=waitlisted`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(ro['panel.place.people']);
  });

  test('the side bar of a desk has no button that closes it, which the sheet of a phone has', async ({
    page,
    request,
  }) => {
    await asAna(page, request, '/people?lang=en');
    const side = page.getByRole('complementary', { name: en['app.menu'], exact: true });
    const close = side.getByRole('button', { name: en['panel.close'], exact: true });
    await expect(
      side.getByRole('link', { name: en['panel.place.settings'], exact: true }),
    ).toBeVisible();
    await expect(close).toHaveCount(0);

    await page.setViewportSize({ width: 390, height: 844 });
    const menu = page.getByRole('button', { name: en['app.menu'], exact: true });
    await menu.focus();
    await page.keyboard.press('Enter');
    await keyTo(page, close);
    await page.keyboard.press('Enter');
    await expect(side).toBeHidden();
    await expect(menu).toBeFocused();
  });

  test('the sheets of a phone close on a press above them, which reaches nothing of the page', async ({
    page,
    request,
  }) => {
    const place = '/materials?lang=en';
    await asAna(page, request, place);
    await page.setViewportSize({ width: 390, height: 844 });
    for (const [name, sheet, path] of [
      [
        en['app.menu'],
        page.getByRole('complementary', { name: en['app.menu'], exact: true }),
        place,
      ],
      [en['panel.also'], page.locator('.sh-also-list'), place],
      // Materials has chips and no filters (docs/slices/P1-23.md, picture 34): the sheet of a filter is the history's.
      [
        en['applications.list.filter'],
        // The element of that name is the whole window, dimmed; the sheet lies in it (components/panel/question.css).
        page.locator('#history-narrow .pk-question-sheet'),
        '/settings/history?lang=en',
      ],
    ] as const) {
      await page.goto(`${APP_ORIGIN}${path}`);
      const at = page.url();
      await page.getByRole('button', { name, exact: true }).click();
      await expect(sheet).toBeVisible();
      await settled(page);
      await page.evaluate(() => {
        const { dataset } = document.documentElement;
        dataset['pressed'] = '';
        const say = (event: Event): void => {
          const on = event.target;
          // The dimmed page beside a sheet is a button of the sheet (components/applications/Sheet.astro).
          const beside = on instanceof Element && on.matches('.ap-sheet-beside');
          dataset['pressed'] = beside ? '' : on instanceof Element ? on.tagName : '?';
        };
        document.addEventListener('click', say, { capture: true, once: true });
      });
      const top = (await sheet.boundingBox())?.y ?? 0;
      expect(top, name).toBeGreaterThan(20);
      await page.touchscreen.tap(340, top / 2);
      await expect(sheet, name).toBeHidden();
      // The pane over the page takes the press as the page's own root. A browser may also say no click at all for a
      // press that closed a sheet; what it may not say is a click of anything the page holds.
      expect(['', 'HTML'], name).toContain(
        await page.evaluate(() => document.documentElement.dataset['pressed']),
      );
      expect(page.url(), name).toBe(at);
    }
  });

  test('the menu of the seasons closes on Escape, with the focus on the name it was opened from', async ({
    page,
    request,
  }) => {
    await asAna(page, request, '/people?lang=en');
    const { season, menu } = await openSeasons(page);
    await expect(menu.locator('[aria-current="true"]')).toHaveCount(1);
    // From New season, its last entry, not only from the name.
    await keyTo(page, menu.getByRole('link', { name: en['panel.page.newSeason'] }));

    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(season).toBeFocused();
  });

  test('the menu of the seasons closes on a press outside it, and the page stays', async ({
    page,
    request,
  }) => {
    await asAna(page, request, '/people?lang=en');
    const { menu } = await openSeasons(page);
    await page.getByRole('main').click({ position: { x: 600, y: 10 } });
    await expect(menu).toBeHidden();
    await expect(page).toHaveURL((url) => url.pathname === '/people');
  });
});
