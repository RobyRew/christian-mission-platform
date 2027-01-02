import { expect, test } from '../support/fixtures.ts';
import { takeRefusal, watchRefusals } from '../support/policy.ts';
import { rawGet } from '../support/raw-request.ts';
import {
  ANALYTICS,
  APP_ORIGIN,
  IDP_ORIGIN,
  WEB_HOME_ORIGIN,
  WEB_LIVE_ORIGIN,
  WEB_ORIGIN,
  WEB_PLAIN_ORIGIN,
} from '../support/servers.ts';

// docs/slices/P0-10.md, acceptance tests 12 to 14: the base headers, the content policy and the rule on
// the form of a path, as the two services serve them.

const STATISTICS_ORIGIN = new URL(ANALYTICS.script).origin;
const PAYPAL = 'https://www.paypal.com';
const NOWHERE = '/an-address-without-a-page';

type Headers = Readonly<Record<string, string | string[] | undefined>>;

/** The headers of decision 3. Every service under test is reached over HTTP, so none binds to HTTPS. */
function expectBaseHeaders(headers: Headers, service: 'web' | 'app', what: string): void {
  expect(headers['x-content-type-options'], what).toBe('nosniff');
  expect(headers['referrer-policy'], what).toBe(
    service === 'app' ? 'same-origin' : 'strict-origin-when-cross-origin',
  );
  expect(headers['cross-origin-opener-policy'], what).toBe('same-origin');
  expect(headers['permissions-policy'], what).toBe(
    'camera=(), microphone=(), geolocation=(), payment=()',
  );
  expect(headers['strict-transport-security'], what).toBeUndefined();
}

/** The policy of an answer: one header, holding one policy. */
function policyOf(headers: Headers, what: string): string {
  const policy = headers['content-security-policy'];
  expect(typeof policy, what).toBe('string');
  const text = typeof policy === 'string' ? policy : '';
  // A comma would begin a second policy, which a browser enforces apart from the first.
  expect(text, what).not.toContain(',');
  return text;
}

/** A policy read into its directives, each with its sources. A name written twice fails the test. */
function directives(policy: string): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const part of policy.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/).filter(Boolean);
    if (name === undefined) continue;
    expect(result.has(name), `${name} is written once`).toBe(false);
    result.set(name, sources);
  }
  return result;
}

const FIXED = ['base-uri', 'object-src', 'frame-ancestors', 'form-action', 'frame-src'] as const;
const LOADING = [
  'default-src',
  'script-src',
  'style-src',
  'style-src-attr',
  'img-src',
  'font-src',
  'connect-src',
] as const;

/** The five directives every answer carries. */
function expectFixed(policy: Map<string, string[]>, formAction: string[], what: string): void {
  expect(policy.get('base-uri'), what).toEqual(["'none'"]);
  expect(policy.get('object-src'), what).toEqual(["'none'"]);
  expect(policy.get('frame-ancestors'), what).toEqual(["'none'"]);
  expect(policy.get('form-action'), what).toEqual(formAction);
  expect(policy.get('frame-src'), what).toEqual(["'none'"]);
}

const HASH = /^'sha256-[A-Za-z0-9+/]{43}='$/;

/** What the policy of a page holds beside those: its scripts and styles by hash, the rest from the site. */
function expectLoading(policy: Map<string, string[]>, statistics: boolean, what: string): void {
  const own = ["'self'"];
  const counted = statistics ? [STATISTICS_ORIGIN] : [];
  expect(policy.get('default-src'), what).toEqual(own);
  expect(policy.get('img-src'), what).toEqual(own);
  expect(policy.get('font-src'), what).toEqual(own);
  expect(policy.get('connect-src'), what).toEqual([...own, ...counted]);
  expect(policy.get('style-src-attr'), what).toEqual(["'none'"]);

  const scripts = policy.get('script-src') ?? [];
  expect(scripts[0], what).toBe("'self'");
  expect(scripts.filter((source) => HASH.test(source)).length, what).toBeGreaterThan(0);
  expect(
    scripts.slice(1).filter((source) => !HASH.test(source)),
    what,
  ).toEqual(counted);

  const styles = policy.get('style-src') ?? [];
  expect(styles[0], what).toBe("'self'");
  expect(
    styles.slice(1).filter((source) => !HASH.test(source)),
    what,
  ).toEqual([]);
}

test.describe('the base headers', () => {
  test('web sends them with a page, an unknown address, a file of the build, the probe, the files a route writes, an address that leads on and a refusal', async ({
    request,
  }) => {
    const page = await request.get(`${WEB_ORIGIN}/preview/shell`);
    expect(page.status()).toBe(200);
    expectBaseHeaders(page.headers(), 'web', 'a page');

    // The adapter answers a file of the build itself, without the middleware.
    const file = /href="(\/_astro\/[^"]+\.css)"/.exec(await page.text())?.[1];
    if (file === undefined) throw new Error('The page links no style sheet of the build');
    const sheet = await request.get(`${WEB_ORIGIN}${file}`);
    expect(sheet.status()).toBe(200);
    expect(sheet.headers()['content-type']).toContain('text/css');
    expectBaseHeaders(sheet.headers(), 'web', file);

    for (const [path, status] of [
      [NOWHERE, 404],
      ['/healthz', 200],
      ['/robots.txt', 200],
      ['/sitemap.xml', 200],
      // An address that leads on to the page that holds it now (apps/web/src/moved.ts).
      ['/calendar', 301],
    ] as const) {
      const response = await request.get(`${WEB_ORIGIN}${path}`, { maxRedirects: 0 });
      expect(response.status(), path).toBe(status);
      expectBaseHeaders(response.headers(), 'web', path);
    }

    const refused = await request.fetch(`${WEB_ORIGIN}/healthz`, { method: 'POST' });
    expect(refused.status()).toBe(405);
    expectBaseHeaders(refused.headers(), 'web', 'a method the route does not name');
  });

  test('app sends them with its probe and with its refusals', async ({ request }) => {
    for (const [method, path, status] of [
      ['GET', '/healthz', 200],
      ['GET', '/no-such-route', 404],
      ['POST', '/healthz', 405],
    ] as const) {
      const response = await request.fetch(`${APP_ORIGIN}${path}`, { method });
      expect(response.status(), `${method} ${path}`).toBe(status);
      expectBaseHeaders(response.headers(), 'app', `${method} ${path}`);
    }
  });
});

test.describe('the content policy of a page', () => {
  for (const [what, address, donate, statistics] of [
    ['a preview page', `${WEB_ORIGIN}/preview/shell`, true, false],
    [
      'an unknown address where the preview pages are shown',
      `${WEB_ORIGIN}${NOWHERE}`,
      true,
      false,
    ],
    [
      'an unknown address on a site with a donate action that counts its visits',
      `${WEB_LIVE_ORIGIN}${NOWHERE}`,
      true,
      true,
    ],
    ['an unknown address on a site with neither', `${WEB_PLAIN_ORIGIN}${NOWHERE}`, false, false],
  ] as const) {
    test(`${what}: one policy, its scripts by hash and everything else from the site`, async ({
      request,
    }) => {
      const response = await request.get(address);
      const text = policyOf(response.headers(), what);
      const policy = directives(text);

      expect([...policy.keys()].sort(), what).toEqual([...FIXED, ...LOADING].sort());
      expectFixed(policy, donate ? ["'self'", PAYPAL] : ["'self'"], what);
      expectLoading(policy, statistics, what);
      expect(text, what).not.toContain('unsafe');
      expect(text, what).not.toContain('*');
      // The framework writes its policy as a header: the page holds no second one in its markup.
      expect(await response.text(), what).not.toMatch(/http-equiv/i);
    });
  }

  test('names no host at all where no setting names one', async ({ request }) => {
    const response = await request.get(`${WEB_PLAIN_ORIGIN}${NOWHERE}`);
    expect(policyOf(response.headers(), 'the plain site')).not.toMatch(/https?:/);
  });
});

test.describe('the content policy of an answer that is not a page', () => {
  for (const [name, origin, paths, formAction, hosts] of [
    ['web', WEB_PLAIN_ORIGIN, ['/healthz', '/robots.txt', '/sitemap.xml'], ["'self'"], 'no host'],
    // docs/slices/P0-02c.md, part 2, decision 27 and acceptance test 41: `app`'s form-action names
    // 'self', the identity provider's origin and the public site's, in that order. `app` is started with
    // the stand-in provider and the fifth instance of the site as those (playwright.config.ts).
    [
      'app',
      APP_ORIGIN,
      ['/healthz', '/no-such-route'],
      ["'self'", IDP_ORIGIN, WEB_HOME_ORIGIN],
      'no host but the provider and the public site in form-action',
    ],
  ] as const) {
    test(`${name} sends the five directives alone, naming ${hosts}`, async ({ request }) => {
      for (const path of paths) {
        const response = await request.get(`${origin}${path}`);
        const text = policyOf(response.headers(), path);
        const policy = directives(text);
        expect([...policy.keys()], path).toEqual([...FIXED]);
        expectFixed(policy, [...formAction], path);
        // The hosts the whole policy names are those of form-action, each once.
        expect(text.match(/https?:[^\s;]*/g) ?? [], path).toEqual(formAction.slice(1));
      }
    });
  }

  // docs/hardening.md, "The page in our own frame": the one page of `app` that a page of `app` may frame is drawn for
  // whoever edits it. The answer to anybody else keeps what every other answer has (page-editor-rules.spec.ts reads
  // the page itself, signed in).
  test('app lets nobody frame its refusal of the page that stands in the editor’s frame', async ({
    request,
  }) => {
    const path = '/admin/pages/terms/canvas';
    const response = await request.get(`${APP_ORIGIN}${path}`, { maxRedirects: 0 });
    expect(response.status()).toBe(401);
    const policy = directives(policyOf(response.headers(), path));
    expect(policy.get('frame-ancestors')).toEqual(["'none'"]);
  });

  test('names the donate host where the site has a donate action, and never the statistics origin', async ({
    request,
  }) => {
    const response = await request.get(`${WEB_LIVE_ORIGIN}/healthz`);
    const text = policyOf(response.headers(), 'the probe');
    const policy = directives(text);
    expect([...policy.keys()]).toEqual([...FIXED]);
    expectFixed(policy, ["'self'", PAYPAL], 'the probe');
    expect(text).not.toContain(STATISTICS_ORIGIN);
  });
});

test.describe('what a browser does with the policy of a page', () => {
  for (const [what, address] of [
    ['a preview page', `${WEB_ORIGIN}/preview/shell`],
    ['a preview page in Romanian', `${WEB_ORIGIN}/preview/shell?lang=ro`],
    ['the page of an unknown address', `${WEB_PLAIN_ORIGIN}${NOWHERE}`],
  ] as const) {
    test(`${what} is refused nothing`, async ({ page, blockedRequests }) => {
      const refusals = await watchRefusals(page);
      await page.goto(address);
      // The style sheet of the build is applied: the page is set in the site's own typeface.
      await expect(page.locator('body')).toHaveCSS('font-family', /Inter/);
      await page.waitForLoadState('networkidle');

      expect(refusals).toEqual([]);
      expect(blockedRequests).toEqual([]);
    });
  }

  test("the script of the page's frame runs, allowed by its hash", async ({ page }) => {
    const refusals = await watchRefusals(page);
    await page.goto(`${WEB_ORIGIN}/preview/shell`);

    // Written by the script of the bar once it has looked at the page (docs/slices/P1-05.md).
    await expect(page.locator('[data-site-bar]')).toHaveAttribute('data-pill-ready', '');
    expect(refusals).toEqual([]);
  });

  test('the statistics script loads from its origin and sends to it', async ({
    page,
    blockedRequests,
  }) => {
    const refusals = await watchRefusals(page);
    const sent: string[] = [];
    // Nothing listens on the statistics origin: the test answers for it. A request the policy refuses
    // never reaches these.
    await page.route(ANALYTICS.script, (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: `fetch(${JSON.stringify(`${STATISTICS_ORIGIN}/api/send`)}, { method: 'POST', body: '{}' }).then(() => { document.documentElement.dataset.counted = 'yes'; });`,
      }),
    );
    await page.route(`${STATISTICS_ORIGIN}/api/send`, (route) => {
      sent.push(route.request().method());
      return route.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': WEB_LIVE_ORIGIN },
        contentType: 'application/json',
        body: '{}',
      });
    });

    await page.goto(`${WEB_LIVE_ORIGIN}${NOWHERE}`);

    await expect(page.locator('html')).toHaveAttribute('data-counted', 'yes');
    expect(sent).toEqual(['POST']);
    expect(refusals).toEqual([]);
    expect(blockedRequests).toEqual([]);
  });

  test('a script from the statistics origin is refused where the site counts nothing', async ({
    page,
    policyRefusals,
  }) => {
    const refusals = await watchRefusals(page);
    let asked = false;
    await page.route(ANALYTICS.script, (route) => {
      asked = true;
      return route.fulfill({ contentType: 'text/javascript', body: '' });
    });
    await page.goto(`${WEB_PLAIN_ORIGIN}${NOWHERE}`);

    await page.evaluate((address) => {
      const script = document.createElement('script');
      script.src = address;
      document.head.append(script);
    }, ANALYTICS.script);

    await expect.poll(() => refusals).toHaveLength(1);
    expect(refusals[0]).toMatch(/^script-src/);
    expect(refusals[0]).toContain(STATISTICS_ORIGIN);
    expect(asked).toBe(false);
    await takeRefusal(policyRefusals, /script-src/);
  });

  // Each of these is what the policy exists to refuse. That the refusal is seen here is also what gives
  // the tests above their meaning: a refusal on one of those pages would have been reported the same way.
  // The console's line is taken out of the list that fails every other test of these specs.
  test('a script written into the page is refused and reported', async ({
    page,
    policyRefusals,
  }) => {
    const refusals = await watchRefusals(page);
    await page.goto(`${WEB_ORIGIN}/preview/shell`);

    await page.evaluate(() => {
      const script = document.createElement('script');
      script.textContent = 'document.documentElement.dataset.written = "ran"';
      document.head.append(script);
    });

    await expect.poll(() => refusals).toHaveLength(1);
    expect(refusals[0]).toMatch(/^script-src/);
    await expect(page.locator('html')).not.toHaveAttribute('data-written');
    await takeRefusal(policyRefusals, /script-src/);
  });

  test('a handler written as an attribute is refused and reported', async ({
    page,
    policyRefusals,
  }) => {
    const refusals = await watchRefusals(page);
    await page.goto(`${WEB_ORIGIN}/preview/shell`);

    await page.evaluate(() => {
      const button = document.createElement('button');
      button.setAttribute('onclick', 'document.documentElement.dataset.handled = "ran"');
      document.body.append(button);
      button.click();
    });

    await expect.poll(() => refusals).toHaveLength(1);
    expect(refusals[0]).toMatch(/^script-src/);
    await expect(page.locator('html')).not.toHaveAttribute('data-handled');
    await takeRefusal(policyRefusals, /script-src/);
  });

  test('a style attribute is refused and reported', async ({ page, policyRefusals }) => {
    const refusals = await watchRefusals(page);
    await page.goto(`${WEB_ORIGIN}/preview/shell`);

    const width = await page.evaluate(() => {
      const box = document.createElement('div');
      box.id = 'policy-probe';
      box.setAttribute('style', 'width: 123px');
      document.body.append(box);
      return getComputedStyle(box).width;
    });

    expect(width).not.toBe('123px');
    await expect.poll(() => refusals).toHaveLength(1);
    expect(refusals[0]).toMatch(/^style-src/);

    // What a script of the site does instead: a property set through the element's style object.
    const set = await page.evaluate(() => {
      const box = document.querySelector<HTMLElement>('#policy-probe');
      if (box === null) return '';
      box.style.width = '321px';
      return getComputedStyle(box).width;
    });
    expect(set).toBe('321px');
    expect(refusals).toHaveLength(1);
    await takeRefusal(policyRefusals, /style-src/);
  });
});

// A request target is sent exactly as written (support/raw-request.ts): a browser would rewrite most of
// these before sending them.
const OUT_OF_FORM = [
  '//example.org/',
  '/preview//shell',
  '/preview/./shell',
  '/preview/../shell',
  '/preview/shell//',
  '/preview\\shell',
  '/%2e%2e/healthz',
  '/%2E%2E/healthz',
  '/preview%2fshell',
  '/preview%2Fshell',
  '/preview%5cshell',
  '/preview%5Cshell',
  '/%70review/shell',
  '/preview/%73hell',
  '/healthz%00',
  '/healthz%zz',
  '/healthz%',
  '/%ff',
  '/%c3%28',
  '/healthz#/x',
  'http://example.org/healthz',
  '*',
] as const;

test.describe('a path that is not in normal form', () => {
  for (const [name, origin] of [
    ['web', WEB_ORIGIN],
    ['web without the preview pages', WEB_LIVE_ORIGIN],
    ['app', APP_ORIGIN],
  ] as const) {
    test(`${name} answers each with 400, the base headers, no redirect and no body`, async () => {
      for (const path of OUT_OF_FORM) {
        const answer = await rawGet(origin, path);
        expect(answer.status, path).toBe(400);
        expectBaseHeaders(answer.headers, name === 'app' ? 'app' : 'web', path);
        expect(answer.location, path).toBeUndefined();
        expect(answer.length, path).toBe(0);
      }
    });
  }

  test('a path that ends in a slash is answered as the path without it', async () => {
    for (const [origin, path, status] of [
      [WEB_ORIGIN, '/preview/shell', 200],
      [WEB_ORIGIN, NOWHERE, 404],
      [WEB_ORIGIN, '/healthz', 200],
      [APP_ORIGIN, '/healthz', 200],
    ] as const) {
      const plain = await rawGet(origin, path);
      const slashed = await rawGet(origin, `${path}/`);
      expect(plain.status, path).toBe(status);
      expect(slashed.status, `${path}/`).toBe(status);
      expect(slashed.location, `${path}/`).toBeUndefined();
      expect(slashed.length, `${path}/`).toBe(plain.length);
    }
  });

  test('a path with letters outside ASCII, escaped as a browser escapes them, reaches the site', async () => {
    const answer = await rawGet(WEB_ORIGIN, '/%C8%99coal%C4%83');
    expect(answer.status).toBe(404);
    expect(answer.length).toBeGreaterThan(0);
  });
});
