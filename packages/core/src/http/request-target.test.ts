import { describe, expect, test } from 'vitest';

import { isNormalTarget } from './request-target.ts';

describe('isNormalTarget accepts', () => {
  test.each([
    '/',
    '/about',
    '/about/',
    '/ro/despre',
    '/ro/despre/',
    '/%C8%99',
    '/%c8%99',
    '/ro/%C8%99coala',
    '/%E2%82%AC',
    '/%F0%9F%99%82',
    '/a.b',
    '/.hidden',
    '/..a',
    '/a..',
    '/...',
    '/a/.well-known/x',
    '/a-b_c~d',
  ])('the path %s', (target) => {
    expect(isNormalTarget(target)).toBe(true);
  });

  test.each([
    '/?a=1',
    '/about?x=1&y=2',
    '/about/?x=1',
    '/?',
    '/about?next=//evil',
    '/about?x=%2e%2e%2f',
    '/about?x=%zz',
    '/about?x=\\',
    '/about?x=a/../b',
  ])('any query string, as in %s', (target) => {
    expect(isNormalTarget(target)).toBe(true);
  });
});

describe('isNormalTarget refuses a target that does not begin with exactly one slash', () => {
  test.each([
    '',
    '//',
    '//example.org',
    '//example.org/about',
    '///about',
    '//?x=1',
    '*',
    'about',
    '?x=1',
    'http://example.org/',
    'http://example.org/about',
    'https://example.org',
    'HTTP://example.org/',
    ' /about',
  ])('the target %j', (target) => {
    expect(isNormalTarget(target)).toBe(false);
  });
});

describe('isNormalTarget refuses a path with a backslash', () => {
  test.each(['/\\', '/a\\b', '/a\\..\\b', '/\\evil.example.org', '/a/\\', '/about\\?x=1'])(
    'the target %j',
    (target) => {
      expect(isNormalTarget(target)).toBe(false);
    },
  );
});

describe('isNormalTarget refuses an empty segment but one trailing slash', () => {
  test.each(['/a//b', '/a//', '/about//', '/a///b', '/a//?x=1', '/a/b//c/'])(
    'the target %j',
    (target) => {
      expect(isNormalTarget(target)).toBe(false);
    },
  );

  test('and allows exactly one trailing slash beside it', () => {
    expect(isNormalTarget('/a/b/')).toBe(true);
    expect(isNormalTarget('/a/b//')).toBe(false);
  });
});

describe('isNormalTarget refuses a dot segment', () => {
  test.each([
    '/.',
    '/..',
    '/./',
    '/../',
    '/a/.',
    '/a/..',
    '/a/./b',
    '/a/../b',
    '/./a',
    '/../a',
    '/a/b/../../c',
    '/a/./',
    '/a/../?x=1',
  ])('the target %j', (target) => {
    expect(isNormalTarget(target)).toBe(false);
  });

  test('and not a segment that only begins or ends with dots', () => {
    expect(isNormalTarget('/a/..b')).toBe(true);
    expect(isNormalTarget('/a/b..')).toBe(true);
    expect(isNormalTarget('/a/...')).toBe(true);
  });
});

describe('isNormalTarget refuses an escaped ASCII character', () => {
  test.each([
    '/%2e',
    '/%2E',
    '/%2e%2e',
    '/%2E%2E',
    '/%2e%2E/x',
    '/a/%2e%2e/b',
    '/%2f',
    '/%2F',
    '/a%2fb',
    '/a%2Fb',
    '/%5c',
    '/%5C',
    '/a%5cb',
    '/%61',
    '/%41',
    '/a%61',
    '/%20',
    '/%00',
    '/%0a',
    '/%25',
    '/%3f',
    '/%7f',
    '/%7F',
    '/%7e',
  ])('the target %s', (target) => {
    expect(isNormalTarget(target)).toBe(false);
  });
});

describe('isNormalTarget refuses a percent sign without two hex digits', () => {
  test.each([
    '/%',
    '/a%',
    '/%4',
    '/%C',
    '/%zz',
    '/%g1',
    '/%1g',
    '/a%2',
    '/%%C8%99',
    '/%C8%9',
    '/%C8%',
  ])('the target %s', (target) => {
    expect(isNormalTarget(target)).toBe(false);
  });
});

describe('isNormalTarget refuses escapes that do not decode to UTF-8', () => {
  test.each([
    '/%C8',
    '/%99',
    '/%80',
    '/%BF',
    '/%FF',
    '/%FE',
    '/%C0%80',
    '/%C1%BF',
    '/%C8%C8',
    '/%E2%82',
    '/%E2%28%A1',
    '/%ED%A0%80',
    '/%F8%88%80%80%80',
    '/%F4%90%80%80',
    '/%C8%99%C8',
  ])('the target %s', (target) => {
    expect(isNormalTarget(target)).toBe(false);
  });

  test('and accepts the sequences next to them that are valid', () => {
    // The lowest sequence of two bytes that is no control character: U+00A0.
    expect(isNormalTarget('/%C2%A0')).toBe(true);
    expect(isNormalTarget('/%DF%BF')).toBe(true);
    expect(isNormalTarget('/%EF%BF%BF')).toBe(true);
    expect(isNormalTarget('/%F4%8F%BF%BF')).toBe(true);
  });
});

describe('isNormalTarget refuses a letter outside ASCII that is written as itself', () => {
  // On the wire such a letter is bytes that readers decode in different ways; it arrives escaped instead.
  test.each(['/despre-noi-\u0219', '/caf\u00e9', '/\u00a0', '/a/\u4e2d'])(
    'the target %j',
    (target) => {
      expect(isNormalTarget(target)).toBe(false);
    },
  );

  test('and accepts the same letters escaped', () => {
    expect(isNormalTarget('/despre-noi-%C8%99')).toBe(true);
    expect(isNormalTarget('/caf%C3%A9')).toBe(true);
    expect(isNormalTarget('/a/%E4%B8%AD')).toBe(true);
  });
});

describe('isNormalTarget refuses a control character that arrives escaped', () => {
  // U+0080 to U+009F are control characters too, and their escapes are valid UTF-8.
  test.each(['/%C2%80', '/%C2%85', '/%C2%9F', '/a/%C2%80/b', '/%C8%99%C2%9F'])(
    'the target %s',
    (target) => {
      expect(isNormalTarget(target)).toBe(false);
    },
  );
});

describe('isNormalTarget refuses a control character', () => {
  test.each([
    '/a\u0000b',
    '/a\u0001b',
    '/a\tb',
    '/a\nb',
    '/a\rb',
    '/a\u001bb',
    '/a\u001fb',
    '/a\u007fb',
    '/\u0000',
    '/about\n',
  ])('the target %j', (target) => {
    expect(isNormalTarget(target)).toBe(false);
  });
});

describe('isNormalTarget refuses a control character in the query', () => {
  // The query is otherwise the route's to read; a control character has no place in an address at all.
  test.each(['/about?x=\u0001', '/about?x=a\u007fb', '/about?\u0000', '/?q=\u0085'])(
    'the target %j',
    (target) => {
      expect(isNormalTarget(target)).toBe(false);
    },
  );

  test('and accepts one that is escaped there, which the route decodes or not as it chooses', () => {
    expect(isNormalTarget('/about?x=%01')).toBe(true);
    expect(isNormalTarget('/about?x=%2e%2e%2f')).toBe(true);
  });
});

// Added after the review of the slice: a request target has no fragment.
describe('isNormalTarget and a fragment', () => {
  test.each(['/a#b', '/a#/b', '/#', '/robots.txt#/zz', '/about?x=1#y', '/about?#'])(
    'refuses %j',
    (target) => {
      expect(isNormalTarget(target)).toBe(false);
    },
  );

  test('still accepts an escaped number sign in a query, which the route that reads it parses', () => {
    expect(isNormalTarget('/about?x=%23y')).toBe(true);
  });
});
