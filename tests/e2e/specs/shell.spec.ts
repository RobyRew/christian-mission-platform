import type { Locator, Page } from '@playwright/test';

import { a11yViolations } from '../support/a11y.ts';
import { expect, test } from '../support/fixtures.ts';
import { resetHome } from '../support/home-fixture.ts';
import {
  APP_ORIGIN,
  HOME_TAG,
  ORGANISATION,
  WEB_HOME_ORIGIN,
  WEB_ORIGIN,
} from '../support/servers.ts';
import { keyTo } from '../support/staff-browser.ts';

const PREVIEW = `${WEB_ORIGIN}/preview/shell`;
/** The page for an address without one, in a frame filled as the finished site will fill it. */
const PREVIEW_NOT_FOUND = `${WEB_ORIGIN}/preview/not-found`;
const NOWHERE = `${WEB_ORIGIN}/an-address-without-a-page`;

/** A bar wide enough for the season's button beside the sign-in and the menu button (docs/slices/P1-23.md, section 2). */
const TABLET = { width: 768, height: 1024 };

/** What a finger has to be able to hit, in CSS pixels (docs/plan/05-design.md §7). */
const TARGET = 44;
/** The ink of the theme, as a browser reports a colour. */
const INK = 'rgb(29, 29, 31)';

/** How a browser reports that nothing is drawn: `none`, or a list of shadows without colour or size. */
const NO_SHADOW = /^(none|(rgba\(0, 0, 0, 0\) 0px 0px 0px 0px(, )?)+)$/;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The box of an element that is laid out. */
async function box(locator: Locator): Promise<Box> {
  const found = await locator.boundingBox();
  if (found === null) throw new Error('The element is not laid out.');
  return found;
}

const rightOf = (measured: Box): number => measured.x + measured.width;

/**
 * Where the strokes of an icon end on the right. An icon keeps a margin inside its own box, and what lines up
 * with an edge is what is drawn: the path and the round cap that ends it, half a stroke wide. The path is
 * measured in the icon's own units, where its box leaves the stroke out in every browser.
 */
function strokesEnd(icon: Locator): Promise<number> {
  return icon.evaluate((svg) => {
    const path = svg.querySelector('path');
    if (!(svg instanceof SVGSVGElement) || !(path instanceof SVGGraphicsElement)) {
      throw new Error('Not an icon.');
    }
    const frame = svg.getBoundingClientRect();
    const scale = frame.width / svg.viewBox.baseVal.width;
    const drawn = path.getBBox();
    const cap = parseFloat(getComputedStyle(path).strokeWidth) / 2;
    return frame.left + (drawn.x + drawn.width + cap) * scale;
  });
}

/** Whether the page is no wider than the screen: nothing to scroll sideways. */
function fitsTheScreen(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}

/** Waits until the bar's script has looked at the page, and until nothing in the bar is still moving. */
async function settled(page: Page): Promise<void> {
  await expect(page.locator('[data-site-bar]')).toHaveAttribute('data-pill-ready', '');
  await still(page);
}

/** Waits until nothing on the page is moving. */
async function still(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running'),
  );
}

async function scrollPastTheHero(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.scrollTo(0, 1100);
  });
  await expect(page.locator('[data-bar-apply]')).toBeVisible();
  await settled(page);
}

/** Every part of a wide bar, with `edit` where it has the way to the editor: one after the other, inside its height. */
async function standOnOneLine(page: Page, edit?: Locator): Promise<void> {
  const bar = page.locator('[data-site-bar]');
  const parts = [
    bar.locator('[data-wordmark]'),
    bar.locator('nav a').first(),
    bar.locator('nav a').last(),
    ...(edit === undefined ? [] : [edit]),
    settingsAt(page, 'bar').button,
    doorOf(page),
    bar.locator('[data-bar-apply]'),
  ];
  const boxes = await Promise.all(parts.map(box));
  for (const [index, next] of boxes.slice(1).entries()) {
    expect(rightOf(boxes[index] ?? next)).toBeLessThanOrEqual(next.x);
  }
  // The bar keeps its own height: a name on two lines still stands inside it.
  const height = (await box(bar)).height;
  for (const part of boxes) expect(part.height).toBeLessThanOrEqual(height);
  expect(await fitsTheScreen(page)).toBe(true);
}

/** The Settings of one place of the frame: its button, and the sheet that button opens. */
function settingsAt(
  page: Page,
  place: 'bar' | 'menu' | 'foot',
): { button: Locator; sheet: Locator } {
  const part = page.locator(`[data-site-settings="${place}"]`);
  return {
    button: part.locator('> button'),
    sheet: part.locator('[popover]'),
  };
}

/** The pages of the menu, each with the quiet line of what it holds (docs/slices/P1-22.md, section 2). */
const MENU_PAGES = [
  /^\s*Get ready\s*Dates, what to bring, songs\s*$/,
  /^\s*About us\s*Who we are and what a camp is\s*$/,
  /^\s*Donate\s*What your gift pays for\s*$/,
];

/** The way into the app that stands in the bar. */
const doorOf = (page: Page): Locator => page.locator('[data-site-bar] [data-sign-in]');

/**
 * Leaves the word the app leaves for the site (docs/slices/P1-23.md, section 2): `yes` for whoever is signed in, `edit`
 * for whoever may also edit the pages.
 */
async function signedIn(page: Page, word: 'yes' | 'edit'): Promise<void> {
  await page
    .context()
    .addCookies([
      { name: 'signed-in', value: word, url: WEB_ORIGIN, httpOnly: true, sameSite: 'Lax' },
    ]);
}

test.describe('an address without a page', () => {
  test('answers 404 inside the frame, in plain words, with the way home as a button', async ({
    page,
    blockedRequests,
  }) => {
    const response = await page.goto(NOWHERE);

    expect(response?.status()).toBe(404);
    await expect(page).toHaveTitle(`Page not found · ${ORGANISATION}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
    const home = page.getByRole('main').getByRole('link', { name: 'Home page' });
    await expect(home).toHaveAttribute('href', '/');
    expect((await box(home)).height).toBeGreaterThanOrEqual(TARGET);
    await expect(page.getByRole('banner')).toContainText(ORGANISATION);
    await expect(page.getByRole('contentinfo')).toContainText(ORGANISATION);
    expect(blockedRequests).toEqual([]);
  });

  for (const [locale, title] of [
    ['ro', 'Pagina nu a fost găsită'],
    ['es', 'Página no encontrada'],
  ] as const) {
    test(`is answered in the visitor's language (${locale})`, async ({ page }) => {
      await page.goto(`${NOWHERE}?lang=${locale}`);

      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    });
  }

  // The frame lists the pages with something to show (apps/web/src/shown-pages.ts): this instance has no
  // database, no form and no donate action, so none of the three. The preview page below draws the frame with them.
  test('names no page that has nothing to show, and has one Settings at its foot', async ({
    page,
  }) => {
    await page.goto(NOWHERE);
    const bar = page.getByRole('banner');
    const footer = page.getByRole('contentinfo');

    // On a phone the bar holds the organisation's name, the sign-in and the menu button.
    await expect(bar.getByRole('link')).toHaveText([ORGANISATION, 'Sign in']);
    await expect(bar.getByRole('button')).toHaveCount(1);
    await expect(bar.getByRole('button')).toHaveAccessibleName('Menu');
    await expect(footer.getByRole('navigation', { name: 'Footer' }).getByRole('link')).toHaveText([
      'Sign in',
    ]);
    // A wrong address is no dead end: the way home stands under the sentence, after the pages that exist.
    await expect(page.getByRole('main').getByRole('link')).toHaveText(['Home page']);
    await bar.getByRole('button', { name: 'Menu' }).click();
    await expect(page.getByRole('dialog', { name: 'Menu' }).getByRole('navigation')).toHaveCount(0);
    await page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Close' }).click();
    // One quiet word for the two choices a visitor has: the sheet opens from it, with a list for each.
    const { button, sheet } = settingsAt(page, 'foot');
    await expect(button).toHaveText('Settings');
    await expect(sheet).toBeHidden();
    await expect(footer.getByRole('link', { name: 'Română' })).toBeHidden();
    await button.click();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('list', { name: 'Language' }).getByRole('link')).toHaveText([
      'English',
      'Română',
      'Español',
    ]);
    await expect(sheet.getByRole('list', { name: 'Appearance' }).getByRole('link')).toHaveText([
      'Light',
      'Dark',
      'Same as the device',
    ]);
  });

  test('keeps the navigation, the menu and donate once the site has them', async ({ page }) => {
    const response = await page.goto(PREVIEW_NOT_FOUND);

    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
    await page.getByRole('button', { name: 'Menu' }).click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu.getByRole('navigation').getByRole('link')).toHaveText(MENU_PAGES);
    await expect(
      page.getByRole('contentinfo').getByRole('link', { name: 'Donate' }),
    ).toBeAttached();
  });
});

// docs/plan/01-product.md PUB-13: a visitor can only read.
test.describe('a request that is not a reading', () => {
  for (const method of ['post', 'put', 'delete', 'patch'] as const) {
    test(`${method.toUpperCase()} is refused`, async ({ request }) => {
      const response = await request[method](NOWHERE, { data: 'x' });

      expect(response.status()).toBe(405);
      expect(response.headers()['allow']).toBe('GET, HEAD');
      expect(await response.text()).toBe('');
    });
  }

  test('HEAD is answered like GET, without a body', async ({ request }) => {
    const response = await request.head(PREVIEW);

    expect(response.status()).toBe(200);
    expect(response.headers()['content-language']).toBe('en');
  });
});

test.describe('the frame on a phone', () => {
  test('loads nothing from another host', async ({ page, blockedRequests }) => {
    await page.goto(PREVIEW);
    await page.getByRole('button', { name: 'Menu' }).click();

    expect(blockedRequests).toEqual([]);
  });

  test('shows the wordmark, the sign-in and the menu button, and keeps the links for the menu', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    const bar = page.getByRole('banner');

    await expect(bar.getByRole('link', { name: `${ORGANISATION}, home page` })).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Menu' })).toBeVisible();
    await expect(bar.getByRole('link', { name: 'Get ready', exact: true })).toBeHidden();
    // The app's one address: the sign-in card for a visitor, Today for whoever has a session.
    await expect(bar.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      `${APP_ORIGIN}/`,
    );
    await expect(settingsAt(page, 'bar').button).toBeHidden();
  });

  // The season's button is the page's own and the menu's: in the bar the way in has its place.
  test('has the sign-in beside the menu button, and no apply action, wherever the page stands', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    await settled(page);
    const door = doorOf(page);
    const button = await box(page.locator('[data-menu-button]'));
    const before = await box(door);
    expect(before.height).toBeGreaterThanOrEqual(TARGET);
    expect(button.x - rightOf(before)).toBeGreaterThanOrEqual(0);
    expect(button.x - rightOf(before)).toBeLessThanOrEqual(8);

    await page.evaluate(() => {
      window.scrollTo(0, 1100);
    });
    await expect(page.locator('[data-site-bar]')).toHaveAttribute('data-scrolled', '');

    await expect(page.locator('[data-bar-apply]')).toBeHidden();
    expect(await box(door)).toEqual(before);
  });

  test('ends its bar on the gutter at both sides', async ({ page }) => {
    await page.goto(PREVIEW);
    const width = page.viewportSize()?.width ?? 0;
    const wordmark = await box(page.locator('[data-wordmark]'));
    const button = await box(page.locator('[data-menu-button]'));

    // The strokes of the last control end where the wordmark starts at the other side; the area a finger
    // hits is larger than the icon and reaches into the gutter.
    const end = await strokesEnd(page.locator('[data-menu-button] svg'));
    expect(Math.abs(end - (width - wordmark.x))).toBeLessThanOrEqual(0.5);
    expect(button.width).toBeGreaterThanOrEqual(TARGET);
    expect(button.height).toBeGreaterThanOrEqual(TARGET);
  });

  test('opens the menu with the three pages of the site, the season with its button and Settings', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    const button = page.getByRole('button', { name: 'Menu' });
    await expect(button).toHaveAttribute('aria-expanded', 'false');

    await button.click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    // The legal pages are the footer's.
    await expect(menu.getByRole('navigation').getByRole('link')).toHaveText(MENU_PAGES);
    // The menu is a page of its own whose top line lies over the bar's, so nothing moves as it opens.
    const door = menu.locator('[data-sign-in]');
    await expect(door).toHaveText('Sign in');
    expect(await box(door)).toEqual(await box(doorOf(page)));
    // The season with its name, its place and its button, then Settings with the two choices that stand.
    const season = menu.locator('[data-menu-season]');
    await expect(season.getByRole('heading', { name: 'Summer of 2027' })).toBeVisible();
    await expect(season).toContainText('Example Valley');
    await expect(season.getByRole('link', { name: 'Apply', exact: true })).toHaveAttribute(
      'href',
      /#apply$/,
    );
    const { button: settings, sheet } = settingsAt(page, 'menu');
    await settings.scrollIntoViewIfNeeded();
    await expect(settings).toBeInViewport();
    await expect(settings).toHaveText(/^\s*Settings\s*English, same as the device\s*$/);
    await expect(sheet).toBeHidden();

    await settings.click();

    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveAccessibleName('Settings');
    await expect(sheet.getByRole('heading')).toHaveText(['Language', 'Appearance']);
    await expect(sheet.getByRole('link')).toHaveText([
      'English',
      'Română',
      'Español',
      'Light',
      'Dark',
      'Same as the device',
    ]);
    // It comes from the bottom of the screen, whole, and each row is one a finger can hit.
    const screen = page.viewportSize() ?? { width: 0, height: 0 };
    await expect
      .poll(async () => {
        const at = await box(sheet);
        return Math.round(at.y + at.height);
      })
      .toBe(screen.height);
    expect((await box(sheet)).width).toBeCloseTo(screen.width, 0);
    for (const row of await sheet.getByRole('link').all()) {
      await expect(row).toBeInViewport();
      expect((await box(row)).height).toBeGreaterThanOrEqual(TARGET);
    }
  });

  test('opens the menu from the keyboard, closes it on Escape and gives the focus back to the button', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    const button = page.getByRole('button', { name: 'Menu' });
    // Safari does not focus a button that is clicked, so the menu is opened as a keyboard opens it.
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();

    await page.keyboard.press('Escape');

    await expect(page.getByRole('dialog', { name: 'Menu' })).toBeHidden();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(button).toBeFocused();
  });

  // The menu fills the screen, so its close button and Escape are the ways out of it.
  test('closes the menu with a close button a finger can hit, at the place of the button that opened it', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    const button = page.getByRole('button', { name: 'Menu' });
    const menu = page.getByRole('dialog', { name: 'Menu' });

    await button.click();
    const close = menu.getByRole('button', { name: 'Close' });
    const closeBox = await box(close);
    expect(closeBox.width).toBeGreaterThanOrEqual(TARGET);
    expect(closeBox.height).toBeGreaterThanOrEqual(TARGET);
    await expect(close).toHaveCSS('color', INK);
    expect(closeBox).toEqual(await box(button));
    await close.click();
    await expect(menu).toBeHidden();
  });

  test('closes Settings on a press above its sheet, follows no link under it and leaves the menu open', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    await page.getByRole('button', { name: 'Menu' }).click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    const { button, sheet } = settingsAt(page, 'menu');
    // Below the menu's top line, which stands over nothing: the first page of the site.
    const under = await box(menu.getByRole('link', { name: /^Get ready/ }));
    await button.click();
    await expect(sheet).toBeVisible();
    // Settings is the last row, so a small screen has scrolled the menu to press it: back to where that page stood.
    await menu.evaluate((element) => {
      element.scrollTop = 0;
    });

    await page.touchscreen.tap(under.x + 20, under.y + under.height / 2);

    await expect(sheet).toBeHidden();
    await expect(menu).toBeVisible();
    await expect(page.locator('#site-menu')).not.toHaveClass(/is-closing/);
    await expect(page).toHaveURL(PREVIEW);
  });

  // WCAG 2.4.11: nothing of the menu lies over its rows; it scrolls to whatever has the focus.
  test('shows whole whatever of the menu has the focus, on a small screen', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 560 });
    await page.goto(PREVIEW);
    await page.locator('[data-menu-button]').focus();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('dialog', { name: 'Menu' });
    for (const control of [
      menu.getByRole('link', { name: /^Get ready/ }),
      menu.getByRole('link', { name: /^About us/ }),
      menu.getByRole('link', { name: /^Donate/ }),
      menu.getByRole('link', { name: 'Apply', exact: true }),
      settingsAt(page, 'menu').button,
    ]) {
      await keyTo(page, control);
      await expect(control).toBeInViewport({ ratio: 1 });
    }
  });

  test('closes the menu when a link inside it is followed', async ({ page }) => {
    await page.goto(PREVIEW);
    await page.getByRole('button', { name: 'Menu' }).click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu).toBeVisible();
    // The link would leave the page, and a page that is loaded again starts with its menu closed whatever
    // the bar does. The page is held where it is, so that what the click did to the menu can be read.
    await page.evaluate(() => {
      document.addEventListener(
        'click',
        (event) => {
          event.preventDefault();
        },
        { capture: true },
      );
    });

    await menu
      .getByRole('navigation')
      .getByRole('link', { name: /^About us/ })
      .click();

    await expect(menu).toBeHidden();
    await expect(page.getByRole('button', { name: 'Menu' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await expect(page).toHaveURL(PREVIEW);
  });

  test('changes the language from the menu and marks the one in use by more than a colour', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    await page.getByRole('button', { name: 'Menu' }).click();
    const { button, sheet } = settingsAt(page, 'menu');
    await button.click();
    const languages = sheet.getByRole('list', { name: 'Language' });
    const english = languages.getByRole('link', { name: 'English' });
    const romanian = languages.getByRole('link', { name: 'Română' });
    await expect(english).toHaveAttribute('aria-current', 'true');
    await expect(english).toHaveAttribute('lang', 'en');
    // A tick, a heavier word and a ground; the others have none of the three.
    await expect(english.locator('svg')).toHaveCount(1);
    await expect(romanian).toHaveAttribute('lang', 'ro');
    await expect(romanian).not.toHaveAttribute('aria-current');
    await expect(romanian.locator('svg')).toHaveCount(0);
    const weight = (row: Locator): Promise<number> =>
      row.evaluate((element) => Number(getComputedStyle(element).fontWeight));
    expect(await weight(english)).toBeGreaterThan(await weight(romanian));

    await romanian.click();

    await expect(page).toHaveURL(`${PREVIEW}?lang=ro`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
    await page.getByRole('button', { name: 'Meniu' }).click();
    const menu = page.getByRole('dialog', { name: 'Meniu' });
    await expect(menu.getByRole('link', { name: /^Pregătește-te/ })).toBeVisible();
    await expect(button).toHaveText(/^\s*Setări\s*Română, la fel ca dispozitivul\s*$/);
    await button.click();
    await expect(sheet).toHaveAccessibleName('Setări');
    await expect(sheet.getByRole('link', { name: 'Română' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await expect(sheet.getByRole('link', { name: 'English' })).not.toHaveAttribute('aria-current');
  });

  test('changes the appearance from the menu, and gives it back to the device', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    const root = page.locator('html');
    await expect(root).not.toHaveAttribute('data-theme');
    const { button, sheet } = settingsAt(page, 'menu');
    const choose = async (name: string): Promise<void> => {
      await page.getByRole('button', { name: 'Menu' }).click();
      await button.click();
      await sheet.getByRole('link', { name, exact: true }).click();
    };

    await choose('Dark');
    await expect(root).toHaveAttribute('data-theme', 'dark');
    // Kept by the cookie, on an address that asks for nothing.
    await page.goto(PREVIEW);
    await expect(root).toHaveAttribute('data-theme', 'dark');
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(button).toHaveText(/English, dark/);
    await button.click();
    await expect(
      sheet.getByRole('list', { name: 'Appearance' }).locator('[aria-current="true"]'),
    ).toHaveText('Dark');

    await page.goto(PREVIEW);
    await choose('Same as the device');
    await page.goto(PREVIEW);
    await expect(root).not.toHaveAttribute('data-theme');
  });

  test('takes the glass once the page has scrolled, with a line under it and none around it', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    const bar = page.locator('[data-site-bar]');
    const glass = bar.locator('.rw-glass');
    await expect(bar).not.toHaveAttribute('data-scrolled');
    await expect(glass).toHaveCSS('opacity', '0');

    await page.evaluate(() => {
      window.scrollTo(0, 400);
    });

    await expect(bar).toHaveAttribute('data-scrolled', '');
    await expect(glass).toHaveCSS('opacity', '1');
    await expect(glass).toHaveCSS('border-bottom-width', '1px');
    await expect(glass).toHaveCSS('border-top-width', '0px');
    await expect(glass).toHaveCSS('border-left-width', '0px');
    await expect(glass).toHaveCSS('border-top-left-radius', '0px');
    // A bar, not a card: no rim drawn inside its edges.
    expect(await glass.evaluate((element) => getComputedStyle(element).boxShadow)).not.toContain(
      'inset',
    );
  });

  // docs/slices/P1-23.md, section 2: the bar of a phone has the sign-in in its place.
  test("shows the bar's apply action only when the page's own has left the screen, in the room it kept", async ({
    page,
  }) => {
    await page.setViewportSize(TABLET);
    await page.goto(PREVIEW);
    await settled(page);
    const pill = page.locator('[data-bar-apply]');
    const wordmark = page.locator('[data-wordmark]');
    await expect(pill).toBeHidden();
    const kept = { pill: await box(pill), wordmark: await box(wordmark) };

    await scrollPastTheHero(page);

    await expect(pill).toHaveText('Apply');
    await expect(pill).toHaveAttribute('href', '#apply');
    // Nothing made room for it: hidden, it keeps its width before the controls, which end on the edge of the bar then.
    expect((await box(pill)).width).toBe(kept.pill.width);
    expect(await box(wordmark)).toEqual(kept.wordmark);

    await page.evaluate(() => {
      window.scrollTo(0, 0);
    });
    await expect(pill).toBeHidden();
  });

  test('starts with that action hidden before its script has looked, and shows it after a wait if the script never does', async ({
    page,
  }) => {
    await page.setViewportSize(TABLET);
    await page.goto(PREVIEW);
    await settled(page);
    const pill = page.locator('[data-bar-apply]');

    // The bar as the style sheet alone shows it, without the marks the script leaves on it.
    await page.locator('[data-site-bar]').evaluate((bar) => {
      bar.removeAttribute('data-pill-ready');
      bar.removeAttribute('data-pill-hidden');
    });

    await expect(pill).toBeHidden();
    // Two seconds in, still hidden; the style sheet waits four before it gives the pill up.
    await page.waitForTimeout(2000);
    await expect(pill).toBeHidden();
    await expect(pill).toBeVisible({ timeout: 4000 });
  });

  test('keeps a flat fill on the main action of the page', async ({ page }) => {
    await page.goto(PREVIEW);

    // Depth belongs to what floats (docs/plan/05-design.md §2).
    const shadow = await page
      .locator('[data-apply-anchor]')
      .evaluate((element) => getComputedStyle(element).boxShadow);
    expect(shadow).toMatch(NO_SHADOW);
  });

  test('lets a keyboard skip to the content, with the one focus ring of the frame', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    const skip = page.getByRole('link', { name: 'Skip to content' });
    // The first link of the page. It is focused here directly: which key reaches a link is the browser's
    // setting, not the page's.
    await expect(page.getByRole('link').first()).toHaveText('Skip to content');
    // Out of sight until it has the focus: a box of one pixel.
    expect((await box(skip)).width).toBeLessThanOrEqual(1);

    await skip.focus();
    await expect(skip).toBeInViewport();
    await expect(skip).toHaveCSS('outline-color', INK);
    await expect(skip).toHaveCSS('outline-style', 'solid');
    await expect(skip).toHaveCSS('outline-width', '2px');
    // It lies over the whole wordmark, not over a part of it.
    const shown = await box(skip);
    const wordmark = await box(page.locator('[data-wordmark]'));
    expect(shown.height).toBeGreaterThanOrEqual(TARGET);
    expect(shown.x).toBeLessThanOrEqual(wordmark.x);
    expect(rightOf(shown)).toBeGreaterThanOrEqual(rightOf(wordmark));
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(`${PREVIEW}#main`);
  });

  test.describe('where scripts do not run', () => {
    test.use({ javaScriptEnabled: false });

    test('keeps the apply action of the bar in view and still opens the menu and its Settings', async ({
      page,
    }) => {
      await page.setViewportSize(TABLET);
      await page.goto(PREVIEW);

      await expect(page.locator('[data-bar-apply]')).toBeVisible();
      await page.getByRole('button', { name: 'Menu' }).click();
      await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
      const { button, sheet } = settingsAt(page, 'menu');
      await button.click();
      await sheet.getByRole('link', { name: 'Español' }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    });
  });
});

/** The bar's three parts on a phone. */
async function barParts(page: Page): Promise<{ wordmark: Box; door: Box; button: Box }> {
  return {
    wordmark: await box(page.locator('[data-wordmark]')),
    door: await box(doorOf(page)),
    button: await box(page.locator('[data-menu-button]')),
  };
}

// docs/plan/05-design.md §5: a label holds 18 characters at most; the name is the organisation's own.
test.describe('a name or a label too long for one line of the bar', () => {
  const LONG_NAME = 'Harvest Road Mission for Youth';
  const LONG_LABEL = 'Apply for the camp';

  for (const width of [375, 320]) {
    test.describe(`on a screen ${String(width)} wide`, () => {
      test.use({ viewport: { width, height: 667 } });

      test('runs a long name onto further lines beside the sign-in and the menu button', async ({
        page,
      }) => {
        await page.goto(`${PREVIEW}?long&lang=ro`);

        const { wordmark, door, button } = await barParts(page);
        expect(rightOf(wordmark)).toBeLessThanOrEqual(door.x);
        expect(rightOf(door)).toBeLessThanOrEqual(button.x);
        expect(wordmark.height).toBeGreaterThan(TARGET);
        expect(await fitsTheScreen(page)).toBe(true);
      });

      // "Deschide aplicația" has the 18 characters a label may have.
      test('holds the longest way into the app beside a name of thirty characters', async ({
        page,
      }) => {
        expect(LONG_NAME).toHaveLength(30);
        await signedIn(page, 'yes');
        await page.goto(`${PREVIEW}?lang=ro`);
        // The name is the deployment's own, so the limit is reached here by writing it in.
        await page.locator('[data-wordmark]').evaluate((wordmark, name) => {
          wordmark.textContent = name;
        }, LONG_NAME);

        await expect(doorOf(page)).toHaveAccessibleName('Deschide aplicația');
        const { wordmark, door, button } = await barParts(page);
        expect(rightOf(wordmark)).toBeLessThanOrEqual(door.x);
        expect(rightOf(door)).toBeLessThanOrEqual(button.x);
        // The words stay on one line, whole; under 22 rem a person stands for them.
        expect(door.height).toBe(TARGET);
        expect(
          await doorOf(page).evaluate((element) => element.scrollWidth <= element.clientWidth),
        ).toBe(true);
        expect(await fitsTheScreen(page)).toBe(true);
      });
    });
  }

  test("holds the apply action's label at its limit in the first bar that has it", async ({
    page,
  }) => {
    expect(LONG_LABEL).toHaveLength(18);
    await page.setViewportSize({ width: 640, height: 900 });
    await page.goto(PREVIEW);
    await page.evaluate(
      ([name, label]) => {
        const wordmark = document.querySelector('[data-wordmark]');
        const pill = document.querySelector('[data-bar-apply]');
        if (!wordmark || !pill) throw new Error('The bar is not there.');
        wordmark.textContent = name;
        pill.textContent = label;
      },
      [LONG_NAME, LONG_LABEL] as const,
    );
    await scrollPastTheHero(page);

    const { wordmark, door, button } = await barParts(page);
    const pill = await box(page.locator('[data-bar-apply]'));
    expect(rightOf(wordmark)).toBeLessThanOrEqual(door.x);
    expect(rightOf(door)).toBeLessThanOrEqual(pill.x);
    expect(rightOf(pill)).toBeLessThanOrEqual(button.x);
    expect(pill.height).toBe(TARGET);
    expect(await fitsTheScreen(page)).toBe(true);
  });
});

// WCAG 1.4.4: the bar reads its own width in the size of the text, so a larger text gives it the parts of a phone.
test.describe('the frame with the text at 200%', () => {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [320, 640],
  ] as const) {
    test(`scrolls nothing sideways at ${String(width)} px, with the menu and Settings in reach`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await page.goto(`${PREVIEW}?lang=ro`);
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '200%';
      });
      expect(await fitsTheScreen(page)).toBe(true);
      const { wordmark, door, button } = await barParts(page);
      expect(rightOf(wordmark)).toBeLessThanOrEqual(door.x);
      expect(rightOf(door)).toBeLessThanOrEqual(button.x);
      await expect(doorOf(page)).toHaveAccessibleName('Autentifică-te');

      await page.locator('[data-menu-button]').click();
      const { button: settings, sheet } = settingsAt(page, 'menu');
      await settings.click();
      await expect(sheet).toBeVisible();
      // The sheet leaves a part of the page over itself to press on, and scrolls to its last row.
      expect((await box(sheet)).y).toBeGreaterThan(0);
      await sheet.getByRole('link', { name: 'La fel ca dispozitivul' }).scrollIntoViewIfNeeded();
      await expect(sheet.getByRole('link', { name: 'La fel ca dispozitivul' })).toBeInViewport();
      expect(await sheet.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      );
    });
  }
});

test.describe('the frame on a wide screen', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test('shows two pages and donate, Settings, the sign-in, and no menu button', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    const bar = page.getByRole('banner');

    await expect(bar.getByRole('navigation', { name: 'Main menu' }).getByRole('link')).toHaveText([
      'Get ready',
      'About us',
      'Donate',
    ]);
    // A drawing with a name: the one button of the bar until the menu's is needed.
    await expect(bar.getByRole('button')).toHaveCount(1);
    await expect(bar.getByRole('button')).toHaveAccessibleName('Settings');
    const settings = await box(settingsAt(page, 'bar').button);
    expect(settings.width).toBeGreaterThanOrEqual(TARGET);
    expect(settings.height).toBeGreaterThanOrEqual(TARGET);
    await expect(bar.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      `${APP_ORIGIN}/`,
    );
    await expect(bar.getByRole('button', { name: 'Menu' })).toBeHidden();
  });

  test('ends its bar in the apply pill, after Settings and the sign-in', async ({ page }) => {
    await page.goto(PREVIEW);
    await scrollPastTheHero(page);
    const bar = page.getByRole('banner');
    const width = page.viewportSize()?.width ?? 0;

    const wordmark = await box(bar.locator('[data-wordmark]'));
    const donate = await box(bar.getByRole('link', { name: 'Donate' }));
    const settings = await box(settingsAt(page, 'bar').button);
    const door = await box(doorOf(page));
    const pill = await box(bar.locator('[data-bar-apply]'));
    expect(rightOf(donate)).toBeLessThanOrEqual(settings.x);
    expect(rightOf(settings)).toBeLessThanOrEqual(door.x);
    expect(rightOf(door)).toBeLessThanOrEqual(pill.x);
    expect(rightOf(pill)).toBeCloseTo(width - wordmark.x, 0);
  });

  test('ends on the same edge while the pill is hidden, and moves nothing but Settings and the sign-in when it appears', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    await settled(page);
    const bar = page.getByRole('banner');
    const width = page.viewportSize()?.width ?? 0;
    const wordmark = bar.locator('[data-wordmark]');
    const pages = bar.getByRole('navigation', { name: 'Main menu' });
    const edge = width - (await box(wordmark)).x;

    await expect(bar.locator('[data-bar-apply]')).toBeHidden();
    expect(Math.abs(rightOf(await box(doorOf(page))) - edge)).toBeLessThanOrEqual(0.5);
    const before = { wordmark: await box(wordmark), pages: await box(pages) };

    await scrollPastTheHero(page);

    expect(await box(wordmark)).toEqual(before.wordmark);
    expect(await box(pages)).toEqual(before.pages);
    expect(rightOf(await box(doorOf(page)))).toBeLessThan(edge - TARGET);
    expect(rightOf(await box(bar.locator('[data-bar-apply]')))).toBeCloseTo(edge, 0);
  });

  test('changes the language from the bar', async ({ page }) => {
    await page.goto(PREVIEW);
    const { button, sheet } = settingsAt(page, 'bar');

    await button.click();
    const english = sheet.getByRole('link', { name: 'English' });
    await expect(english).toHaveAttribute('aria-current', 'true');
    await expect(english.locator('svg')).toHaveCount(1);
    await expect(sheet.getByRole('link', { name: 'Español' }).locator('svg')).toHaveCount(0);
    await sheet.getByRole('link', { name: 'Español' }).click();

    await expect(page).toHaveURL(`${PREVIEW}?lang=es`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.getByRole('banner').getByRole('link', { name: 'Prepárate' })).toBeVisible();
  });

  test('ends in the sign-in on a site that has no apply action', async ({ page }) => {
    await page.goto(NOWHERE);
    const bar = page.getByRole('banner');
    const width = page.viewportSize()?.width ?? 0;
    const edge = width - (await box(bar.locator('[data-wordmark]'))).x;

    await expect(bar.locator('[data-bar-apply]')).toHaveCount(0);
    expect(Math.abs(rightOf(await box(doorOf(page))) - edge)).toBeLessThanOrEqual(0.5);
  });

  test('opens Settings as a small sheet under its button, inside the screen', async ({ page }) => {
    await page.goto(PREVIEW);
    await settled(page);
    const { button, sheet } = settingsAt(page, 'bar');
    await button.click();
    await settled(page);

    const opener = await box(button);
    const panel = await box(sheet);
    const width = page.viewportSize()?.width ?? 0;
    expect(panel.y).toBeGreaterThanOrEqual(opener.y + opener.height);
    expect(panel.x).toBeLessThanOrEqual(opener.x);
    expect(rightOf(panel)).toBeGreaterThanOrEqual(rightOf(opener));
    expect(rightOf(panel)).toBeLessThanOrEqual(width);
    expect(panel.width).toBeLessThanOrEqual(320);
    expect(await fitsTheScreen(page)).toBe(true);
    await expect(sheet.getByRole('link', { name: 'Same as the device' })).toBeInViewport();
  });

  test('takes the keyboard into Settings, and gives it back on Escape', async ({ page }) => {
    await page.goto(PREVIEW);
    const { button, sheet } = settingsAt(page, 'bar');
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(sheet).toBeVisible();
    // The sheet itself, so its name is read before its rows.
    await expect(sheet).toBeFocused();

    await keyTo(page, sheet.getByRole('link', { name: 'English' }));
    await keyTo(page, sheet.getByRole('link', { name: 'Same as the device' }));
    await keyTo(page, sheet.getByRole('button', { name: 'Close' }));
    await expect(sheet.getByRole('button', { name: 'Close' })).toBeInViewport();
    await page.keyboard.press('Escape');

    await expect(sheet).toBeHidden();
    await expect(button).toBeFocused();
    await expect(page).toHaveURL(PREVIEW);
  });

  test('closes Settings on a click elsewhere', async ({ page }) => {
    await page.goto(PREVIEW);
    const { button, sheet } = settingsAt(page, 'bar');
    await button.click();
    await expect(sheet).toBeVisible();
    await page.getByRole('heading', { level: 1 }).click();
    await expect(sheet).toBeHidden();
  });

  // The longest words of the bar are the Romanian and the Spanish ones, with the pill in view.
  for (const locale of ['en', 'ro', 'es'] as const) {
    test(`holds every part on one line of the bar at 1024 px (${locale})`, async ({ page }) => {
      await page.setViewportSize({ width: 1024, height: 768 });
      await page.goto(`${PREVIEW}?lang=${locale}`);
      await scrollPastTheHero(page);
      await standOnOneLine(page);
    });
  }

  test('lists the pages of the site in the footer with donate and the sign-in, then the legal pages', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    const footer = page.getByRole('contentinfo');

    await expect(footer.getByRole('navigation', { name: 'Footer' }).getByRole('link')).toHaveText([
      'Get ready',
      'About us',
      'Donate',
      'Sign in',
    ]);
    for (const name of ['Privacy', 'Terms']) {
      await expect(footer.getByRole('link', { name, exact: true })).toBeVisible();
    }
    await expect(footer.getByRole('button')).toHaveText(['Settings']);
    // Phones were given a footer of 1 170 px, a quarter of the page; a wide screen one of 870.
    expect((await box(footer)).height).toBeLessThanOrEqual(320);
    await expect(footer).toContainText(`© ${String(new Date().getFullYear())} ${ORGANISATION}`);
  });
});

// docs/slices/P1-23.md, section 2: the site knows one word, and two links of the frame follow it.
// The preview pages have no editor, so the bar of whoever may edit is measured on a page of the seeded site, which has
// one.
test.describe('the bar for whoever may edit, on a wide screen', { tag: HOME_TAG }, () => {
  test.use({ isMobile: false, hasTouch: false });
  test.beforeAll(resetHome);

  for (const locale of ['en', 'ro', 'es'] as const) {
    test(`holds "Edit this page" on the one line of the bar at 1024 px (${locale})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1024, height: 768 });
      await signedIn(page, 'edit');
      await page.goto(`${WEB_HOME_ORIGIN}/get-involved?lang=${locale}`);
      // Its foot, where no action of the page's own hides the bar's.
      await page.getByRole('contentinfo').scrollIntoViewIfNeeded();
      await expect(page.locator('[data-bar-apply]')).toBeVisible();
      await settled(page);
      await standOnOneLine(page, page.locator('[data-site-bar]').locator('[data-edit-page]'));
    });

    // "Edit this page" has its words from 76 rem of the bar, its pencil alone below: on a narrower bar the words pressed
    // the name onto a second line.
    test(`keeps the name of the site on one line at every desk (${locale})`, async ({ page }) => {
      await signedIn(page, 'edit');
      await page.goto(`${WEB_HOME_ORIGIN}/get-involved?lang=${locale}`);
      const bar = page.locator('[data-site-bar]');
      for (const width of [1216, 1312, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        expect((await box(bar.locator('[data-wordmark]'))).height, String(width)).toBe(TARGET);
        // The words are in reach of a screen reader at every width; drawn, they are wider than the box of a hidden text.
        const words = bar.locator('[data-edit-page] span');
        expect((await box(words)).width, String(width)).toBeGreaterThan(1);
      }
      await page.setViewportSize({ width: 1024, height: 768 });
      expect((await box(bar.locator('[data-edit-page] span'))).width).toBeLessThanOrEqual(1);
    });
  }
});

test.describe('the frame for whoever is signed in to the app', () => {
  test('has the way back into the app where the sign-in stood', async ({ page }) => {
    await signedIn(page, 'yes');
    await page.goto(PREVIEW);

    const door = doorOf(page);
    await expect(door).toHaveText('Open the app');
    await expect(door).toHaveAttribute('href', `${APP_ORIGIN}/`);
    await expect(page.getByRole('link', { name: 'Sign in' })).toHaveCount(0);
    await expect(page.locator('[data-edit-page]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Menu' }).click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu.getByRole('link', { name: 'Open the app' })).toBeVisible();
  });

  test('reads any other word as a visitor', async ({ page }) => {
    await page
      .context()
      .addCookies([{ name: 'signed-in', value: 'owner', url: WEB_ORIGIN, sameSite: 'Lax' }]);
    await page.goto(PREVIEW);

    await expect(doorOf(page)).toHaveText('Sign in');
  });

  // The preview pages have no editor: the way to one is held by apps/web/test/signed-in.render.test.ts, on every page,
  // and by About us here, which answers at its address on every instance.
  test('has "Edit this page" on a page that has an editor, for whoever may edit', async ({
    page,
  }) => {
    await signedIn(page, 'edit');
    await page.goto(`${WEB_ORIGIN}/about`);
    const address = `${APP_ORIGIN}/website/about`;
    await page.getByRole('button', { name: 'Menu' }).click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu.getByRole('link', { name: 'Edit this page' })).toHaveAttribute(
      'href',
      address,
    );

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${WEB_ORIGIN}/about`);
    const edit = page.getByRole('banner').getByRole('link', { name: 'Edit this page' });
    await expect(edit).toBeVisible();
    await expect(edit).toHaveAttribute('href', address);

    await page.goto(NOWHERE);
    await expect(page.locator('[data-edit-page]')).toHaveCount(0);
  });

  test('is kept by no cache for somebody else', async ({ request }) => {
    const visitor = await request.get(PREVIEW);
    expect(visitor.headers()['cache-control']).toBeUndefined();
    for (const word of ['yes', 'edit']) {
      const answer = await request.get(PREVIEW, { headers: { Cookie: `signed-in=${word}` } });
      expect(answer.headers()['cache-control']).toBe('private');
      const names = (answer.headers()['vary'] ?? '').split(',').map((name) => name.trim());
      expect(names).toContain('Cookie');
    }
  });
});

// docs/plan/05-design.md §11: WCAG 2.2 AA.
test.describe('accessibility of the frame', () => {
  for (const locale of ['en', 'ro', 'es'] as const) {
    test(`the preview page, its open menu and the Settings in it (${locale})`, async ({ page }) => {
      await page.goto(`${PREVIEW}?lang=${locale}`);
      expect(await a11yViolations(page)).toEqual([]);

      await page.locator('[data-menu-button]').click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await still(page);
      expect(await a11yViolations(page)).toEqual([]);

      const { button, sheet } = settingsAt(page, 'menu');
      await button.click();
      await expect(sheet).toBeVisible();
      await settled(page);
      expect(await a11yViolations(page)).toEqual([]);
    });

    test(`the page for an address without one (${locale})`, async ({ page }) => {
      await page.goto(`${NOWHERE}?lang=${locale}`);

      expect(await a11yViolations(page)).toEqual([]);
    });

    test(`that page in a filled frame, and its open menu (${locale})`, async ({ page }) => {
      await page.goto(`${PREVIEW_NOT_FOUND}?lang=${locale}`);
      expect(await a11yViolations(page)).toEqual([]);

      await page.locator('[data-menu-button]').click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await still(page);
      expect(await a11yViolations(page)).toEqual([]);
    });
  }

  test.describe('on a wide screen', () => {
    test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

    for (const appearance of ['light', 'dark'] as const) {
      test(`the preview page with Settings open, for whoever is signed in (${appearance})`, async ({
        page,
      }) => {
        await signedIn(page, 'edit');
        await page.goto(`${PREVIEW}?appearance=${appearance}`);
        const { button, sheet } = settingsAt(page, 'bar');
        await button.click();
        await expect(sheet).toBeVisible();
        await settled(page);

        expect(await a11yViolations(page)).toEqual([]);
      });
    }
  });
});
