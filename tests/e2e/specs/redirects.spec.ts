import type { Locator, Page } from '@playwright/test';

import { expect, test } from '../support/fixtures.ts';
import { HOME_TAG, ORGANISATION, WEB_HOME_ORIGIN } from '../support/servers.ts';

// docs/slices/P1-15.md, acceptance test 24: the seed's redirects followed by the browser, and the footer's
// links to the organisation's pages on the networks. The fifth instance holds the seeded database, whose
// map has `/old-about-us` → `/about` and `/ro/despre-noi` → `/about?lang=ro` (decision 21), and the social
// settings of playwright.config.ts.

/** The social settings of the fifth instance (playwright.config.ts), invented. */
const NETWORKS = [
  { name: 'Instagram', href: 'https://www.instagram.com/example', host: 'instagram.com' },
  { name: 'Facebook', href: 'https://www.facebook.com/example', host: 'facebook.com' },
] as const;

/** What a finger has to be able to hit, in CSS pixels, which are points on a phone (05-design.md §7). */
const TARGET = 44;

/** Whether `url` is on the network's host or one under it (`www.`, a CDN's name and the like). */
function onHost(url: string, host: string): boolean {
  const { hostname } = new URL(url);
  return hostname === host || hostname.endsWith(`.${host}`);
}

/** Moves the focus forward until `target` holds it, as a keyboard user does; fails after 120 steps. */
async function tabTo(page: Page, target: Locator, browserName: string): Promise<void> {
  // WebKit on macOS moves to links with Option and Tab, as Safari does by default.
  const next = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  for (let step = 0; step < 120; step += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press(next);
  }
  await expect(target).toBeFocused();
}

test.describe(`the old addresses of the seed ${HOME_TAG}`, () => {
  test('/old-about-us lands on About', async ({ page, blockedRequests }) => {
    const response = await page.goto(`${WEB_HOME_ORIGIN}/old-about-us`);

    expect(response?.status()).toBe(200);
    expect(page.url()).toBe(`${WEB_HOME_ORIGIN}/about`);
    const hop = await response?.request().redirectedFrom()?.response();
    expect(hop?.status()).toBe(301);
    expect(hop?.url()).toBe(`${WEB_HOME_ORIGIN}/old-about-us`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page).toHaveTitle(`About us · ${ORGANISATION}`);
    expect(blockedRequests).toEqual([]);
  });

  test('/ro/despre-noi lands on About in Romanian, the cookie set by the answer of About', async ({
    page,
    context,
    blockedRequests,
  }) => {
    expect(await context.cookies()).toEqual([]);

    const response = await page.goto(`${WEB_HOME_ORIGIN}/ro/despre-noi`);

    expect(response?.status()).toBe(200);
    expect(page.url()).toBe(`${WEB_HOME_ORIGIN}/about?lang=ro`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
    await expect(page).toHaveTitle(`Despre noi · ${ORGANISATION}`);

    // The redirect sets no cookie (decision 12); the answer of its target does, as the language switch's
    // link does.
    const hop = await response?.request().redirectedFrom()?.response();
    expect(hop?.status()).toBe(301);
    expect(await hop?.headerValue('set-cookie')).toBeNull();
    expect(await response?.headerValue('set-cookie')).toBe(
      'lang=ro; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax',
    );
    expect(await context.cookies()).toMatchObject([
      { name: 'lang', value: 'ro', path: '/', httpOnly: true, sameSite: 'Lax' },
    ]);

    // The cookie keeps the language on the next page, which names none.
    await page.goto(`${WEB_HOME_ORIGIN}/rules`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
    expect(blockedRequests).toEqual([]);
  });
});

// docs/slices/P1-22.md, "Every old address of the site": what it leads to is held by apps/web/test/moved.test.ts for each
// of them; here a browser follows it, with what only a browser does, the anchor of a link and the first scroll.
test.describe(`the addresses of the pages that became a part of another ${HOME_TAG}`, () => {
  for (const [from, to, part] of [
    ['/mission', '/#mission', '#mission'],
    ['/calendar', '/rules?view=list', '#dates-name'],
    ['/calendar?month=2027-08', '/rules?month=2027-08', '#dates-name'],
    ['/resources?season=all', '/rules?season=all&kind=all', '#materials-name'],
    ['/contact', '/about#write', '#write'],
    ['/contact/location?lang=ro', '/about?lang=ro&subject=place#write', '#write'],
  ] as const) {
    test(`${from} leads to ${to} in one step, with its part in sight`, async ({ page }) => {
      // Asked for apart: WebKit names no request before the one it followed to an address with an anchor.
      const step = await page.request.get(`${WEB_HOME_ORIGIN}${from}`, { maxRedirects: 0 });
      expect(step.status()).toBe(301);
      expect(new URL(step.headers()['location'] ?? '', WEB_HOME_ORIGIN).href).toBe(
        `${WEB_HOME_ORIGIN}${to}`,
      );

      const response = await page.goto(`${WEB_HOME_ORIGIN}${from}`);
      expect(response?.status()).toBe(200);
      expect(page.url()).toBe(`${WEB_HOME_ORIGIN}${to}`);
      await expect(page.locator(part)).toBeInViewport();
    });
  }

  test('a link to a date and one to a material still open at their row', async ({ page }) => {
    await page.goto(`${WEB_HOME_ORIGIN}/rules?kind=all`);
    const event = await page.locator('#dates [id^="event-"]').first().getAttribute('id');
    // The title of the material, which a link names; the note under its button ends in "-opens".
    const resource = await page
      .locator('#materials [id^="resource-"]:not([id$="-opens"])')
      .last()
      .getAttribute('id');

    for (const [from, to, row] of [
      ['/calendar', '/rules?view=list', event],
      ['/resources', '/rules?kind=all', resource],
    ] as const) {
      expect(row, from).not.toBeNull();
      await page.goto('about:blank');
      await page.goto(`${WEB_HOME_ORIGIN}${from}#${row ?? ''}`);
      expect(page.url()).toBe(`${WEB_HOME_ORIGIN}${to}#${row ?? ''}`);
      await expect(page.locator(`[id="${row ?? 'none'}"]`)).toBeInViewport();
    }
  });

  test('an address from outside in what they are asked for leads nowhere else', async ({
    request,
  }) => {
    const answer = await request.get(
      `${WEB_HOME_ORIGIN}/calendar?month=//example.org&next=https://example.org/`,
      { maxRedirects: 0 },
    );

    expect(answer.status()).toBe(301);
    expect(answer.headers()['location']).toBe(`${WEB_HOME_ORIGIN}/rules?month=%2F%2Fexample.org`);
  });
});

test.describe(`the footer's links to the networks ${HOME_TAG}`, () => {
  test('shows both, reachable by keyboard, a finger high, and makes no request to either host', async ({
    page,
    browserName,
    blockedRequests,
  }) => {
    // Each request to a network's host is counted and aborted here, before the fixture's rule for every
    // other host, so that a link, a preload or an embed of either network would show in this count. A
    // page's rule comes before the context's, on every page that takes it.
    const toNetworks: string[] = [];
    const countNetworks = async (target: Page): Promise<void> => {
      await target.route(
        (url) => NETWORKS.some(({ host }) => onHost(url.href, host)),
        async (route) => {
          toNetworks.push(route.request().url());
          await route.abort('blockedbyclient');
        },
      );
    };
    await countNetworks(page);

    await page.goto(`${WEB_HOME_ORIGIN}/about`);
    const footer = page.getByRole('contentinfo');

    for (const network of NETWORKS) {
      const link = footer.getByRole('link', { name: network.name, exact: true });
      await expect(link).toHaveAttribute('href', network.href);
      // Opened in the same window, with a sign drawn in the page and no image of the network.
      await expect(link).not.toHaveAttribute('target');
      await expect(link.locator('svg')).toHaveCount(1);
      await expect(link.locator('img, use, image, iframe, script')).toHaveCount(0);

      await tabTo(page, link, browserName);
      await expect(link).toBeFocused();
      const box = await link.boundingBox();
      if (box === null) throw new Error(`The ${network.name} link is not laid out.`);
      expect(box.height, network.name).toBeGreaterThanOrEqual(TARGET);
      expect(box.width, network.name).toBeGreaterThanOrEqual(TARGET);
    }

    await page.waitForLoadState('networkidle');
    expect(toNetworks).toEqual([]);
    expect(blockedRequests).toEqual([]);
    const embedded = await page.evaluate(
      (hosts) =>
        [...document.querySelectorAll('script[src], iframe[src], img[src], link[href]')]
          .map((element) => element.getAttribute('src') ?? element.getAttribute('href') ?? '')
          .filter((address) => hosts.some((host) => address.includes(host))),
      NETWORKS.map(({ host }) => host),
    );
    expect(embedded).toEqual([]);

    // The count's own control: following each link from the keyboard asks for the network's page, which the
    // rule above counts and aborts before the fixture's rule sees it. (A fetch from the page would not do:
    // the page's policy stops it before any request is made.) Each link is followed from a page of its own
    // in the same context: Chromium draws its error page for the aborted navigation, and a later
    // navigation of the same page could be overtaken by it ("interrupted by another navigation to
    // chrome-error://chromewebdata/").
    for (const [index, network] of NETWORKS.entries()) {
      let tab = page;
      if (index > 0) {
        tab = await page.context().newPage();
        await countNetworks(tab);
        await tab.goto(`${WEB_HOME_ORIGIN}/about`);
      }
      const link = tab
        .getByRole('contentinfo')
        .getByRole('link', { name: network.name, exact: true });
      await link.focus();
      await tab.keyboard.press('Enter');
      await expect.poll(() => toNetworks.length).toBe(index + 1);
    }
    expect(toNetworks).toEqual(NETWORKS.map(({ href }) => href));
    expect(blockedRequests).toEqual([]);
  });
});
