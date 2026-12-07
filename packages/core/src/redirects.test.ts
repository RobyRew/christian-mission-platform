// Acceptance test 4 of docs/slices/P1-15.md (decision 12): an old address reduced to the source a redirect
// is stored under, and the targets a redirect may lead to.
import { describe, expect, test } from 'vitest';

import { isRedirectTarget, redirectSource } from './redirects.ts';

/** The source of `address` as a request's URL gives its path and query. */
function sourceOf(address: string): string | null {
  const url = new URL(address, 'https://www.example.org');
  return redirectSource(url.pathname, url.searchParams);
}

describe('acceptance 4: redirectSource', () => {
  test('4: /About-Us/ gives /about-us', () => {
    expect(sourceOf('/About-Us/')).toBe('/about-us');
    expect(redirectSource('/About-Us/', new URLSearchParams())).toBe('/about-us');
  });

  test('4: the root stays the root', () => {
    expect(sourceOf('/')).toBe('/');
  });

  test('4: an escaped Romanian slug gives its decoded NFC lower case', () => {
    const composed = 'Despre-Școală'.normalize('NFC');
    const decomposed = composed.normalize('NFD');
    expect(decomposed).not.toBe(composed);
    const wanted = 'despre-școală'.normalize('NFC');

    expect(sourceOf(`/${encodeURIComponent(composed)}/`)).toBe(`/${wanted}`);
    expect(sourceOf(`/${encodeURIComponent(decomposed)}/`)).toBe(`/${wanted}`);
    expect(sourceOf(`/Ro/${encodeURIComponent(decomposed)}`)).toBe(`/ro/${wanted}`);
  });

  test('4: the root with page_id=12 gives /?page_id=12, and p keeps its digits too', () => {
    expect(sourceOf('/?page_id=12')).toBe('/?page_id=12');
    expect(sourceOf('/?p=7')).toBe('/?p=7');
  });

  test('4: the root with page_id=x or utm_source=y gives the root', () => {
    expect(sourceOf('/?page_id=x')).toBe('/');
    expect(sourceOf('/?utm_source=y')).toBe('/');
  });

  test('4: a query on any path but the root is ignored', () => {
    expect(sourceOf('/Old-About-Us/?page_id=12&utm_source=y')).toBe('/old-about-us');
  });

  test('4: a path of 501 code points gives null, and one of 500 is kept', () => {
    const kept = `/${'a'.repeat(499)}`;
    expect(Array.from(kept)).toHaveLength(500);
    expect(redirectSource(kept, new URLSearchParams())).toBe(kept);

    const long = `/${'a'.repeat(500)}`;
    expect(Array.from(long)).toHaveLength(501);
    expect(redirectSource(long, new URLSearchParams())).toBeNull();
  });

  // Ruling 13 of "After the review: part 1": each form the contract names as giving `null` or as read as
  // the root.
  test('13: a malformed escape gives null', () => {
    expect(redirectSource('/%ZZ', new URLSearchParams())).toBeNull();
    expect(redirectSource('/a%E0%A4b', new URLSearchParams())).toBeNull();
  });

  test('13: an escaped control character gives null', () => {
    expect(redirectSource('/a%00b', new URLSearchParams())).toBeNull();
    expect(redirectSource('/a%7Fb', new URLSearchParams())).toBeNull();
  });

  test('13: an escaped ? gives null', () => {
    expect(redirectSource('/a%3Fb', new URLSearchParams())).toBeNull();
    expect(redirectSource('/a%3fb', new URLSearchParams())).toBeNull();
  });

  test('13: two short link parameters on the root name two pages, and the address is read as the root', () => {
    expect(redirectSource('/', new URLSearchParams('page_id=12&p=3'))).toBe('/');
    expect(redirectSource('/', new URLSearchParams('page_id=12&page_id=13'))).toBe('/');
  });

  test('13: a short link number is written without its leading zeros', () => {
    expect(redirectSource('/', new URLSearchParams('page_id=012'))).toBe('/?page_id=12');
    expect(redirectSource('/', new URLSearchParams('p=0007'))).toBe('/?p=7');
  });

  test('13: a short link number of zeros names no page, as the table holds none', () => {
    expect(redirectSource('/', new URLSearchParams('page_id=0'))).toBe('/');
    expect(redirectSource('/', new URLSearchParams('p=000'))).toBe('/');
    expect(redirectSource('/', new URLSearchParams('page_id=0&p=5'))).toBe('/?p=5');
  });

  test('4: the length is counted in code points of the decoded path, not in bytes', () => {
    // Each ă is one code point, two bytes of UTF-8 and six characters escaped.
    const kept = `/${'ă'.repeat(499)}`;
    expect(sourceOf(`/${encodeURIComponent('ă'.repeat(499))}`)).toBe(kept);
    expect(sourceOf(`/${encodeURIComponent('ă'.repeat(500))}`)).toBeNull();
  });

  test('4: a character outside the basic plane counts as one code point, as the table counts it', () => {
    // Each 😀 is one code point and two UTF-16 units.
    const face = '\u{1F600}';
    const kept = `/${face.repeat(499)}`;
    expect(redirectSource(`/${encodeURIComponent(face.repeat(499))}`, new URLSearchParams())).toBe(
      kept,
    );
    expect(
      redirectSource(`/${encodeURIComponent(face.repeat(500))}`, new URLSearchParams()),
    ).toBeNull();
  });

  test('4: a path that does not begin with / gives null', () => {
    expect(redirectSource('about', new URLSearchParams())).toBeNull();
    expect(redirectSource('', new URLSearchParams())).toBeNull();
  });

  test('13: a short link number of more than twelve digits names no page, as the table holds none', () => {
    expect(redirectSource('/', new URLSearchParams('page_id=123456789012'))).toBe(
      '/?page_id=123456789012',
    );
    expect(redirectSource('/', new URLSearchParams('page_id=1234567890123'))).toBe('/');
  });
});

describe('acceptance 4: isRedirectTarget', () => {
  test.each(['/about', '/about?lang=ro', '/resources?season=mission-2024&kind=lesson', '/'])(
    '4: takes %s',
    (target) => {
      expect(isRedirectTarget(target)).toBe(true);
    },
  );

  test.each([
    '//host',
    'https://host/',
    '/\\host',
    '/about?next=/x',
    '/A',
    '/a b',
    '/about?lang=ro#top',
    '/about?Lang=ro',
    '/about?lang=ro&next=x',
    '/about?lang=',
    '/about?lang=ro&season=',
    'about',
    '',
  ])('4: refuses %s', (target) => {
    expect(isRedirectTarget(target)).toBe(false);
  });

  test.each([null, undefined, 42, ['/about'], { path: '/about' }])(
    '4: refuses a value that is no text (%s)',
    (value) => {
      expect(isRedirectTarget(value)).toBe(false);
    },
  );
});
