import { expect, test } from '../support/fixtures.ts';
import { WEB_ORIGIN } from '../support/servers.ts';

/** A page of the frame that every deployment under test answers. */
const PAGE = `${WEB_ORIGIN}/preview/shell`;

// docs/plan/01-product.md PUB-12: the parameter, then the cookie, then the browser's list.
test.describe('the language of a page', () => {
  test('is English when nothing asks for another', async ({ request }) => {
    const response = await request.get(PAGE, { headers: { 'Accept-Language': 'fr-FR, de;q=0.8' } });

    expect(response.headers()['content-language']).toBe('en');
    expect(await response.text()).toContain('<html lang="en" data-theme="light">');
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

  test('says which headers it depends on', async ({ request }) => {
    const response = await request.get(PAGE);

    expect(response.headers()['vary']).toContain('Accept-Language');
    expect(response.headers()['vary']).toContain('Cookie');
  });

  test('is remembered in a cookie that only the server reads, once a link has named it', async ({
    request,
  }) => {
    const response = await request.get(`${PAGE}?lang=ro`);

    expect(response.headers()['set-cookie']).toBe(
      'lang=ro; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax',
    );
  });

  test('is not changed, and no cookie is set, by a parameter that names no language of the site', async ({
    request,
  }) => {
    const response = await request.get(`${PAGE}?lang=fr`, { headers: { 'Accept-Language': 'en' } });

    expect(response.headers()['content-language']).toBe('en');
    expect(response.headers()['set-cookie']).toBeUndefined();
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
});
