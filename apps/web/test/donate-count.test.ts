/**
 * Where a visitor of the donate action came from, as the form carries it (docs/slices/P1-10.md, "Part 2: the
 * contract", 1, 3, 6 and 7): `visitFrom` reads the host of the `Referer` of the page the form is drawn on when
 * it is another site's, and `donateForm` writes it into the form's address, never into the fields that go to
 * the provider; the setting that names the header of the country, and who is believed when they send it; and
 * the limit of an address on a clock of the test (4, and ruling 10).
 *
 * The codes the header may hold, and the count itself, are asked over HTTP in donate.integration.test.ts.
 */
import { donateForm, donatePass } from '@platform/core/donate';
import { parseTrustedProxies } from '@platform/core/http/client-address';
import { SettingsError } from '@platform/core/settings';
import { describe, expect, test } from 'vitest';

import { cameFrom, countryOf, donateBucket, UNKNOWN_COUNTRY, visitFrom } from '../src/donate.ts';
import { loadSettings } from '../src/settings.ts';

const ORIGIN = 'https://www.example.org';
const BUTTON = 'TESTBUTTON0001';

/** The form a hosted button's fields make: what the provider receives, whatever the visit. */
const FIELDS = [
  { name: 'cmd', value: '_s-xclick' },
  { name: 'hosted_button_id', value: BUTTON },
];

/** What `stat_counter` takes as the host of a visit (migrations/0028_stat_counter.sql). */
const STORED_FORM = /^[a-z0-9.-]{0,253}$/;

/** The read of a page with this `Referer`, or with none. */
function visit(referer?: string): Request {
  return new Request(`${ORIGIN}/get-involved`, {
    headers: referer === undefined ? {} : { referer },
  });
}

/** The address of the form on the page that visit is answered with. */
function formAddress(referer?: string): string {
  return donateForm(BUTTON, visitFrom(visit(referer), ORIGIN)).action;
}

/** A host of exactly `length` characters, in labels a name may have. */
function hostOf(length: number): string {
  const end = '.example';
  const labels = 'abcdefghi.'.repeat(Math.ceil(length / 10)).slice(0, length - end.length);
  return `${labels.replace(/\.$/, 'x')}${end}`;
}

describe('the donate form', () => {
  test("posts to the site, with the provider's two fields", () => {
    expect(donateForm(BUTTON)).toEqual({ action: '/donate', fields: FIELDS });
  });

  test('carries the host of the visit in its address and never in its fields', () => {
    expect(donateForm(BUTTON, 'search.example')).toEqual({
      action: '/donate?from=search.example',
      fields: FIELDS,
    });
  });

  test("is passed on to the provider's address, which names no visit", () => {
    expect(donatePass()).toBe('https://www.paypal.com/cgi-bin/webscr');
  });
});

describe('cameFrom', () => {
  const on = (search: string): URL => new URL(`${ORIGIN}/get-involved${search}`);

  test('the Referer of another site comes first, else the host the link carried', () => {
    const search = '?from=search.example';
    expect(cameFrom(visit('https://news.example/a'), on(search), ORIGIN)).toBe('news.example');
    expect(cameFrom(visit(`${ORIGIN}/`), on(search), ORIGIN)).toBe('search.example');
    expect(cameFrom(visit(undefined), on(search), ORIGIN)).toBe('search.example');
    expect(cameFrom(visit(`${ORIGIN}/`), on(''), ORIGIN)).toBeUndefined();
  });

  test('a host written into the address is held to the form of the counter, and never this site’s', () => {
    for (const written of ['a%20b', '%3Cscript%3E', new URL(ORIGIN).hostname, '']) {
      expect(cameFrom(visit(undefined), on(`?from=${written}`), ORIGIN), written).toBeUndefined();
    }
  });
});

describe('visitFrom', () => {
  test.each([
    ['another site', 'https://search.example/results', 'search.example'],
    ['another site over HTTP', 'http://search.example/', 'search.example'],
    ['another host of the same name', 'https://news.example.org/today', 'news.example.org'],
    ['upper case', 'HTTPS://Search.EXAMPLE/Results', 'search.example'],
    ['a port', 'https://search.example:8443/results', 'search.example'],
  ])('%s: its host', (_name, referer, host) => {
    expect(formAddress(referer)).toBe(`/donate?from=${host}`);
  });

  test('the path, the query and the user name of the address it came from are left out', () => {
    expect(formAddress('https://ana:pw-placeholder@search.example/people/ana?q=gift#top')).toBe(
      '/donate?from=search.example',
    );
  });

  test.each([
    ['no Referer', undefined],
    ['a page of this site', `${ORIGIN}/about?lang=ro`],
    ['the home of this site', `${ORIGIN}/`],
    ['this site in capitals', 'https://WWW.Example.org/about'],
    ['an empty Referer', ''],
    ['a text that is no address', 'search example'],
    ['a path alone', '/results'],
    ['an address without a host', 'about:blank'],
    [
      'an address of no web page, whose host has the stored form',
      'android-app://com.example.reader/',
    ],
  ])('%s: none', (_name, referer) => {
    expect(formAddress(referer)).toBe('/donate');
  });

  test('a host of 253 characters is taken, and one past that is none', () => {
    expect(hostOf(253)).toHaveLength(253);
    expect(formAddress(`https://${hostOf(253)}/`)).toBe(`/donate?from=${hostOf(253)}`);

    expect(hostOf(254)).toHaveLength(254);
    expect(formAddress(`https://${hostOf(254)}/`)).toBe('/donate');
    expect(formAddress(`https://${hostOf(1000)}/`)).toBe('/donate');
  });

  test.each([
    ['an IPv6 address', 'https://[2001:db8::1]/results'],
    ['a name with an underscore', 'https://my_site.example/results'],
    ['a name with a sign', "https://it's.example/results"],
  ])('%s gives no host the counter would refuse', (_name, referer) => {
    expect(visitFrom(visit(referer), ORIGIN) ?? '').toMatch(STORED_FORM);
  });
});

describe('countryOf', () => {
  const HEADER = 'X-Example-Country';

  /** The country read of a click sent by `peer`, whose header says Romania, with these proxies trusted. */
  function countryFrom(peer: string, proxies: string): string {
    const trustedProxies = parseTrustedProxies(proxies);
    if (trustedProxies === null) throw new Error('the proxies of the fixture are out of form');
    const request = new Request(`${ORIGIN}/donate`, {
      method: 'POST',
      headers: { [HEADER]: 'RO' },
    });
    return countryOf({ clientAddress: peer, request }, { countryHeader: HEADER, trustedProxies });
  }

  test.each([
    ['named by its address', '192.0.2.10', '192.0.2.10'],
    ['named by its network', '10.1.2.3', '10.0.0.0/8'],
  ])('reads the header of a proxy %s', (_name, peer, proxies) => {
    expect(countryFrom(peer, proxies)).toBe('RO');
  });

  test.each([
    ['another address than the proxy', '192.0.2.11', '192.0.2.10'],
    ['an address outside the network of the proxies', '127.0.0.1', '10.0.0.0/8'],
  ])('believes no header sent by %s', (_name, peer, proxies) => {
    expect(countryFrom(peer, proxies)).toBe(UNKNOWN_COUNTRY);
  });
});

describe('donateBucket', () => {
  test('counts twenty clicks of an address at once, and one more for each three minutes after', () => {
    let now = 1_800_000_000_000;
    const bucket = donateBucket(() => now);
    const take = (key = '198.51.100.1'): boolean => bucket.take(key).allowed;

    expect(Array.from({ length: 20 }, () => take())).toEqual(Array(20).fill(true));
    expect(take()).toBe(false);
    expect(take('198.51.100.2')).toBe(true);

    now += 3 * 60_000 - 1_000;
    expect(take()).toBe(false);
    now += 1_000;
    expect(take()).toBe(true);
    expect(take()).toBe(false);

    // An hour gives the twenty back, and no more than twenty are ever held.
    now += 5 * 60 * 60_000;
    expect(Array.from({ length: 21 }, () => take())).toEqual([
      ...Array<boolean>(20).fill(true),
      false,
    ]);
  });
});

describe('WEB_COUNTRY_HEADER', () => {
  const REQUIRED = {
    WEB_ORIGIN: ORIGIN,
    APP_ORIGIN: 'https://app.example.org',
    ORG_NAME: 'Example Mission',
  };

  test('may be left out, left empty, or name a header', () => {
    for (const env of [
      REQUIRED,
      { ...REQUIRED, WEB_COUNTRY_HEADER: '' },
      { ...REQUIRED, WEB_COUNTRY_HEADER: 'CF-IPCountry' },
    ]) {
      expect(loadSettings(env).origin).toBe(ORIGIN);
    }
  });

  test.each(['secret looking value', 'secret-looking-value:', 'secret-looking-value\r\nX-Other'])(
    'a value that no header can be named is refused by the name of the setting alone',
    (value) => {
      const attempt = () => loadSettings({ ...REQUIRED, WEB_COUNTRY_HEADER: value });

      expect(attempt).toThrow(SettingsError);
      expect(attempt).toThrow('Invalid settings: WEB_COUNTRY_HEADER');
      expect(attempt).not.toThrow(/secret/);
    },
  );
});
