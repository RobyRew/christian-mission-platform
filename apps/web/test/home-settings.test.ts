/**
 * The setting the home page adds to the public site (docs/slices/P1-06.md, decision 6, acceptance test 20):
 * `APP_ORIGIN`, required and read as `isOrigin` reads it, the same value `app` reads. A missing or malformed
 * one is refused by its name and never by its value.
 */
import { SettingsError } from '@platform/core/settings';
import { describe, expect, test } from 'vitest';

import { loadSettings } from '../src/settings.ts';

const NEEDED = {
  WEB_ORIGIN: 'https://example.org',
  ORG_NAME: 'Harvest Road Mission',
  APP_ORIGIN: 'https://apply.example.org',
};

/** The names of the settings `env` is refused for; empty when it is taken. */
function invalid(env: Record<string, string | undefined>): readonly string[] {
  try {
    loadSettings(env);
  } catch (error) {
    if (error instanceof SettingsError) return error.settings;
    throw error;
  }
  return [];
}

/** The text of the error `env` is refused with; the test fails when it is taken. */
function refusal(env: Record<string, string | undefined>): string {
  try {
    loadSettings(env);
  } catch (error) {
    expect(error).toBeInstanceOf(SettingsError);
    return String(error);
  }
  throw new Error('The settings were taken');
}

describe('test 20: APP_ORIGIN, the origin of app', () => {
  test('is taken as an origin without the slash it may end with', () => {
    expect(loadSettings(NEEDED).appOrigin).toBe('https://apply.example.org');
    expect(loadSettings({ ...NEEDED, APP_ORIGIN: 'https://apply.example.org/' }).appOrigin).toBe(
      'https://apply.example.org',
    );
    expect(
      loadSettings({ ...NEEDED, APP_ORIGIN: 'https://apply.example.org:8443' }).appOrigin,
    ).toBe('https://apply.example.org:8443');
  });

  test('is taken over plain HTTP on the machine itself, where a local test server is reached', () => {
    expect(loadSettings({ ...NEEDED, APP_ORIGIN: 'http://127.0.0.1:4402' }).appOrigin).toBe(
      'http://127.0.0.1:4402',
    );
  });

  test('is required: a missing or empty one is refused by its name', () => {
    const without = { WEB_ORIGIN: NEEDED.WEB_ORIGIN, ORG_NAME: NEEDED.ORG_NAME };
    expect(invalid(without)).toEqual(['APP_ORIGIN']);
    expect(invalid({ ...NEEDED, APP_ORIGIN: '' })).toEqual(['APP_ORIGIN']);
    expect(invalid({ ...NEEDED, APP_ORIGIN: undefined })).toEqual(['APP_ORIGIN']);
    expect(refusal(without)).toBe('SettingsError: Invalid settings: APP_ORIGIN');
  });

  test('is refused with the others that are at fault, each by its name', () => {
    expect(invalid({ ORG_NAME: 'Harvest Road Mission' })).toEqual(['APP_ORIGIN', 'WEB_ORIGIN']);
  });

  // Each value carries a part no refusal may repeat: the host or the path it names.
  const MALFORMED = [
    ['plain HTTP to another machine', 'http://secret-host-one.example', 'secret-host-one'],
    ['a path after the host', 'https://secret-host-two.example/apply', 'secret-host-two'],
    ['a query', 'https://secret-host-three.example/?next=1', 'secret-host-three'],
    ['a fragment', 'https://secret-host-four.example/#top', 'secret-host-four'],
    ['a user name and a password', 'https://user:hunter2@secret-host-five.example', 'hunter2'],
    ['no scheme', 'secret-host-six.example', 'secret-host-six'],
    ['another scheme', 'ftp://secret-host-seven.example', 'secret-host-seven'],
    ['not an address', 'not an origin at all', 'not an origin'],
  ] as const;

  test.each(MALFORMED)('refuses %s by its name and never its value', (_what, value, secret) => {
    const text = refusal({ ...NEEDED, APP_ORIGIN: value });
    expect(text).toBe('SettingsError: Invalid settings: APP_ORIGIN');
    expect(text).not.toContain(secret);
    expect(invalid({ ...NEEDED, APP_ORIGIN: value })).toEqual(['APP_ORIGIN']);
  });
});
