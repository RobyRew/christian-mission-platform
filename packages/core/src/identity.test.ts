import { describe, expect, test } from 'vitest';

import { IDENTITY_PATHS, LEGAL_PATHS, urlAt } from './identity.ts';

describe('urlAt', () => {
  test('joins an origin and a path', () => {
    expect(urlAt('https://app.example.org', IDENTITY_PATHS.callback)).toBe(
      'https://app.example.org/auth/callback',
    );
    expect(urlAt('https://app.example.org', IDENTITY_PATHS.afterSignOut)).toBe(
      'https://app.example.org/',
    );
    expect(urlAt('http://127.0.0.1:4402', IDENTITY_PATHS.webhook)).toBe(
      'http://127.0.0.1:4402/hooks/idp',
    );
  });

  test('ignores a trailing slash on the origin', () => {
    expect(urlAt('https://example.org/', LEGAL_PATHS.terms)).toBe('https://example.org/terms');
  });
});

describe('the paths', () => {
  test('start at the root of their service, so that they resolve against an origin alone', () => {
    for (const path of [...Object.values(IDENTITY_PATHS), ...Object.values(LEGAL_PATHS)]) {
      expect(path.startsWith('/')).toBe(true);
    }
  });
});
