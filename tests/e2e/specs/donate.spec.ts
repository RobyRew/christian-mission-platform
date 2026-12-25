import type { Locator, Page } from '@playwright/test';

import { a11yViolations, settled } from '../support/a11y.ts';
import { expect, test } from '../support/fixtures.ts';
import { WEB_LIVE_ORIGIN, WEB_ORIGIN } from '../support/servers.ts';

const PREVIEW = `${WEB_ORIGIN}/preview/shell`;
const NOWHERE = `${WEB_ORIGIN}/an-address-without-a-page`;
/** The same address on the instance that has the donate setting. */
const NOWHERE_CONFIGURED = `${WEB_LIVE_ORIGIN}/an-address-without-a-page`;
/** The head of Donate, which holds the button: "Donate" of the frame leads there (packages/content/src/components/give.ts). */
const GIVE = '/get-involved#give';

/**
 * Where the form posts: the site's own address, which counts the click and answers 307 to the provider
 * (docs/slices/P1-10.md, part 2). The first instance has no donate setting, so the post of its preview page
 * ends there with 404; the second has it and passes the post on.
 */
const SITE_ADDRESS = '/donate';
const PROVIDER = 'https://www.paypal.com/cgi-bin/webscr';
const PREVIEW_ID = 'PREVIEWBUTTON1';
const CONFIGURED_ID = 'TESTBUTTON0001';

const WIDE = { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false } as const;

type Place = 'bar' | 'menu' | 'footer';

/** The two hidden fields a donate form carries, in order. */
const fieldsFor = (id: string): string[][] => [
  ['hidden', 'cmd', '_s-xclick'],
  ['hidden', 'hosted_button_id', id],
];

/** "Donate" of a place of the frame, a link; the menu is opened first. */
async function donateIn(page: Page, place: Place): Promise<Locator> {
  switch (place) {
    case 'bar':
      return page.getByRole('banner').getByRole('link', { name: 'Donate' });
    case 'menu':
      await page.getByRole('button', { name: 'Menu' }).click();
      return page.getByRole('dialog', { name: 'Menu' }).getByRole('link', { name: 'Donate' });
    case 'footer':
      return page.getByRole('contentinfo').getByRole('link', { name: 'Donate' });
  }
}

/** The button that posts, on a page that holds one. */
const giveButton = (page: Page): Locator =>
  page.getByRole('main').getByRole('button', { name: 'Donate' });

/** The form a button belongs to. */
const formOf = (button: Locator): Locator => button.locator('xpath=ancestor::form[1]');

function fieldsOf(form: Locator): Promise<string[][]> {
  return form.evaluate((element) =>
    [...element.querySelectorAll('input')].map((input) => [input.type, input.name, input.value]),
  );
}

async function expectFormFor(
  button: Locator,
  id: string,
  action: string = SITE_ADDRESS,
): Promise<void> {
  const form = formOf(button);
  await expect(form).toHaveAttribute('method', /^post$/i);
  await expect(form).toHaveAttribute('action', action);
  await expect(form).toHaveAttribute('target', '_top');
  expect(await fieldsOf(form)).toEqual(fieldsFor(id));
}

interface Post {
  method: string;
  url: string;
  body: string | null;
}

/** Every post the page sends from now on, to the site or past it, in order. */
function recordPosts(page: Page): Post[] {
  const seen: Post[] = [];
  page.on('request', (request) => {
    if (request.method() === 'GET' && !request.url().startsWith('https://www.paypal.com/')) return;
    seen.push({ method: request.method(), url: request.url(), body: request.postData() });
  });
  return seen;
}

/** That the page sent one post to each of `addresses`, in order, each with exactly the two fields, and no more. */
async function expectPostsWithTheTwoFields(
  seen: Post[],
  addresses: readonly string[],
  id: string,
): Promise<void> {
  await expect.poll(() => seen.length).toBe(addresses.length);
  // No further one a moment later: a form sent twice would post again.
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(seen.map(({ method, url }) => [method, url])).toEqual(
    addresses.map((address) => ['POST', address]),
  );
  for (const { body } of seen) {
    expect([...new URLSearchParams(body ?? '').entries()]).toEqual([
      ['cmd', '_s-xclick'],
      ['hosted_button_id', id],
    ]);
  }
}

/**
 * A proxy no one answers at, for every host but the local servers. The fixture stops a request to another
 * host as the page makes it, but a browser may follow a redirect without asking the fixture again; that
 * request then ends at this proxy's closed port, and does not leave the machine either.
 */
const NO_WAY_OUT = { proxy: { server: 'http://127.0.0.1:1', bypass: '127.0.0.1' } } as const;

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

for (const [screen, places, options] of [
  ['phone', ['menu', 'footer'], {}],
  ['wide screen', ['bar', 'footer'], WIDE],
] as const) {
  test.describe(`"Donate" of the frame, on a ${screen}`, () => {
    test.use(options);

    for (const place of places) {
      for (const javaScriptEnabled of [true, false]) {
        test.describe(javaScriptEnabled ? 'with scripts' : 'with scripts switched off', () => {
          test.use({ javaScriptEnabled });

          test(`${place}: opens the page Donate and posts nothing`, async ({
            page,
            blockedRequests,
          }) => {
            await page.goto(NOWHERE_CONFIGURED);
            const seen = recordPosts(page);
            const link = await donateIn(page, place);
            await expect(link).toHaveAttribute('href', GIVE);

            await link.click();

            await expect(page).toHaveURL(`${WEB_LIVE_ORIGIN}${GIVE}`);
            await expect(page.locator('#give')).toBeInViewport();
            // The provider is named before the visitor leaves for it.
            await expect(page.locator('#give')).toContainText('Opens PayPal in this window.');
            expect(seen).toEqual([]);
            expect(blockedRequests).toEqual([]);
          });
        });
      }
    }
  });
}

for (const [screen, options] of [
  ['phone', {}],
  ['wide screen', WIDE],
] as const) {
  for (const javaScriptEnabled of [true, false]) {
    test.describe(`the button that posts, on a ${screen}, ${javaScriptEnabled ? 'with scripts' : 'with scripts switched off'}`, () => {
      test.use({ ...options, ...NO_WAY_OUT, javaScriptEnabled });

      test('on the preview page it sends the site one POST with exactly the two fields', async ({
        page,
        blockedRequests,
      }) => {
        await page.goto(PREVIEW);
        const seen = recordPosts(page);
        const button = giveButton(page);
        await expectFormFor(button, PREVIEW_ID);

        await button.click();

        await expectPostsWithTheTwoFields(seen, [`${WEB_ORIGIN}${SITE_ADDRESS}`], PREVIEW_ID);
        expect(blockedRequests).toEqual([]);
      });

      test('on the page Donate it posts to the site, which passes the same post on to the provider', async ({
        page,
        blockedRequests,
      }) => {
        await page.goto(`${WEB_LIVE_ORIGIN}${GIVE}`);
        const seen = recordPosts(page);
        const button = giveButton(page);
        await expectFormFor(button, CONFIGURED_ID);

        await button.click();

        await expectPostsWithTheTwoFields(
          seen,
          [`${WEB_LIVE_ORIGIN}${SITE_ADDRESS}`, PROVIDER],
          CONFIGURED_ID,
        );
        expect(blockedRequests.filter((url) => url !== PROVIDER)).toEqual([]);
      });
    });
  }
}

test.describe('a visitor who came from another site', () => {
  test.use(NO_WAY_OUT);

  test("carries that site's host to the page Donate and in the address of its form, and the provider receives the two fields alone", async ({
    page,
  }) => {
    const from = `${SITE_ADDRESS}?from=news.example.org`;
    await page.goto(NOWHERE_CONFIGURED, { referer: 'https://news.example.org/today' });
    const seen = recordPosts(page);
    await (await donateIn(page, 'footer')).click();
    await expect(page).toHaveURL(`${WEB_LIVE_ORIGIN}/get-involved?from=news.example.org#give`);
    const button = giveButton(page);
    await expectFormFor(button, CONFIGURED_ID, from);

    await button.click();

    await expectPostsWithTheTwoFields(seen, [`${WEB_LIVE_ORIGIN}${from}`, PROVIDER], CONFIGURED_ID);
  });
});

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
  // A phone has the menu, which holds the pages with something to show and no donate action either.
  test('shows no donate action, in the bar, the footer or the menu on a phone', async ({
    page,
  }) => {
    await page.goto(NOWHERE);

    await expect(page.getByRole('button', { name: 'Donate' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Donate' })).toHaveCount(0);
    await expect(page.locator('form[method="post"]')).toHaveCount(0);
    await expect(page.getByRole('banner').getByRole('button')).toHaveCount(1);
    await expect(page.getByRole('banner').getByRole('button')).toHaveAccessibleName('Menu');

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

// "Donate" is drawn as the links beside it are drawn (docs/plan/05-design.md §5).
test.describe('how "Donate" looks beside its neighbours', () => {
  test('in the menu it is one of the large rows, drawn as the pages above it', async ({ page }) => {
    await page.goto(PREVIEW);
    const link = await look(await donateIn(page, 'menu'));
    const row = await look(
      page
        .getByRole('dialog', { name: 'Menu' })
        .getByRole('navigation')
        .getByRole('link', { name: 'Calendar', exact: true }),
    );

    expect(link).toEqual(row);
  });

  test.describe('on a wide screen', () => {
    test.use(WIDE);

    test('in the bar it has the look of the page links', async ({ page }) => {
      await page.goto(PREVIEW);
      const link = page
        .getByRole('banner')
        .getByRole('navigation', { name: 'Main menu' })
        .getByRole('link', { name: 'Mission', exact: true });

      expect(await look(await donateIn(page, 'bar'))).toEqual(await look(link));
    });

    test('in the footer it has the look of the footer links', async ({ page }) => {
      await page.goto(PREVIEW);
      const link = page
        .getByRole('contentinfo')
        .getByRole('navigation', { name: 'Footer' })
        .getByRole('link', { name: 'Mission', exact: true });

      expect(await look(await donateIn(page, 'footer'))).toEqual(await look(link));
    });
  });
});

// docs/plan/05-design.md §11: WCAG 2.2 AA.
test.describe('accessibility with the donate action', () => {
  for (const [name, address] of [
    ['the preview page', PREVIEW],
    ['the page for an unknown address of the configured site', NOWHERE_CONFIGURED],
    ['the page Donate', `${WEB_LIVE_ORIGIN}/get-involved`],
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
        // The menu fades in: read halfway, its words have half their colour.
        await settled(page);
        expect(await a11yViolations(page)).toEqual([]);
      });
    }
  }
});
