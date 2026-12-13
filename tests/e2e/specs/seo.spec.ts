import { expect, test } from '../support/fixtures.ts';
import { rawGet } from '../support/raw-request.ts';
import {
  ANALYTICS,
  ORGANISATION,
  WEB_INDEXED_ORIGIN,
  WEB_LIVE_ORIGIN,
  WEB_ORIGIN,
} from '../support/servers.ts';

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
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
      'content',
      `${WEB_ORIGIN}/preview/shell?lang=es`,
    );
    await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute('content', 'es_ES');
  });

  // The router answers this with the page; the page keeps one address. A doubled slash and an escaped
  // letter, which the router also answered with the page, are refused before it reads them
  // (docs/slices/P0-10.md, decision 1; security-base.spec.ts).
  for (const path of ['/preview/shell/']) {
    test(`the same address when it is asked for as ${path}`, async ({ request }) => {
      const response = await request.get(`${WEB_ORIGIN}${path}?lang=ro`);

      expect(response.status()).toBe(200);
      const text = await response.text();
      expect(text).toContain(`<link rel="canonical" href="${WEB_ORIGIN}/preview/shell?lang=ro">`);
      expect(text).toContain(
        `<link rel="alternate" hreflang="x-default" href="${WEB_ORIGIN}/preview/shell">`,
      );
      expect(text).toContain(
        `<meta property="og:url" content="${WEB_ORIGIN}/preview/shell?lang=ro">`,
      );
    });
  }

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

test.describe('the page for an address without one', () => {
  for (const [deployment, origin] of [
    ['hidden from search engines', WEB_ORIGIN],
    ['indexed', WEB_LIVE_ORIGIN],
  ] as const) {
    test(`declares no address of its own and asks not to be indexed, on a deployment that is ${deployment}`, async ({
      request,
    }) => {
      const response = await request.get(`${origin}/an-address-without-a-page?lang=ro`);

      expect(response.status()).toBe(404);
      const text = await response.text();
      expect(text).not.toContain('rel="canonical"');
      expect(text).not.toContain('rel="alternate"');
      expect(text).not.toContain('og:url');
      expect(text).toContain('<meta name="robots" content="noindex, nofollow">');
    });
  }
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
  test('allows everything and names its sitemap', async ({ request }) => {
    const robots = await request.get(`${WEB_LIVE_ORIGIN}/robots.txt`);

    expect(await robots.text()).toBe(
      `User-agent: *\nAllow: /\n\nSitemap: ${WEB_LIVE_ORIGIN}/sitemap.xml\n`,
    );
  });

  test('asks nothing of a search engine in a page of its own', async ({ page }) => {
    await page.goto(`${WEB_INDEXED_ORIGIN}/preview/shell`);

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'A page to look at the frame.',
    );
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      `${WEB_INDEXED_ORIGIN}/preview/shell`,
    );
  });

  test('serves a sitemap of the pages it has', async ({ request }) => {
    const sitemap = await request.get(`${WEB_LIVE_ORIGIN}/sitemap.xml`);

    expect(sitemap.headers()['content-type']).toBe('application/xml; charset=utf-8');
    const written = await sitemap.text();
    expect(written.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    // The home page (docs/slices/P1-06.md, ruling 14) and every page file since: "A page file is all a
    // page needs to appear in the bar, the menu, the footer and the sitemap" (docs/slices/P1-07.md), which
    // brings the six pages of P1-07, /resources of P1-08 and the two form pages of P1-09. The preview and
    // the error pages, which are not pages of the site, are absent.
    const paths = [
      '/',
      '/about',
      '/calendar',
      '/contact',
      '/contact/location',
      '/gallery',
      '/get-involved',
      '/mission',
      '/newsletter',
      '/privacy',
      '/resources',
      '/rules',
      '/terms',
      '/testimonials',
    ];
    expect(written.match(/<loc>[^<]*<\/loc>/g)).toEqual(
      paths.map((path) => `<loc>${WEB_LIVE_ORIGIN}${path}</loc>`),
    );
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
});

test.describe('a deployment started without the preview pages', () => {
  // The same addresses with an escaped letter are not in normal form: they are refused with 400 before the
  // site reads them, with the preview pages and without (security-base.spec.ts).
  for (const path of [
    '/preview/shell',
    '/preview/shell/',
    '/preview/not-found',
    '/preview/not-found/',
  ]) {
    test(`answers ${path} as it answers any address without a page`, async ({ request }) => {
      const preview = await request.get(`${WEB_LIVE_ORIGIN}${path}?lang=ro`);
      const nowhere = await request.get(`${WEB_LIVE_ORIGIN}/an-address-without-a-page?lang=ro`);

      expect(preview.status()).toBe(404);
      expect(preview.headers()['content-language']).toBe('ro');
      expect(preview.headers()['vary']).toBe(nowhere.headers()['vary']);
      const text = await preview.text();
      expect(text).toContain('Pagina nu a fost găsită');
      expect(text).not.toContain('A page to look at the frame');
      // The same page to the byte: nothing of the frame the preview fills, no address declared.
      expect(text).toBe(await nowhere.text());
    });
  }
});

// A redirect the server writes from the path of a request must stay on the site. The paths are sent as
// written (support/raw-request.ts).
test.describe('a path written to lead off the site', () => {
  for (const origin of [WEB_ORIGIN, WEB_LIVE_ORIGIN]) {
    for (const path of [
      '//example.org/',
      '//example.org/%2e%2e/',
      '//example.org/%2e%2e',
      '//example.org//',
      '/%2F%2Fexample.org/',
      '/%5Cexample.org/',
      '/\\example.org/',
      '/preview/shell//',
    ]) {
      test(`${path} is not answered with a redirect to another host (${origin})`, async () => {
        const { status, location } = await rawGet(origin, path);

        expect(status).toBeLessThan(500);
        // No redirect, or one to a path of this site: a single slash, then no second slash or backslash.
        expect(location ?? '/').toMatch(/^\/(?![/\\])/);
      });
    }
  }
});
