import { expect, test } from '../support/fixtures.ts';
import { ANALYTICS, ORGANISATION, WEB_LIVE_ORIGIN, WEB_ORIGIN } from '../support/servers.ts';

// docs/plan/01-product.md PUB-12 and PUB-14.
test.describe('what a page declares about itself', () => {
  test('its own address, and its address in each language', async ({ page }) => {
    await page.goto(`${WEB_ORIGIN}/preview/shell`);

    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      `${WEB_ORIGIN}/preview/shell`,
    );
    const alternates = await page
      .locator('link[rel="alternate"]')
      .evaluateAll((links) =>
        links.map((link) => [link.getAttribute('hreflang'), link.getAttribute('href')]),
      );
    expect(alternates).toEqual([
      ['en', `${WEB_ORIGIN}/preview/shell?lang=en`],
      ['ro', `${WEB_ORIGIN}/preview/shell?lang=ro`],
      ['es', `${WEB_ORIGIN}/preview/shell?lang=es`],
      ['x-default', `${WEB_ORIGIN}/preview/shell`],
    ]);
  });

  test('the address with the language, when the request named one', async ({ page }) => {
    await page.goto(`${WEB_ORIGIN}/preview/shell?lang=es&utm_source=mail`);

    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      `${WEB_ORIGIN}/preview/shell?lang=es`,
    );
    await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute('content', 'es_ES');
  });

  test('its title with the organisation, and the organisation as data', async ({ page }) => {
    await page.goto(`${WEB_ORIGIN}/preview/shell`);

    await expect(page).toHaveTitle(`The frame · ${ORGANISATION}`);
    await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute(
      'content',
      ORGANISATION,
    );
    const data = await page.locator('script[type="application/ld+json"]').textContent();
    expect(JSON.parse(data ?? '')).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: ORGANISATION,
      url: `${WEB_ORIGIN}/`,
    });
  });
});

test.describe('a deployment that is not to be indexed', () => {
  test('says so in every page and disallows everything', async ({ page, request }) => {
    await page.goto(`${WEB_ORIGIN}/preview/shell`);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex, nofollow',
    );

    const robots = await request.get(`${WEB_ORIGIN}/robots.txt`);
    expect(robots.headers()['content-type']).toBe('text/plain; charset=utf-8');
    expect(await robots.text()).toBe('User-agent: *\nDisallow: /\n');
  });

  test('loads no statistics script', async ({ page, blockedRequests }) => {
    await page.goto(`${WEB_ORIGIN}/preview/shell`);

    await expect(page.locator('script[data-website-id]')).toHaveCount(0);
    expect(blockedRequests).toEqual([]);
  });
});

test.describe('a deployment that is indexed and counts its visits', () => {
  test('allows everything and names its sitemap', async ({ page, request }) => {
    const robots = await request.get(`${WEB_LIVE_ORIGIN}/robots.txt`);
    expect(await robots.text()).toBe(
      `User-agent: *\nAllow: /\n\nSitemap: ${WEB_LIVE_ORIGIN}/sitemap.xml\n`,
    );

    await page.route(ANALYTICS.script, (route) =>
      route.fulfill({ contentType: 'text/javascript', body: '' }),
    );
    await page.goto(`${WEB_LIVE_ORIGIN}/an-address-without-a-page`);
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  });

  test('serves a sitemap of the pages it has', async ({ request }) => {
    const sitemap = await request.get(`${WEB_LIVE_ORIGIN}/sitemap.xml`);

    expect(sitemap.headers()['content-type']).toBe('application/xml; charset=utf-8');
    const written = await sitemap.text();
    expect(written.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    // No public page exists yet: the preview and the error pages are not pages of the site.
    expect(written).not.toContain('<loc>');
    expect(written).not.toContain('preview');
  });

  test('loads the statistics script with the site\'s identifier, honouring "do not track"', async ({
    page,
    blockedRequests,
  }) => {
    const loaded: string[] = [];
    await page.route(ANALYTICS.script, (route) => {
      loaded.push(route.request().url());
      return route.fulfill({ contentType: 'text/javascript', body: '' });
    });
    await page.goto(`${WEB_LIVE_ORIGIN}/an-address-without-a-page`);

    const script = page.locator('script[data-website-id]');
    await expect(script).toHaveAttribute('src', ANALYTICS.script);
    await expect(script).toHaveAttribute('data-website-id', ANALYTICS.websiteId);
    await expect(script).toHaveAttribute('data-do-not-track', 'true');
    await expect(script).toHaveAttribute('defer', '');
    expect(loaded).toEqual([ANALYTICS.script]);
    expect(blockedRequests).toEqual([]);
  });

  for (const path of [
    '/preview/shell',
    '/%70review/shell',
    '/preview/%73hell',
    '/preview/shell/',
  ]) {
    test(`does not answer the preview page at ${path}`, async ({ request }) => {
      const response = await request.get(`${WEB_LIVE_ORIGIN}${path}`);

      expect(response.status()).toBe(404);
      const text = await response.text();
      expect(text).toContain('Page not found');
      expect(text).not.toContain('A page to look at the frame');
    });
  }
});
