import { expect, test } from '../support/fixtures.ts';
import { WEB_ORIGIN } from '../support/servers.ts';

/** A page of the frame that every deployment under test answers. */
const PAGE = `${WEB_ORIGIN}/preview/shell`;

// docs/plan/01-product.md PUB-12: the parameter, then the cookie, then the browser's list.
test.describe('the language of a page', () => {
  test('is English when nothing asks for another', async ({ request }) => {
    const response = await request.get(PAGE, { headers: { 'Accept-Language': 'fr-FR, de;q=0.8' } });

    expect(response.headers()['content-language']).toBe('en');
    expect(await response.text()).toContain('<html lang="en">');
  });

  test('is Romanian or Spanish when the browser lists it anywhere, even behind English', async ({
    request,
  }) => {
    const romanian = await request.get(PAGE, {
      headers: { 'Accept-Language': 'en-US,en;q=0.9,ro;q=0.8' },
    });
    const spanish = await request.get(PAGE, {
      headers: { 'Accept-Language': 'en-GB, es-ES;q=0.5' },
    });

    expect(romanian.headers()['content-language']).toBe('ro');
    expect(await romanian.text()).toContain('<html lang="ro"');
    expect(spanish.headers()['content-language']).toBe('es');
  });

  test('follows the cookie before the browser, and the parameter before the cookie', async ({
    request,
  }) => {
    const cookie = await request.get(PAGE, {
      headers: { Cookie: 'lang=es', 'Accept-Language': 'ro' },
    });
    const parameter = await request.get(`${PAGE}?lang=en`, {
      headers: { Cookie: 'lang=es', 'Accept-Language': 'ro' },
    });

    expect(cookie.headers()['content-language']).toBe('es');
    expect(parameter.headers()['content-language']).toBe('en');
  });

  test('says which headers it depends on, each once', async ({ request }) => {
    const response = await request.get(PAGE);

    const names = (response.headers()['vary'] ?? '').split(',').map((name) => name.trim());
    expect(names.filter((name) => name === 'Accept-Language')).toHaveLength(1);
    expect(names.filter((name) => name === 'Cookie')).toHaveLength(1);
  });

  test('is remembered in a cookie that only the server reads, once a link has named it', async ({
    request,
  }) => {
    const response = await request.get(`${PAGE}?lang=ro`);

    expect(response.headers()['set-cookie']).toBe(
      'lang=ro; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax',
    );
  });

  test('passes over a parameter that names no language of the site, and sets no cookie', async ({
    request,
  }) => {
    // Were the unknown value to end the search at English, neither of these would be answered as it is.
    const byBrowser = await request.get(`${PAGE}?lang=fr`, {
      headers: { 'Accept-Language': 'en, ro;q=0.5' },
    });
    const byCookie = await request.get(`${PAGE}?lang=fr`, {
      headers: { Cookie: 'lang=es', 'Accept-Language': 'ro' },
    });

    expect(byBrowser.headers()['content-language']).toBe('ro');
    expect(byBrowser.headers()['set-cookie']).toBeUndefined();
    expect(byCookie.headers()['content-language']).toBe('es');
    expect(byCookie.headers()['set-cookie']).toBeUndefined();
  });

  // docs/slices/P1-23.md, section 5: the site's Settings hold the language, each in its own name.
  test('is one link of Settings, on the page one is reading', async ({ page, context }) => {
    await page.goto(PAGE);
    const settings = page.locator('[data-site-settings="foot"]');
    await settings.getByRole('button', { name: 'Settings' }).click();
    const romanian = settings.getByRole('link', { name: 'Română' });
    await expect(romanian).toHaveAttribute('hreflang', 'ro');
    await expect(romanian).toHaveAttribute('lang', 'ro');
    await romanian.click();

    await expect(page).toHaveURL(`${PAGE}?lang=ro`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
    expect(await context.cookies()).toMatchObject([{ name: 'lang', value: 'ro' }]);
    // The next choice stands alone in the address, as the cookie holds this one.
    await settings.getByRole('button', { name: 'Setări' }).click();
    await expect(settings.getByRole('link', { name: 'Întunecat' })).toHaveAttribute(
      'href',
      '?appearance=dark',
    );
  });

  test('stays the one chosen on the pages that follow', async ({ page, context }) => {
    await page.goto(`${PAGE}?lang=ro`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
    expect(await context.cookies()).toMatchObject([
      { name: 'lang', value: 'ro', path: '/', httpOnly: true, sameSite: 'Lax', secure: false },
    ]);

    await page.goto(`${WEB_ORIGIN}/an-address-without-a-page`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pagina nu a fost găsită');
  });
});

test.describe('an address that is not a page', () => {
  for (const path of ['/healthz', '/robots.txt', '/sitemap.xml']) {
    test(`${path} sets no cookie and declares no language, whatever the address asks`, async ({
      request,
    }) => {
      const response = await request.get(`${WEB_ORIGIN}${path}?lang=ro`, {
        headers: { 'Accept-Language': 'ro' },
      });

      expect(response.status()).toBe(200);
      expect(response.headers()['set-cookie']).toBeUndefined();
      expect(response.headers()['content-language']).toBeUndefined();
    });
  }

  test('/_image sets no cookie and declares no language when it answers a file as markup', async ({
    request,
  }) => {
    // The image route answers a file of the build with the content type its address names.
    const page = await request.get(`${WEB_ORIGIN}/preview/shell`);
    const sheet = /\/_astro\/[^"]+\.css/.exec(await page.text())?.[0] ?? '';
    expect(sheet).not.toBe('');

    const response = await request.get(
      `${WEB_ORIGIN}/_image?href=${encodeURIComponent(sheet)}&f=html&lang=es`,
      { headers: { 'Accept-Language': 'ro' } },
    );

    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('text/html');
    expect(response.headers()['set-cookie']).toBeUndefined();
    expect(response.headers()['content-language']).toBeUndefined();
    expect(response.headers()['vary']).toBeUndefined();
  });

  // Two routes the framework adds to every build. They refuse a request like this one; what is checked is
  // that the refusal is not dressed as a page. Were a route to go, the page for an unknown address would
  // answer in its place, with the cookie, and the test would say so.
  for (const path of ['/_image', '/_server-islands/none']) {
    test(`${path} sets no cookie and declares no language either`, async ({ request }) => {
      const response = await request.get(`${WEB_ORIGIN}${path}?lang=ro`, {
        headers: { 'Accept-Language': 'ro' },
      });

      expect(response.headers()['content-type'] ?? '').not.toContain('text/html');
      expect(response.headers()['set-cookie']).toBeUndefined();
      expect(response.headers()['content-language']).toBeUndefined();
      expect(response.headers()['vary']).toBeUndefined();
    });
  }
});
