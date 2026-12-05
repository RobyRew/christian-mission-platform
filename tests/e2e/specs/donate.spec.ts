import type { Locator, Page } from '@playwright/test';

import { a11yViolations } from '../support/a11y.ts';
import { expect, test } from '../support/fixtures.ts';
import { WEB_LIVE_ORIGIN, WEB_ORIGIN } from '../support/servers.ts';

const PREVIEW = `${WEB_ORIGIN}/preview/shell`;
const NOWHERE = `${WEB_ORIGIN}/an-address-without-a-page`;
/** The same address on the instance that has the donate setting. */
const NOWHERE_CONFIGURED = `${WEB_LIVE_ORIGIN}/an-address-without-a-page`;

const PROVIDER = 'https://www.paypal.com/cgi-bin/webscr';
const PREVIEW_ID = 'PREVIEWBUTTON1';
const CONFIGURED_ID = 'TESTBUTTON0001';

const WIDE = { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false } as const;

type Place = 'bar' | 'menu' | 'footer' | 'first screen';

/** The two hidden fields a donate form carries, in order. */
const fieldsFor = (id: string): string[][] => [
  ['hidden', 'cmd', '_s-xclick'],
  ['hidden', 'hosted_button_id', id],
];

/** The donate button of a place on the page; the menu sheet is opened first. */
async function donateIn(page: Page, place: Place): Promise<Locator> {
  switch (place) {
    case 'bar':
      return page.getByRole('banner').getByRole('button', { name: 'Donate' });
    case 'menu':
      await page.getByRole('button', { name: 'Menu' }).click();
      return page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Donate' });
    case 'footer':
      return page.getByRole('contentinfo').getByRole('button', { name: 'Donate' });
    case 'first screen':
      return page.getByRole('main').getByRole('button', { name: 'Donate' });
  }
}

/** The form a button belongs to. */
const formOf = (button: Locator): Locator => button.locator('xpath=ancestor::form[1]');

function fieldsOf(form: Locator): Promise<string[][]> {
  return form.evaluate((element) =>
    [...element.querySelectorAll('input')].map((input) => [input.type, input.name, input.value]),
  );
}

async function expectFormFor(button: Locator, id: string): Promise<void> {
  const form = formOf(button);
  await expect(form).toHaveAttribute('method', /^post$/i);
  await expect(form).toHaveAttribute('action', PROVIDER);
  await expect(form).toHaveAttribute('target', '_top');
  expect(await fieldsOf(form)).toEqual(fieldsFor(id));
}

interface Post {
  method: string;
  url: string;
  body: string | null;
}

/** Every request to the payment provider the page makes from now on. The fixture stops each before it leaves. */
function recordProviderRequests(page: Page): Post[] {
  const seen: Post[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith('https://www.paypal.com/')) {
      seen.push({ method: request.method(), url: request.url(), body: request.postData() });
    }
  });
  return seen;
}

async function expectOnePostWithTheTwoFields(
  seen: Post[],
  blockedRequests: string[],
  id: string,
): Promise<void> {
  await expect.poll(() => seen.length).toBe(1);
  // One, and no second one a moment later: a form sent twice would post again.
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(seen).toHaveLength(1);
  const [post] = seen;
  expect(post?.method).toBe('POST');
  expect(post?.url).toBe(PROVIDER);
  expect([...new URLSearchParams(post?.body ?? '').entries()]).toEqual([
    ['cmd', '_s-xclick'],
    ['hosted_button_id', id],
  ]);
  expect(blockedRequests).toEqual([PROVIDER]);
}

/** The font, the colour, the height and the padding of an element. */
function look(element: Locator): Promise<Record<string, string | number>> {
  return element.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      color: style.color,
      height: node.getBoundingClientRect().height,
      paddingTop: style.paddingTop,
      paddingRight: style.paddingRight,
      paddingBottom: style.paddingBottom,
      paddingLeft: style.paddingLeft,
    };
  });
}

test.describe('the donate action on a site that has the setting', () => {
  test('is a button in the menu sheet and the footer of a phone, carrying the configured id', async ({
    page,
  }) => {
    await page.goto(NOWHERE_CONFIGURED);

    await expect(page.getByRole('banner').getByRole('button', { name: 'Donate' })).toBeHidden();
    await expectFormFor(await donateIn(page, 'menu'), CONFIGURED_ID);
    await expectFormFor(await donateIn(page, 'footer'), CONFIGURED_ID);
  });

  test.describe('on a wide screen', () => {
    test.use(WIDE);

    test('is a button in the bar and the footer, carrying the configured id', async ({ page }) => {
      await page.goto(NOWHERE_CONFIGURED);

      const bar = await donateIn(page, 'bar');
      await expect(bar).toBeVisible();
      await expectFormFor(bar, CONFIGURED_ID);
      await expectFormFor(await donateIn(page, 'footer'), CONFIGURED_ID);
    });
  });
});

const PHONE_PLACES: Place[] = ['menu', 'footer', 'first screen'];
const WIDE_PLACES: Place[] = ['bar', 'footer', 'first screen'];

for (const [screen, places, options] of [
  ['phone', PHONE_PLACES, {}],
  ['wide screen', WIDE_PLACES, WIDE],
] as const) {
  test.describe(`the donate action on the preview page, on a ${screen}`, () => {
    test.use(options);

    for (const place of places) {
      test(`${place}: a form posting the two fields to the provider`, async ({ page }) => {
        await page.goto(PREVIEW);

        await expectFormFor(await donateIn(page, place), PREVIEW_ID);
      });

      test(`${place}: sends one POST with exactly those fields`, async ({
        page,
        blockedRequests,
      }) => {
        await page.goto(PREVIEW);
        const seen = recordProviderRequests(page);
        const button = await donateIn(page, place);

        await button.click();

        await expectOnePostWithTheTwoFields(seen, blockedRequests, PREVIEW_ID);
      });

      test.describe('with scripts switched off', () => {
        test.use({ javaScriptEnabled: false });

        test(`${place}: sends one POST with exactly those fields`, async ({
          page,
          blockedRequests,
        }) => {
          await page.goto(PREVIEW);
          const seen = recordProviderRequests(page);
          const button = await donateIn(page, place);

          await button.click();

          await expectOnePostWithTheTwoFields(seen, blockedRequests, PREVIEW_ID);
        });
      });
    }
  });
}

test.describe('requests of a page that has the action', () => {
  test('go to no other host before the action is used', async ({ page, blockedRequests }) => {
    await page.goto(NOWHERE_CONFIGURED);
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();

    expect(blockedRequests).toEqual([]);
  });

  test('on the preview page, go to no other host either', async ({ page, blockedRequests }) => {
    await page.goto(PREVIEW);
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();

    expect(blockedRequests).toEqual([]);
  });
});

test.describe('a site without the setting', () => {
  // The site has pages since P1-07, P1-08 and P1-09 ("A page file is all a page needs to appear in the bar,
  // the menu, the footer and the sitemap", docs/slices/P1-07.md), so a phone has the menu: it holds the
  // pages and no donate action either.
  test('shows no donate action, in the bar, the footer or the menu on a phone', async ({
    page,
  }) => {
    await page.goto(NOWHERE);

    await expect(page.getByRole('button', { name: 'Donate' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Donate' })).toHaveCount(0);
    await expect(page.locator('form[method="post"]')).toHaveCount(0);
    await expect(page.getByRole('banner').getByRole('button')).toHaveText(['Menu']);

    await page.getByRole('button', { name: 'Menu' }).click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('navigation').getByRole('link').first()).toBeVisible();
    await expect(menu.getByRole('button', { name: 'Donate' })).toHaveCount(0);
    await expect(menu.getByRole('link', { name: 'Donate' })).toHaveCount(0);
  });

  test.describe('on a wide screen', () => {
    test.use(WIDE);

    test('shows no donate action', async ({ page }) => {
      await page.goto(NOWHERE);

      await expect(page.getByRole('button', { name: 'Donate' })).toHaveCount(0);
    });
  });
});

// The button is drawn as the links beside it are drawn (docs/plan/05-design.md §5).
test.describe('how the button looks beside its neighbours', () => {
  test('in the menu sheet it has the look of the sheet rows', async ({ page }) => {
    await page.goto(PREVIEW);
    const button = await donateIn(page, 'menu');
    const row = page
      .getByRole('dialog', { name: 'Menu' })
      .getByRole('navigation')
      .getByRole('link', { name: 'Mission', exact: true });
    // The sheet moves as it opens; measured before it stops, a row read a fraction of a pixel off
    // (56.00006 against 56, seen once on 2026-11-29).
    await page.waitForFunction(() =>
      document.getAnimations().every((animation) => animation.playState !== 'running'),
    );

    expect(await look(button)).toEqual(await look(row));
  });

  test.describe('on a wide screen', () => {
    test.use(WIDE);

    test('in the bar it has the look of the page links', async ({ page }) => {
      await page.goto(PREVIEW);
      const button = await donateIn(page, 'bar');
      const link = page
        .getByRole('banner')
        .getByRole('navigation', { name: 'Main menu' })
        .getByRole('link', { name: 'Mission', exact: true });

      expect(await look(button)).toEqual(await look(link));
    });

    test('in the footer it has the look of the footer links', async ({ page }) => {
      await page.goto(PREVIEW);
      const button = await donateIn(page, 'footer');
      const link = page
        .getByRole('contentinfo')
        .getByRole('navigation', { name: 'Footer' })
        .getByRole('link', { name: 'Mission', exact: true });

      expect(await look(button)).toEqual(await look(link));
    });
  });
});

// docs/plan/05-design.md §11: WCAG 2.2 AA.
test.describe('accessibility with the donate action', () => {
  for (const [name, address] of [
    ['the preview page', PREVIEW],
    ['the page for an unknown address of the configured site', NOWHERE_CONFIGURED],
  ] as const) {
    for (const [locale, menu] of [
      ['en', 'Menu'],
      ['ro', 'Meniu'],
      ['es', 'Menú'],
    ] as const) {
      test(`${name}, with the menu closed and open (${locale})`, async ({ page }) => {
        await page.goto(`${address}?lang=${locale}`);
        expect(await a11yViolations(page)).toEqual([]);

        await page.getByRole('button', { name: menu, exact: true }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        expect(await a11yViolations(page)).toEqual([]);
      });
    }
  }
});
