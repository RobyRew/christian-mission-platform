import type { Locator, Page } from '@playwright/test';

import { a11yViolations } from '../support/a11y.ts';
import { expect, test } from '../support/fixtures.ts';
import { ORGANISATION, WEB_ORIGIN } from '../support/servers.ts';

const PREVIEW = `${WEB_ORIGIN}/preview/shell`;
/** The page for an address without one, in a frame filled as the finished site will fill it. */
const PREVIEW_NOT_FOUND = `${WEB_ORIGIN}/preview/not-found`;
const NOWHERE = `${WEB_ORIGIN}/an-address-without-a-page`;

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
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running'),
  );
}

async function scrollPastTheHero(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.scrollTo(0, 900);
  });
  await expect(page.locator('[data-bar-apply]')).toBeVisible();
  await settled(page);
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
  // database, so its contact page alone. The preview page below draws the frame with every page.
  test('shows the pages the site has in the menu and the footer, and the languages', async ({
    page,
  }) => {
    await page.goto(NOWHERE);
    const bar = page.getByRole('banner');
    const footer = page.getByRole('contentinfo');

    // On a phone the bar holds the organisation's name and the menu button.
    await expect(bar.getByRole('link')).toHaveText([ORGANISATION]);
    await expect(bar.getByRole('button')).toHaveText(['Menu']);
    await expect(footer.getByRole('navigation', { name: 'Footer' }).getByRole('link')).toHaveText([
      'Contact',
      'Sign in',
    ]);
    // A wrong address is no dead end: the pages that exist are offered under the sentence.
    await expect(page.getByRole('main').getByRole('link')).toHaveText(['Contact', 'Home page']);
    await bar.getByRole('button', { name: 'Menu' }).click();
    await expect(
      page.getByRole('dialog', { name: 'Menu' }).getByRole('navigation').getByRole('link'),
    ).toHaveText(['Contact']);
    await page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Close' }).click();
    // One control for the languages, however many there are: its list opens from it.
    const languages = footer.locator('[data-language-menu]');
    await expect(languages.locator('summary')).toHaveAccessibleName(/^Language:\s?English$/);
    await expect(languages.locator('a')).toHaveCount(3);
    await expect(languages.locator('a').first()).toBeHidden();
    await languages.locator('summary').click();
    await expect(languages.getByRole('list', { name: 'Language' }).getByRole('link')).toHaveText([
      'English',
      'Română',
      'Español',
    ]);
  });

  test('keeps the navigation, the menu and donate once the site has them', async ({ page }) => {
    const response = await page.goto(PREVIEW_NOT_FOUND);

    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
    await page.getByRole('button', { name: 'Menu' }).click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu.getByRole('navigation').getByRole('link')).toHaveText([
      'Mission',
      'About',
      'Get involved',
      'Calendar',
      'Resources',
      'Rules & packing',
      'Testimonials',
      'Gallery',
      'Contact',
    ]);
    await expect(menu.getByRole('link', { name: 'Donate' })).toBeVisible();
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

  test('shows the wordmark and the menu button, and keeps the links for the menu', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    const bar = page.getByRole('banner');

    await expect(bar.getByRole('link', { name: `${ORGANISATION}, home page` })).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Menu' })).toBeVisible();
    await expect(bar.getByRole('link', { name: 'Mission', exact: true })).toBeHidden();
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

  test('opens the menu with the pages of the site, donate and the languages', async ({ page }) => {
    await page.goto(PREVIEW);
    const button = page.getByRole('button', { name: 'Menu' });
    await expect(button).toHaveAttribute('aria-expanded', 'false');

    await button.click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    // The legal pages are the footer's.
    await expect(menu.getByRole('navigation').getByRole('link')).toHaveText([
      'Mission',
      'About',
      'Get involved',
      'Calendar',
      'Resources',
      'Rules & packing',
      'Testimonials',
      'Gallery',
      'Contact',
    ]);
    // The foot of the sheet stays in sight: the site's action, then donate, the sign-in and the language.
    const foot = menu.locator('[data-menu-foot]');
    await expect(foot.getByRole('link', { name: 'Apply', exact: true })).toBeInViewport();
    await expect(foot.getByRole('link', { name: 'Donate' })).toBeInViewport();
    await expect(foot.getByRole('link', { name: 'Sign in' })).toBeInViewport();
    // The languages are one control that opens their list, not a link for each.
    const languages = menu.locator('[data-language-menu]');
    await expect(languages).toHaveCount(1);
    await expect(languages.locator('summary')).toHaveAccessibleName(/^Language:\s?English$/);
    await expect(languages.locator('a').first()).toBeHidden();
    await languages.locator('summary').click();
    await expect(languages.getByRole('list', { name: 'Language' }).getByRole('link')).toHaveText([
      'English',
      'Română',
      'Español',
    ]);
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

  test('closes the menu with a close button a finger can hit, and with a tap outside it', async ({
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
    await close.click();
    await expect(menu).toBeHidden();

    await button.click();
    await expect(menu).toBeVisible();
    await page.mouse.click(20, 20);
    await expect(menu).toBeHidden();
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

    await menu.getByRole('navigation').getByRole('link', { name: 'Mission', exact: true }).click();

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
    const control = page.getByRole('dialog', { name: 'Menu' }).locator('[data-language-menu]');
    await control.locator('summary').click();
    const languages = control.getByRole('list', { name: 'Language' });
    const english = languages.getByRole('link', { name: 'English' });
    await expect(english).toHaveAttribute('aria-current', 'true');
    await expect(english).toHaveAttribute('lang', 'en');
    // A check mark and the ink; the others in a quieter ink and without a mark.
    await expect(english.locator('svg')).toHaveCount(1);
    await expect(english).toHaveCSS('color', INK);
    await expect(languages.getByRole('link', { name: 'Română' })).not.toHaveCSS('color', INK);
    await expect(languages.getByRole('link', { name: 'Română' })).toHaveAttribute('lang', 'ro');
    await expect(languages.getByRole('link', { name: 'Română' }).locator('svg')).toHaveCount(0);

    await languages.getByRole('link', { name: 'Română' }).click();

    await expect(page).toHaveURL(`${PREVIEW}?lang=ro`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
    await page.getByRole('button', { name: 'Meniu' }).click();
    const menu = page.getByRole('dialog', { name: 'Meniu' });
    await expect(menu.locator('[data-language-menu] summary')).toHaveAccessibleName(
      /^Limbă:\s?Română$/,
    );
    await menu.locator('[data-language-menu] summary').click();
    await expect(menu.getByRole('link', { name: 'Română' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await expect(menu.getByRole('link', { name: 'English' })).not.toHaveAttribute('aria-current');
    await expect(menu.getByRole('link', { name: 'Misiunea' })).toBeVisible();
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

  test("shows the bar's apply action only when the page's own has left the screen, in the place it kept", async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    await settled(page);
    const pill = page.locator('[data-bar-apply]');
    const wordmark = page.locator('[data-wordmark]');
    await expect(pill).toBeHidden();
    const kept = { pill: await box(pill), wordmark: await box(wordmark) };

    await scrollPastTheHero(page);

    await expect(pill).toHaveText('Apply');
    await expect(pill).toHaveAttribute('href', '#apply');
    // Nothing made room for it: it stands where it stood, and so does the wordmark.
    expect(await box(pill)).toEqual(kept.pill);
    expect(await box(wordmark)).toEqual(kept.wordmark);

    await page.evaluate(() => {
      window.scrollTo(0, 0);
    });
    await expect(pill).toBeHidden();
  });

  test('starts with that action hidden before its script has looked, and shows it after a wait if the script never does', async ({
    page,
  }) => {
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

    test('keeps the apply action of the bar in view and still opens the menu', async ({ page }) => {
      await page.goto(PREVIEW);

      await expect(page.locator('[data-bar-apply]')).toBeVisible();
      await page.getByRole('button', { name: 'Menu' }).click();
      await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
    });
  });
});

/** The bar's three parts on a phone, once the apply pill is in view. */
async function barParts(page: Page): Promise<{ wordmark: Box; pill: Box; button: Box }> {
  return {
    wordmark: await box(page.locator('[data-wordmark]')),
    pill: await box(page.locator('[data-bar-apply]')),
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

      test('runs a long name onto further lines beside the pill and the menu button', async ({
        page,
      }) => {
        await page.goto(`${PREVIEW}?long&lang=ro`);
        await scrollPastTheHero(page);

        const { wordmark, pill, button } = await barParts(page);
        expect(rightOf(wordmark)).toBeLessThanOrEqual(pill.x);
        expect(rightOf(pill)).toBeLessThanOrEqual(button.x);
        expect(wordmark.height).toBeGreaterThan(TARGET);
        expect(await fitsTheScreen(page)).toBe(true);
      });

      test('holds a label at its limit beside a name of thirty characters', async ({ page }) => {
        expect(LONG_LABEL).toHaveLength(18);
        expect(LONG_NAME).toHaveLength(30);
        await page.goto(PREVIEW);
        // The words of the bar are the site's own, so the limit is reached here by writing them in.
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

        const { wordmark, pill, button } = await barParts(page);
        expect(rightOf(wordmark)).toBeLessThanOrEqual(pill.x);
        expect(rightOf(pill)).toBeLessThanOrEqual(button.x);
        // The label stays on one line, whole.
        expect(pill.height).toBe(TARGET);
        expect(
          await page
            .locator('[data-bar-apply]')
            .evaluate((element) => element.scrollWidth <= element.clientWidth),
        ).toBe(true);
        expect(await fitsTheScreen(page)).toBe(true);
      });
    });
  }
});

test.describe('the frame on a wide screen', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test('shows four links, donate and the language, and no menu button', async ({ page }) => {
    await page.goto(PREVIEW);
    const bar = page.getByRole('banner');

    await expect(bar.getByRole('navigation', { name: 'Main menu' }).getByRole('link')).toHaveText([
      'Mission',
      'About',
      'Resources',
      'Get involved',
    ]);
    await expect(bar.getByRole('link', { name: 'Donate' })).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Menu' })).toBeHidden();
  });

  test('ends its bar in the apply pill, after donate and the language switch', async ({ page }) => {
    await page.goto(PREVIEW);
    await scrollPastTheHero(page);
    const bar = page.getByRole('banner');
    const width = page.viewportSize()?.width ?? 0;

    const wordmark = await box(bar.locator('[data-wordmark]'));
    const donate = await box(bar.getByRole('link', { name: 'Donate' }));
    const language = await box(bar.locator('[data-language-menu] summary'));
    const pill = await box(bar.locator('[data-bar-apply]'));
    expect(rightOf(donate)).toBeLessThanOrEqual(language.x);
    expect(rightOf(language)).toBeLessThanOrEqual(pill.x);
    expect(rightOf(pill)).toBeCloseTo(width - wordmark.x, 0);
  });

  test('ends on the same edge while the pill is hidden, and moves nothing but the two links when it appears', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    await settled(page);
    const bar = page.getByRole('banner');
    const width = page.viewportSize()?.width ?? 0;
    const wordmark = bar.locator('[data-wordmark]');
    const pages = bar.getByRole('navigation', { name: 'Main menu' });
    const chevron = bar.locator('[data-language-menu] summary svg:last-child');
    const edge = width - (await box(wordmark)).x;

    await expect(bar.locator('[data-bar-apply]')).toBeHidden();
    expect(Math.abs((await strokesEnd(chevron)) - edge)).toBeLessThanOrEqual(0.5);
    const before = { wordmark: await box(wordmark), pages: await box(pages) };

    await scrollPastTheHero(page);

    expect(await box(wordmark)).toEqual(before.wordmark);
    expect(await box(pages)).toEqual(before.pages);
    expect(rightOf(await box(chevron))).toBeLessThan(edge - TARGET);
    expect(rightOf(await box(bar.locator('[data-bar-apply]')))).toBeCloseTo(edge, 0);
  });

  test('changes the language from the bar', async ({ page }) => {
    await page.goto(PREVIEW);
    const languages = page.getByRole('banner').locator('[data-language-menu]');
    await expect(languages.locator('summary')).toHaveAccessibleName(/^Language:\s?English$/);
    await expect(languages.locator('summary svg')).toHaveCount(2);

    await languages.locator('summary').click();
    const english = languages.getByRole('link', { name: 'English' });
    await expect(english).toHaveAttribute('aria-current', 'true');
    await expect(english.locator('svg')).toHaveCount(1);
    await expect(languages.getByRole('link', { name: 'Español' }).locator('svg')).toHaveCount(0);
    await languages.getByRole('link', { name: 'Español' }).click();

    await expect(page).toHaveURL(`${PREVIEW}?lang=es`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.getByRole('banner').getByRole('link', { name: 'La misión' })).toBeVisible();
  });

  test('ends in the language switch, by its chevron, on a site that has no apply action', async ({
    page,
  }) => {
    await page.goto(NOWHERE);
    const bar = page.getByRole('banner');
    const width = page.viewportSize()?.width ?? 0;
    const edge = width - (await box(bar.locator('[data-wordmark]'))).x;

    await expect(bar.locator('[data-bar-apply]')).toHaveCount(0);
    const end = await strokesEnd(bar.locator('[data-language-menu] summary svg:last-child'));
    expect(Math.abs(end - edge)).toBeLessThanOrEqual(0.5);
  });

  // At the top of the page the switch is the last control, on the edge of the content.
  test('opens the language list under its trigger, as wide as it, inside the screen', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    await settled(page);
    const menu = page.getByRole('banner').locator('[data-language-menu]');
    await menu.locator('summary').click();

    const trigger = await box(menu.locator('summary'));
    const panel = await box(menu.locator('ul'));
    // The panel's line lies outside the trigger's box, one pixel at each side.
    expect(panel.x).toBeCloseTo(trigger.x - 1, 0);
    expect(rightOf(panel)).toBeCloseTo(rightOf(trigger) + 1, 0);
    expect(await fitsTheScreen(page)).toBe(true);

    const marks = await menu.evaluate((element) => {
      const leftOfText = (node: Node | null | undefined): number => {
        if (!node) throw new Error('No text to measure.');
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getBoundingClientRect().left;
      };
      const rightOfIcon = (icon: Element | null): number => {
        if (!icon) throw new Error('No icon to measure.');
        return icon.getBoundingClientRect().right;
      };
      return {
        trigger: leftOfText(
          element.querySelector('summary span:not(.sr-only) span:not(.invisible)'),
        ),
        rows: [...element.querySelectorAll('li a')].map((row) =>
          leftOfText([...row.childNodes].find((child) => child.nodeType === Node.TEXT_NODE)),
        ),
        chevron: rightOfIcon(element.querySelector('summary svg:last-child')),
        check: rightOfIcon(element.querySelector('li a[aria-current] svg')),
      };
    });
    // A row's name stands under the trigger's name, past the globe, and the mark of the current row under the chevron.
    expect(marks.rows).toHaveLength(3);
    for (const row of marks.rows) expect(row).toBeCloseTo(marks.trigger, 0);
    expect(marks.check).toBeCloseTo(marks.chevron, 0);
    await expect(menu.locator('li a[aria-current] svg')).toBeInViewport();
  });

  test('keeps the trigger of the language list as wide in every language', async ({ page }) => {
    const widths: number[] = [];
    for (const locale of ['en', 'ro', 'es']) {
      await page.goto(`${PREVIEW}?lang=${locale}`);
      widths.push(
        (await box(page.getByRole('banner').locator('[data-language-menu] summary'))).width,
      );
    }

    expect(new Set(widths.map((width) => Math.round(width))).size).toBe(1);
  });

  test('closes the language list on Escape and on a click elsewhere', async ({ page }) => {
    await page.goto(PREVIEW);
    const languages = page.getByRole('banner').locator('[data-language-menu]');
    const summary = languages.locator('summary');

    await summary.click();
    await expect(languages).toHaveAttribute('open', '');
    await page.keyboard.press('Escape');
    await expect(languages).not.toHaveAttribute('open');
    await expect(summary).toBeFocused();

    await summary.click();
    await page.getByRole('heading', { level: 1 }).click();
    await expect(languages).not.toHaveAttribute('open');
  });

  test('lists the pages of the site in the footer with donate and the sign-in, then the legal pages', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    const footer = page.getByRole('contentinfo');

    await expect(footer.getByRole('navigation', { name: 'Footer' }).getByRole('link')).toHaveText([
      'Mission',
      'About',
      'Resources',
      'Get involved',
      'Rules & packing',
      'Calendar',
      'Testimonials',
      'Gallery',
      'Contact',
      'Donate',
      'Sign in',
    ]);
    for (const name of ['Privacy', 'Terms']) {
      await expect(footer.getByRole('link', { name, exact: true })).toBeVisible();
    }
    // Phones were given a footer of 1 170 px, a quarter of the page; a wide screen one of 870.
    expect((await box(footer)).height).toBeLessThanOrEqual(320);
    await expect(footer).toContainText(`© ${String(new Date().getFullYear())} ${ORGANISATION}`);
  });
});

// docs/plan/05-design.md §11: WCAG 2.2 AA.
test.describe('accessibility of the frame', () => {
  for (const locale of ['en', 'ro', 'es'] as const) {
    test(`the preview page and its open menu (${locale})`, async ({ page }) => {
      await page.goto(`${PREVIEW}?lang=${locale}`);
      expect(await a11yViolations(page)).toEqual([]);

      await page.locator('[data-menu-button]').click();
      await expect(page.getByRole('dialog')).toBeVisible();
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
      expect(await a11yViolations(page)).toEqual([]);
    });
  }

  test.describe('on a wide screen', () => {
    test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

    test('the preview page with the language list open', async ({ page }) => {
      await page.goto(PREVIEW);
      await page.getByRole('banner').locator('[data-language-menu] summary').click();

      expect(await a11yViolations(page)).toEqual([]);
    });
  });
});
