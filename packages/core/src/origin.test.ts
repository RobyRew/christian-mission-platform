import { describe, expect, test } from 'vitest';

import { isOrigin, isSecureOrigin, isScriptAddress } from './origin.ts';

describe('isOrigin', () => {
  test.each([
    'https://example.org',
    'https://example.org/',
    'https://app.example.org:8443',
    'http://127.0.0.1:4401',
    'http://localhost:4321',
    'http://[::1]:4321',
  ])('accepts %s', (value) => {
    expect(isOrigin(value)).toBe(true);
  });

  test.each([
    'http://example.org',
    'https://example.org/path',
    'https://example.org/?a=1',
    'https://example.org/#top',
    'https://user:secret@example.org',
    'ftp://example.org',
    'example.org',
    '//example.org',
    '',
    'http://127.0.0.1.example.org',
  ])('refuses %s', (value) => {
    expect(isOrigin(value)).toBe(false);
  });
});

describe('isScriptAddress', () => {
  test.each([
    'https://stats.example.org/script.js',
    'https://example.org/stats/script.js?v=2',
    'http://127.0.0.1:4405/script.js',
  ])('accepts %s', (value) => {
    expect(isScriptAddress(value)).toBe(true);
  });

  test.each([
    'http://stats.example.org/script.js',
    'https://user:secret@stats.example.org/script.js',
    'javascript:alert(1)',
    'data:text/javascript,alert(1)',
    '/script.js',
    '',
  ])('refuses %s', (value) => {
    expect(isScriptAddress(value)).toBe(false);
  });
});

// Added after the review of the slice (docs/slices/P0-10.md): what decides `Strict-Transport-Security`.
describe('isSecureOrigin', () => {
  test.each([
    'https://example.org',
    'https://example.org/',
    'https://example.org:8443',
    'HTTPS://example.org',
    'Https://Example.org',
    ' https://example.org',
    'https://example.org ',
    '\thttps://example.org\n',
  ])('is true for %j, as isOrigin takes it', (value) => {
    expect(isOrigin(value)).toBe(true);
    expect(isSecureOrigin(value)).toBe(true);
  });

  test.each([
    'http://127.0.0.1:4321',
    'http://localhost',
    'HTTP://127.0.0.1',
    'http://example.org',
    'example.org',
    'https',
    '',
    'ftp://example.org',
    'httpsx://example.org',
  ])('is false for %j', (value) => {
    expect(isSecureOrigin(value)).toBe(false);
  });

  test('is false for a setting that is absent', () => {
    expect(isSecureOrigin(undefined)).toBe(false);
  });
});
