import { describe, expect, test } from 'vitest';

import { baseHeaders, pagePolicy, policyHeader } from './headers.ts';

// Reads a policy into its directives, each with its list of sources.
function directives(policy: string): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const part of policy.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    const [name, ...sources] = tokens;
    if (name !== undefined) result.set(name, sources);
  }
  return result;
}

describe('baseHeaders', () => {
  test('gives nosniff, the opener policy and the permissions policy to both services', () => {
    for (const service of ['web', 'app'] as const) {
      const headers = baseHeaders(service, false);
      expect(headers['X-Content-Type-Options']).toBe('nosniff');
      expect(headers['Cross-Origin-Opener-Policy']).toBe('same-origin');
      expect(headers['Permissions-Policy']).toBe(
        'camera=(), microphone=(), geolocation=(), payment=()',
      );
    }
  });

  test('gives web the referrer policy strict-origin-when-cross-origin', () => {
    expect(baseHeaders('web', false)['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(baseHeaders('web', true)['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
  });

  test('gives app the referrer policy same-origin', () => {
    expect(baseHeaders('app', false)['Referrer-Policy']).toBe('same-origin');
    expect(baseHeaders('app', true)['Referrer-Policy']).toBe('same-origin');
  });

  test.each(['web', 'app'] as const)(
    'gives %s Strict-Transport-Security for one year, with no subdomains and no preload, when secure',
    (service) => {
      const value = baseHeaders(service, true)['Strict-Transport-Security'];
      expect(value).toBe('max-age=31536000');
    },
  );

  test.each(['web', 'app'] as const)(
    'gives %s no Strict-Transport-Security when not secure',
    (service) => {
      expect(baseHeaders(service, false)['Strict-Transport-Security']).toBeUndefined();
      expect(
        Object.keys(baseHeaders(service, false)).map((key) => key.toLowerCase()),
      ).not.toContain('strict-transport-security');
    },
  );

  test('names no header whose value is empty', () => {
    for (const secure of [true, false]) {
      for (const value of Object.values(baseHeaders('web', secure))) {
        expect(value.length).toBeGreaterThan(0);
      }
    }
  });
});

/** Directives of what a page loads: the policy of a page holds them (page-policy.test.ts), this header must not. */
const LOADING = ['default-src', 'script-src', 'style-src', 'img-src', 'font-src', 'connect-src'];

describe('policyHeader for web', () => {
  test('holds the directives that no setting changes, and no other', () => {
    const policy = directives(policyHeader({ service: 'web' }));
    expect([...policy.keys()]).toEqual([
      'base-uri',
      'object-src',
      'frame-ancestors',
      'form-action',
      'frame-src',
    ]);
    expect(policy.get('base-uri')).toEqual(["'none'"]);
    expect(policy.get('object-src')).toEqual(["'none'"]);
    expect(policy.get('frame-ancestors')).toEqual(["'none'"]);
    expect(policy.get('form-action')).toEqual(["'self'"]);
    expect(policy.get('frame-src')).toEqual(["'none'"]);
  });

  test('names no host when none is given', () => {
    expect(policyHeader({ service: 'web' })).not.toMatch(/https?:/);
    expect(policyHeader({ service: 'web', donate: false })).not.toMatch(/https?:/);
  });

  test('adds the PayPal host to form-action and to nothing else with donate', () => {
    const plain = directives(policyHeader({ service: 'web' }));
    const donate = directives(policyHeader({ service: 'web', donate: true }));
    expect(donate.get('form-action')).toEqual(["'self'", 'https://www.paypal.com']);
    for (const [name, sources] of plain) {
      if (name !== 'form-action') expect(donate.get(name)).toEqual(sources);
    }
    expect([...donate.keys()]).toEqual([...plain.keys()]);
  });

  // This header is the policy of an answer that is not a page, and of a page while the framework writes
  // no policy of its own (its development server): a `default-src` here would refuse what such a page
  // loads.
  test.each(LOADING)('leaves %s to the policy of a page', (name) => {
    expect(directives(policyHeader({ service: 'web', donate: true })).has(name)).toBe(false);
  });
});

describe('policyHeader for app', () => {
  test('holds form-action self and frame-src none when nothing is given, and no other host', () => {
    const header = policyHeader({ service: 'app' });
    const policy = directives(header);
    expect(policy.get('form-action')).toEqual(["'self'"]);
    expect(policy.get('frame-src')).toEqual(["'none'"]);
    expect(policy.get('frame-ancestors')).toEqual(["'none'"]);
    expect(policy.get('base-uri')).toEqual(["'none'"]);
    expect(policy.get('object-src')).toEqual(["'none'"]);
    expect(header).not.toMatch(/https?:/);
  });

  test('adds the identity provider origin to form-action and to nothing else', () => {
    const plain = directives(policyHeader({ service: 'app' }));
    const policy = directives(
      policyHeader({ service: 'app', identityOrigin: 'https://id.example.org' }),
    );
    expect(policy.get('form-action')).toEqual(["'self'", 'https://id.example.org']);
    for (const [name, sources] of plain) {
      if (name !== 'form-action') expect(policy.get(name)).toEqual(sources);
    }
  });

  test('sets frame-src to the chat origin when given, in place of none', () => {
    const policy = directives(
      policyHeader({ service: 'app', chatOrigin: 'https://chat.example.org' }),
    );
    expect(policy.get('frame-src')).toEqual(['https://chat.example.org']);
    expect(policy.get('form-action')).toEqual(["'self'"]);
  });

  test('names only the hosts that were given when both are', () => {
    const header = policyHeader({
      service: 'app',
      identityOrigin: 'http://127.0.0.1:4403',
      chatOrigin: 'https://chat.example.org',
    });
    const hosts = header.match(/https?:\/\/[^\s;]+/g) ?? [];
    expect(hosts.sort()).toEqual(['http://127.0.0.1:4403', 'https://chat.example.org']);
  });

  test('does not name the PayPal host, with the donate option or without', () => {
    expect(policyHeader({ service: 'app' })).not.toContain('paypal');
    expect(policyHeader({ service: 'app', donate: true })).not.toContain('paypal');
  });

  test.each(LOADING)('leaves %s to the policy of a page', (name) => {
    expect(directives(policyHeader({ service: 'app' })).has(name)).toBe(false);
  });

  test.each([
    'https://id.example.org/path',
    'https://id.example.org/?a=1',
    'http://id.example.org',
    'id.example.org',
    '',
    'ftp://id.example.org',
    "https://id.example.org; script-src 'unsafe-inline'",
  ])('throws for an identity provider origin out of form: %j', (identityOrigin) => {
    expect(() => policyHeader({ service: 'app', identityOrigin })).toThrow();
  });

  test.each([
    'https://chat.example.org/room',
    'http://chat.example.org',
    'chat.example.org',
    '',
    'https://chat.example.org; frame-src *',
  ])('throws for a chat origin out of form: %j', (chatOrigin) => {
    expect(() => policyHeader({ service: 'app', chatOrigin })).toThrow();
  });

  // A setting may write its origin with the slash that ends it: `isOrigin` takes it. In a policy a source
  // with a path is narrower than its origin, so the origin is written without it.
  test('writes the origins given with a slash at their end without the slash', () => {
    const header = policyHeader({
      service: 'app',
      identityOrigin: 'https://id.example.org/',
      chatOrigin: 'https://chat.example.org/',
    });
    expect(header).toContain("form-action 'self' https://id.example.org;");
    expect(header).toMatch(/frame-src https:\/\/chat\.example\.org$/);
    expect(header).not.toMatch(/example\.org\//);
  });
});

describe('policyHeader leaves out what belongs to the other service', () => {
  test('web names neither the chat origin nor the identity provider', () => {
    const header = policyHeader({
      service: 'web',
      chatOrigin: 'https://chat.example.org',
      identityOrigin: 'https://id.example.org',
    });
    expect(header).not.toContain('chat.example.org');
    expect(header).not.toContain('id.example.org');
    expect(header).toContain("frame-src 'none'");
    expect(header).toContain("form-action 'self';");
  });

  test('still refuses an origin out of form that it would leave out', () => {
    expect(() =>
      policyHeader({ service: 'web', chatOrigin: 'https://chat.example.org/x' }),
    ).toThrow();
    expect(() => policyHeader({ service: 'web', identityOrigin: 'id.example.org' })).toThrow();
  });
});

// The statistics origin is a source of a page's policy alone (page-policy.test.ts). This header takes the
// option so that one set of options serves both, checks it as an origin, and writes nothing of it.
describe('policyHeader and the statistics origin', () => {
  test.each(['web', 'app'] as const)('%s: names it in no directive', (service) => {
    const plain = policyHeader({ service });
    const counted = policyHeader({ service, statisticsOrigin: 'https://stats.example.org' });
    expect(counted).toBe(plain);
    expect(counted).not.toContain('stats.example.org');
  });

  test.each(['web', 'app'] as const)('%s: throws for one out of form', (service) => {
    for (const statisticsOrigin of [
      'https://stats.example.org/script.js',
      'http://stats.example.org',
      'stats.example.org',
      '',
      "https://stats.example.org; script-src 'unsafe-inline'",
    ]) {
      expect(() => policyHeader({ service, statisticsOrigin }), statisticsOrigin).toThrow();
    }
  });
});

// docs/slices/P0-02c.md, part 2, decision 27 and acceptance 41: the sign-out's post is followed by
// redirects to the provider, back to `/` and then to the public site, and a browser may check
// `form-action` at each of them, so `app` names the public site's origin after `'self'` and the provider.
describe('policyHeader for app and the public site origin (P0-02c acceptance 41)', () => {
  test('41: names self, the identity provider and the public site in form-action, in that order', () => {
    const policy = directives(
      policyHeader({
        service: 'app',
        identityOrigin: 'https://id.example.org',
        webOrigin: 'https://example.org',
      }),
    );
    expect(policy.get('form-action')).toEqual([
      "'self'",
      'https://id.example.org',
      'https://example.org',
    ]);
  });

  test('41: adds the public site origin to form-action and to nothing else', () => {
    const plain = directives(
      policyHeader({ service: 'app', identityOrigin: 'https://id.example.org' }),
    );
    const policy = directives(
      policyHeader({
        service: 'app',
        identityOrigin: 'https://id.example.org',
        webOrigin: 'https://example.org',
      }),
    );
    expect([...policy.keys()]).toEqual([...plain.keys()]);
    for (const [name, sources] of plain) {
      if (name !== 'form-action') expect(policy.get(name), name).toEqual(sources);
    }
  });

  test('41: names the public site after self when no identity provider is given', () => {
    const policy = directives(policyHeader({ service: 'app', webOrigin: 'https://example.org' }));
    expect(policy.get('form-action')).toEqual(["'self'", 'https://example.org']);
  });

  test('41: writes the public site origin given with a slash at its end without the slash', () => {
    const header = policyHeader({
      service: 'app',
      identityOrigin: 'https://id.example.org/',
      webOrigin: 'https://example.org/',
    });
    expect(header).toContain("form-action 'self' https://id.example.org https://example.org;");
    expect(header).not.toMatch(/example\.org\//);
  });

  test('41: names the public site origin in the form-action of a page of app', () => {
    const framework = "script-src 'self'; style-src 'self'; style-src-attr 'none';";
    const policy = directives(
      pagePolicy(framework, {
        service: 'app',
        identityOrigin: 'https://id.example.org',
        webOrigin: 'https://example.org',
      }),
    );
    expect(policy.get('form-action')).toEqual([
      "'self'",
      'https://id.example.org',
      'https://example.org',
    ]);
  });

  test('41: the public site does not name its own origin in its form-action', () => {
    const policy = directives(policyHeader({ service: 'web', webOrigin: 'https://example.org' }));
    expect(policy.get('form-action')).toEqual(["'self'"]);
  });

  test.each([
    'https://example.org/path',
    'https://example.org/?a=1',
    'http://example.org',
    'example.org',
    '',
    "https://example.org; script-src 'unsafe-inline'",
  ])('41: throws for a public site origin out of form: %j', (webOrigin) => {
    expect(() => policyHeader({ service: 'app', webOrigin })).toThrow();
  });
});
