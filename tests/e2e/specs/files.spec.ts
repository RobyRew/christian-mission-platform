import { expect, test } from '../support/fixtures.ts';
import { watchRefusals } from '../support/policy.ts';
import { PUBLIC_FILE } from '../support/public-store.ts';
import { rawGet } from '../support/raw-request.ts';
import { WEB_ORIGIN, WEB_PLAIN_ORIGIN } from '../support/servers.ts';

// docs/slices/P1-04.md, decision 17 and the review's ruling 4: a published copy as the site serves it.
// The first instance has a public store that holds one picture (support/public-store.ts); no other
// instance has a store.

const ADDRESS = `${WEB_ORIGIN}/files/${PUBLIC_FILE.name}`;
const SIZE = String(PUBLIC_FILE.bytes.length);

/** The policy a published file is served under, and the directives every answer carries beside it. */
const OWN_POLICY = "default-src 'none'; sandbox";
// The first instance shows the preview pages, whose frame has the donate action.
const FIXED_POLICY =
  "base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self' https://www.paypal.com; frame-src 'none'";

type Headers = Readonly<Record<string, string | string[] | undefined>>;

function expectFileHeaders(headers: Headers, what: string): void {
  expect(headers['content-type'], what).toBe(PUBLIC_FILE.contentType);
  expect(headers['content-length'], what).toBe(SIZE);
  expect(headers['content-disposition'], what).toBe('inline');
  // A cache keeps a copy for an hour, so that one taken off the site leaves it within the hour (docs/hardening.md,
  // review H7, files).
  expect(headers['cache-control'], what).toBe('public, max-age=3600');
  // The base headers of the site (docs/slices/P0-10.md, decision 3), over HTTP.
  expect(headers['x-content-type-options'], what).toBe('nosniff');
  expect(headers['referrer-policy'], what).toBe('strict-origin-when-cross-origin');
  expect(headers['cross-origin-opener-policy'], what).toBe('same-origin');
  expect(headers['permissions-policy'], what).toBe(
    'camera=(), microphone=(), geolocation=(), payment=()',
  );
  expect(headers['strict-transport-security'], what).toBeUndefined();
  // A file is the same for every visitor: it has no language and sets no cookie.
  expect(headers['content-language'], what).toBeUndefined();
  expect(headers['set-cookie'], what).toBeUndefined();
  expect(String(headers['vary'] ?? ''), what).not.toMatch(/cookie|accept-language/i);
}

/** The policies of an answer, as a browser reads the header: a list, each enforced apart. */
function policiesOf(headers: Headers): string[] {
  const value = headers['content-security-policy'];
  return (Array.isArray(value) ? value : [value ?? ''])
    .flatMap((line) => line.split(','))
    .map((policy) => policy.trim());
}

test.describe('a published file', () => {
  test('is served with its bytes, the headers of a published copy and the base headers', async () => {
    const answer = await rawGet(WEB_ORIGIN, `/files/${PUBLIC_FILE.name}`);
    expect(answer.status).toBe(200);
    expect(answer.length).toBe(PUBLIC_FILE.bytes.length);
    expectFileHeaders(answer.headers, 'GET');
  });

  test('is served byte for byte', async ({ request }) => {
    const response = await request.get(ADDRESS);
    expect(response.status()).toBe(200);
    expect((await response.body()).equals(PUBLIC_FILE.bytes)).toBe(true);
  });

  test('keeps its own policy, with the five directives of every answer as a second one', async ({
    request,
  }) => {
    const response = await request.get(ADDRESS);
    // Completed as a page's policy, the file's would read `default-src 'self'` and lose `sandbox`.
    expect(policiesOf(response.headers())).toEqual([OWN_POLICY, FIXED_POLICY]);
  });

  test('answers HEAD with the same headers and no body', async ({ request }) => {
    const response = await request.head(ADDRESS);
    expect(response.status()).toBe(200);
    expectFileHeaders(response.headers(), 'HEAD');
    expect(policiesOf(response.headers())).toEqual([OWN_POLICY, FIXED_POLICY]);
    expect((await response.body()).length).toBe(0);
  });

  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
    test(`refuses ${method} and names the methods it takes`, async ({ request }) => {
      const response = await request.fetch(ADDRESS, { method });
      expect(response.status()).toBe(405);
      expect(response.headers()['allow']).toBe('GET, HEAD');
      expect((await response.body()).length).toBe(0);
      expect(response.headers()['x-content-type-options']).toBe('nosniff');
      // A refusal is no file: it carries the five directives alone.
      expect(policiesOf(response.headers())).toEqual([FIXED_POLICY]);
    });
  }

  test('has no language: the parameter of the language switch sets no cookie on it', async ({
    request,
  }) => {
    const response = await request.get(`${ADDRESS}?lang=ro`, {
      headers: { 'Accept-Language': 'ro' },
    });
    expect(response.status()).toBe(200);
    expectFileHeaders(response.headers(), 'with the language parameter');
  });

  test('is shown by a page of the site, whose policy refuses nothing', async ({ page }) => {
    const refusals = await watchRefusals(page);
    await page.goto(`${WEB_ORIGIN}/preview/shell`);
    const side = await page.evaluate(async (source) => {
      const picture = new Image();
      picture.src = source;
      await picture.decode();
      return [picture.naturalWidth, picture.naturalHeight];
    }, `/files/${PUBLIC_FILE.name}`);
    expect(side).toEqual([PUBLIC_FILE.side, PUBLIC_FILE.side]);
    expect(refusals).toEqual([]);
  });
});

test.describe('an address under /files that names no published copy', () => {
  const [digest = ''] = PUBLIC_FILE.name.split('.');
  const NOT_IN_FORM: readonly (readonly [string, string])[] = [
    ['the digest in capitals', `${digest.toUpperCase()}.webp`],
    ['a digest one character short', `${digest.slice(1)}.webp`],
    ['a digest one character long', `${digest}0.webp`],
    ['the name without its extension', digest],
    ['an extension no copy has', `${digest}.png`],
    ['markup as the extension', `${digest}.html`],
    ['a second extension', `${PUBLIC_FILE.name}.html`],
    ['the directory of the content types', '.types'],
    ['the directory of unfinished writes', '.tmp'],
  ];

  for (const [what, name] of NOT_IN_FORM) {
    test(`${what} is answered 404 without a body`, async () => {
      const answer = await rawGet(WEB_ORIGIN, `/files/${name}`);
      expect(answer.status).toBe(404);
      expect(answer.length).toBe(0);
      expect(answer.headers['content-type'] ?? '').not.toContain('image/');
      expect(answer.headers['cache-control'] ?? '').not.toContain('immutable');
    });
  }

  test('the content type the store keeps beside a copy cannot be read', async () => {
    // The store keeps `<name>` and `.types/<name>`. The route takes one segment, and a slash written as
    // an escape is refused by the rule on the form of a path before any route is reached.
    const below = await rawGet(WEB_ORIGIN, `/files/.types/${PUBLIC_FILE.name}`);
    expect(below.status).toBe(404);
    expect(below.headers['content-type'] ?? '').not.toContain('image/');
    const escaped = await rawGet(WEB_ORIGIN, `/files/.types%2F${PUBLIC_FILE.name}`);
    expect(escaped.status).toBe(400);
    expect(escaped.length).toBe(0);
  });

  test('a name in form that the store does not hold is answered 404', async () => {
    const answer = await rawGet(WEB_ORIGIN, `/files/${'0'.repeat(32)}.webp`);
    expect(answer.status).toBe(404);
    expect(answer.headers['cache-control'] ?? '').not.toContain('immutable');
  });

  test('a site without a public store answers 404 for the name another site serves', async () => {
    const answer = await rawGet(WEB_PLAIN_ORIGIN, `/files/${PUBLIC_FILE.name}`);
    expect(answer.status).toBe(404);
    expect(answer.headers['content-type'] ?? '').not.toContain('image/');
  });
});
