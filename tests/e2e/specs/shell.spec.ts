import { a11yViolations } from '../support/a11y.ts';
import { expect, test } from '../support/fixtures.ts';
import { ORGANISATION, WEB_ORIGIN } from '../support/servers.ts';

const PREVIEW = `${WEB_ORIGIN}/preview/shell`;
const NOWHERE = `${WEB_ORIGIN}/an-address-without-a-page`;

test.describe('an address without a page', () => {
  test('answers 404 inside the frame, in plain words', async ({ page, blockedRequests }) => {
    const response = await page.goto(NOWHERE);

    expect(response?.status()).toBe(404);
    await expect(page).toHaveTitle(`Page not found · ${ORGANISATION}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
    await expect(page.getByRole('link', { name: 'Go to the home page' })).toHaveAttribute(
      'href',
      '/',
    );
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

  test('shows no navigation entry for a page the site does not have yet', async ({ page }) => {
    await page.goto(NOWHERE);

    await expect(page.getByRole('banner').getByRole('link')).toHaveText([ORGANISATION]);
    await expect(page.getByRole('contentinfo').getByRole('navigation')).toHaveCount(0);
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

  test('opens the menu with every page, donate and the languages', async ({ page }) => {
    await page.goto(PREVIEW);
    const button = page.getByRole('button', { name: 'Menu' });
    await expect(button).toHaveAttribute('aria-expanded', 'false');

    await button.click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(menu.getByRole('navigation').getByRole('link')).toHaveText([
      'Mission',
      'About',
      'Resources',
      'Get involved',
      'Rules & preparation',
      'Contact',
      'Donate',
    ]);
    await expect(menu.getByRole('list', { name: 'Language' }).getByRole('link')).toHaveText([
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

  test('closes the menu with its close button and with a tap outside it', async ({ page }) => {
    await page.goto(PREVIEW);
    const button = page.getByRole('button', { name: 'Menu' });
    const menu = page.getByRole('dialog', { name: 'Menu' });

    await button.click();
    await menu.getByRole('button', { name: 'Close' }).click();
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

    await menu.getByRole('link', { name: 'Donate' }).click();

    await expect(menu).toBeHidden();
    await expect(page).toHaveURL(`${PREVIEW}#donate`);
  });

  test('changes the language from the menu and marks the one in use', async ({ page }) => {
    await page.goto(PREVIEW);
    await page.getByRole('button', { name: 'Menu' }).click();
    const languages = page
      .getByRole('dialog', { name: 'Menu' })
      .getByRole('list', { name: 'Language' });
    await expect(languages.getByRole('link', { name: 'English' })).toHaveAttribute(
      'aria-current',
      'true',
    );

    await languages.getByRole('link', { name: 'Română' }).click();

    await expect(page).toHaveURL(`${PREVIEW}?lang=ro`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
    await page.getByRole('button', { name: 'Meniu' }).click();
    const menu = page.getByRole('dialog', { name: 'Meniu' });
    await expect(menu.getByRole('link', { name: 'Română' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await expect(menu.getByRole('link', { name: 'English' })).not.toHaveAttribute('aria-current');
    await expect(menu.getByRole('link', { name: 'Misiunea' })).toBeVisible();
  });

  test('takes the glass once the page has scrolled', async ({ page }) => {
    await page.goto(PREVIEW);
    const bar = page.locator('[data-site-bar]');
    await expect(bar).not.toHaveAttribute('data-scrolled');

    await page.evaluate(() => {
      window.scrollTo(0, 400);
    });

    await expect(bar).toHaveAttribute('data-scrolled', '');
    await expect(bar.locator('.rw-glass')).toHaveCSS('opacity', '1');
  });

  test("shows the bar's apply action only when the page's own has left the screen", async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    const pill = page.locator('[data-bar-apply]');
    await expect(pill).toHaveAttribute('data-hidden', '');
    await expect(pill).toHaveJSProperty('inert', true);

    await page.evaluate(() => {
      window.scrollTo(0, 900);
    });

    await expect(pill).not.toHaveAttribute('data-hidden');
    await expect(pill).toHaveJSProperty('inert', false);
    await expect(pill).toHaveText('Apply');
    await expect(pill).toHaveAttribute('href', '#apply');
  });

  test('lets a keyboard skip to the content', async ({ page }) => {
    await page.goto(PREVIEW);
    const skip = page.getByRole('link', { name: 'Skip to content' });
    // The first link of the page. It is focused here directly: which key reaches a link is the browser's
    // setting, not the page's.
    await expect(page.getByRole('link').first()).toHaveText('Skip to content');
    // Out of sight until it has the focus: a box of one pixel.
    expect((await skip.boundingBox())?.width).toBeLessThanOrEqual(1);

    await skip.focus();
    await expect(skip).toBeInViewport();
    expect((await skip.boundingBox())?.width).toBeGreaterThan(44);
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(`${PREVIEW}#main`);
  });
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

  test('changes the language from the bar', async ({ page }) => {
    await page.goto(PREVIEW);
    const languages = page.locator('[data-language-menu]');

    await languages.locator('summary').click();
    await expect(languages.getByRole('link', { name: 'English' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await languages.getByRole('link', { name: 'Español' }).click();

    await expect(page).toHaveURL(`${PREVIEW}?lang=es`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.getByRole('banner').getByRole('link', { name: 'La misión' })).toBeVisible();
  });

  test('closes the language list on Escape and on a click elsewhere', async ({ page }) => {
    await page.goto(PREVIEW);
    const languages = page.locator('[data-language-menu]');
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

  test('lists the pages of the site, donate and the legal pages in the footer', async ({
    page,
  }) => {
    await page.goto(PREVIEW);
    const footer = page.getByRole('contentinfo');

    await expect(footer.getByRole('navigation', { name: 'Footer' }).getByRole('link')).toHaveText([
      'Mission',
      'About',
      'Resources',
      'Get involved',
      'Rules & preparation',
      'Contact',
      'Donate',
      'Privacy',
      'Terms',
    ]);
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
  }

  test.describe('on a wide screen', () => {
    test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

    test('the preview page with the language list open', async ({ page }) => {
      await page.goto(PREVIEW);
      await page.locator('[data-language-menu] summary').click();

      expect(await a11yViolations(page)).toEqual([]);
    });
  });
});
