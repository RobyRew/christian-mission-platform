import { describe, expect, test } from 'vitest';

import { HREF_MAX } from '../src/limits.ts';
import { safeHref } from '../src/links.ts';

// docs/slices/P1-04.md, decision 8 and acceptance test 1.

const REFUSED = { error: 'link' };

describe('safeHref: what it accepts', () => {
  test('accepts an https address with a query and a fragment, as written', () => {
    expect(safeHref('https://example.org/a?b=c#d')).toEqual({
      href: 'https://example.org/a?b=c#d',
    });
  });

  test('accepts a path of the site with a query', () => {
    expect(safeHref('/about?lang=ro')).toEqual({ href: '/about?lang=ro' });
  });

  test('accepts a path made of every allowed character', () => {
    expect(safeHref('/a-b.c_d~e/f?g=h&i=j%20k+l#m')).toEqual({
      href: '/a-b.c_d~e/f?g=h&i=j%20k+l#m',
    });
  });

  test('trims the spaces around an address before judging it', () => {
    expect(safeHref('  /about  ')).toEqual({ href: '/about' });
    expect(safeHref('\n https://example.org/a \t')).toEqual({ href: 'https://example.org/a' });
  });

  test('returns an https address as URL writes it', () => {
    expect(safeHref('HTTPS://EXAMPLE.ORG/a')).toEqual({ href: 'https://example.org/a' });
    expect(safeHref('https://example.org')).toEqual({ href: new URL('https://example.org').href });
  });

  test('accepts an https address of exactly the most characters', () => {
    const base = 'https://example.org/';
    const address = base + 'a'.repeat(HREF_MAX - base.length);
    expect(address).toHaveLength(HREF_MAX);
    expect(safeHref(address)).toEqual({ href: address });
  });

  test('accepts a path of exactly the most characters', () => {
    const address = '/' + 'a'.repeat(HREF_MAX - 1);
    expect(safeHref(address)).toEqual({ href: address });
  });
});

describe('safeHref: refused schemes', () => {
  const forms: [string, string][] = [
    ['http', 'http://example.org'],
    ['javascript', 'javascript:alert(1)'],
    ['data', 'data:text/html,<b>x</b>'],
    ['mailto', 'mailto:a@example.org'],
    ['tel', 'tel:+40123456789'],
    ['ftp', 'ftp://example.org/file'],
    ['file', 'file:///etc/passwd'],
    ['about', 'about:blank'],
    ['vbscript', 'vbscript:msgbox(1)'],
    ['blob', 'blob:https://example.org/1'],
  ];

  test.each(forms)('refuses a %s address', (_name, address) => {
    expect(safeHref(address)).toEqual(REFUSED);
  });

  test.each(forms)('refuses a %s address in capitals', (_name, address) => {
    expect(safeHref(address.toUpperCase())).toEqual(REFUSED);
  });

  test('refuses JavaScript: in mixed case', () => {
    expect(safeHref('JavaScript:alert(1)')).toEqual(REFUSED);
    expect(safeHref('jAvAsCrIpT:alert(1)')).toEqual(REFUSED);
  });

  test.each(forms)('refuses a %s address with spaces around it', (_name, address) => {
    expect(safeHref(`   ${address}   `)).toEqual(REFUSED);
    expect(safeHref(`\t${address}\n`)).toEqual(REFUSED);
  });

  test('refuses a scheme broken up by a tab, a line break or a null', () => {
    expect(safeHref('java\tscript:alert(1)')).toEqual(REFUSED);
    expect(safeHref('java\nscript:alert(1)')).toEqual(REFUSED);
    expect(safeHref('java\u0000script:alert(1)')).toEqual(REFUSED);
    expect(safeHref('\u0001javascript:alert(1)')).toEqual(REFUSED);
  });

  test('refuses a scheme written with entities or percent signs', () => {
    expect(safeHref('&#106;avascript:alert(1)')).toEqual(REFUSED);
    expect(safeHref('%6Aavascript:alert(1)')).toEqual(REFUSED);
  });
});

describe('safeHref: refused shapes', () => {
  test('refuses a protocol-relative address', () => {
    expect(safeHref('//example.org')).toEqual(REFUSED);
    expect(safeHref('  //example.org/a  ')).toEqual(REFUSED);
  });

  test('refuses a backslash after the first slash', () => {
    expect(safeHref('/\\example.org')).toEqual(REFUSED);
    expect(safeHref('/\\/example.org')).toEqual(REFUSED);
  });

  test('refuses a backslash anywhere in a path', () => {
    expect(safeHref('/a\\b')).toEqual(REFUSED);
  });

  test('refuses a user name or a password in an https address', () => {
    expect(safeHref('https://user:pass@example.org')).toEqual(REFUSED);
    expect(safeHref('https://user@example.org')).toEqual(REFUSED);
    expect(safeHref('https://:pass@example.org')).toEqual(REFUSED);
  });

  test('refuses an https address with no host', () => {
    expect(safeHref('https://')).toEqual(REFUSED);
    expect(safeHref('https:///')).toEqual(REFUSED);
  });

  test('refuses an address of one more character than the most', () => {
    const base = 'https://example.org/';
    expect(safeHref(base + 'a'.repeat(HREF_MAX + 1 - base.length))).toEqual(REFUSED);
    expect(safeHref('/' + 'a'.repeat(HREF_MAX))).toEqual(REFUSED);
  });

  test('refuses an empty address and one of spaces', () => {
    expect(safeHref('')).toEqual(REFUSED);
    expect(safeHref('   ')).toEqual(REFUSED);
    expect(safeHref('\n\t')).toEqual(REFUSED);
  });

  test('refuses an address with neither a scheme nor a leading slash', () => {
    expect(safeHref('example.org')).toEqual(REFUSED);
    expect(safeHref('www.example.org/a')).toEqual(REFUSED);
    expect(safeHref('about')).toEqual(REFUSED);
    expect(safeHref('./about')).toEqual(REFUSED);
    expect(safeHref('../about')).toEqual(REFUSED);
    expect(safeHref('#top')).toEqual(REFUSED);
  });

  test('refuses a path with a character outside the allowed set', () => {
    for (const bad of [
      '/a b',
      '/a"b',
      "/a'b",
      '/a<b',
      '/a>b',
      '/a:b',
      '/a@b',
      '/a(b',
      '/a\u0000b',
      '/a\tb',
    ]) {
      expect(safeHref(bad), bad).toEqual(REFUSED);
    }
  });

  test('refuses a path that starts with a slash and a backslash or a second slash', () => {
    expect(safeHref('//')).toEqual(REFUSED);
    expect(safeHref('/\\')).toEqual(REFUSED);
  });
});

// Added by the lead after the mutation checks of part 1: each rule below could be taken out of `safeHref`
// without a test failing.
describe('safeHref: what only one rule refuses', () => {
  test('refuses a space inside an https address, which URL would write as %20', () => {
    expect(new URL('https://example.org/a b').href).toBe('https://example.org/a%20b');
    expect(safeHref('https://example.org/a b')).toEqual(REFUSED);
    expect(safeHref('https://example.org/?q=a b')).toEqual(REFUSED);
  });

  test('refuses a tab or a line break inside an https address, which URL would drop', () => {
    expect(new URL('https://exam\tple.org/').href).toBe('https://example.org/');
    expect(safeHref('https://exam\tple.org/')).toEqual(REFUSED);
    expect(safeHref('https://example.org/a\nb')).toEqual(REFUSED);
    expect(safeHref('https://example.org/a\rb')).toEqual(REFUSED);
  });

  test('refuses a control character inside an https address', () => {
    expect(safeHref('https://example.org/a\u0000b')).toEqual(REFUSED);
    expect(safeHref('https://example.org/a\u007fb')).toEqual(REFUSED);
    expect(safeHref('https://example.org/a\u0085b')).toEqual(REFUSED);
  });

  test('refuses an address within the limit as typed that URL writes longer than the limit', () => {
    const base = 'https://example.org/';
    // Each of these letters is one character as typed and six as URL writes it.
    const address = base + 'é'.repeat(HREF_MAX - base.length);
    expect(Array.from(address)).toHaveLength(HREF_MAX);
    expect(new URL(address).href.length).toBeGreaterThan(HREF_MAX);
    expect(safeHref(address)).toEqual(REFUSED);
  });

  test('accepts an address with letters outside ASCII while what URL writes stays within the limit', () => {
    expect(safeHref('https://example.org/café')).toEqual({ href: 'https://example.org/caf%C3%A9' });
  });
});
