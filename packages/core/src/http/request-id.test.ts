import { describe, expect, test } from 'vitest';

import { requestId } from './request-id.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('requestId keeps an id in form', () => {
  test.each([
    'abcd1234',
    'ABCDEFGH',
    'abc-1234-DEF',
    '12345678',
    '--------',
    '3f2b8c1e-9d4a-4c7e-8b21-5a6d7e8f9a0b',
    'a'.repeat(64),
    `a-${'1'.repeat(62)}`,
  ])('the id %s', (value) => {
    expect(requestId(value)).toBe(value);
  });
});

describe('requestId replaces an id out of form with a new UUID', () => {
  test.each([
    ['null', null],
    ['an empty value', ''],
    ['one character short of 8', 'abcd123'],
    ['one character beyond 64', 'a'.repeat(65)],
    ['a long value', 'a'.repeat(500)],
    ['an underscore', 'abcd_1234'],
    ['a space', 'abcd 1234'],
    ['a dot', 'abcd.1234'],
    ['a slash', 'abcd/1234'],
    ['a colon', 'abcd:1234'],
    ['a new line', 'abcd1234\n'],
    ['a carriage return and a header', 'abcd1234\r\nSet-Cookie: a=b'],
    ['a null character', 'abcd\u00001234'],
    ['a letter beyond ASCII', 'abcdș123'],
    ['a leading space', ' abcd1234'],
    ['a trailing space', 'abcd1234 '],
    ['markup', '<script>alert(1)</script>'],
  ])('for %s', (_name, value) => {
    const id = requestId(value);
    expect(id).toMatch(UUID);
    expect(id).not.toBe(value);
  });

  test('a different one on each call', () => {
    expect(requestId(null)).not.toBe(requestId(null));
  });
});
