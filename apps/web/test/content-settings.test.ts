import { SettingsError } from '@platform/core/settings';
import { describe, expect, test } from 'vitest';

import { loadSettings } from '../src/settings.ts';

const NEEDED = {
  WEB_ORIGIN: 'https://example.org',
  APP_ORIGIN: 'https://app.example.org',
  ORG_NAME: 'Harvest Road Mission',
};

function invalid(env: Record<string, string | undefined>): readonly string[] {
  try {
    loadSettings(env);
  } catch (error) {
    if (error instanceof SettingsError) return error.settings;
    throw error;
  }
  return [];
}

describe('the content settings of the public site', () => {
  test('start the site without a database address or a public directory', () => {
    const settings = loadSettings(NEEDED);
    expect(settings.database).toBeUndefined();
    expect(settings.publicDir).toBeUndefined();
  });

  test('read an empty database address and an empty public directory as absent', () => {
    const settings = loadSettings({ ...NEEDED, DATABASE_WEB_URL: '', FILES_PUBLIC_DIR: '' });
    expect(settings.database).toBeUndefined();
    expect(settings.publicDir).toBeUndefined();
  });

  test('take a postgresql: address', () => {
    const address = 'postgresql://web_ro:secret@db.example.org:5432/platform';
    expect(loadSettings({ ...NEEDED, DATABASE_WEB_URL: address }).database).toBe(address);
  });

  test('take a postgres: address', () => {
    const address = 'postgres://web_ro:secret@db.example.org/platform';
    expect(loadSettings({ ...NEEDED, DATABASE_WEB_URL: address }).database).toBe(address);
  });

  test('refuse a database address that is not a PostgreSQL address, naming the setting', () => {
    for (const value of [
      'mysql://u:p@db.example.org/x',
      'https://db.example.org/x',
      'not an address',
    ]) {
      expect(invalid({ ...NEEDED, DATABASE_WEB_URL: value }), value).toEqual(['DATABASE_WEB_URL']);
    }
  });

  test('never name the value of a refused database address', () => {
    try {
      loadSettings({ ...NEEDED, DATABASE_WEB_URL: 'mysql://user:hunter2@db.example.org/x' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(SettingsError);
      expect(String(error)).toContain('DATABASE_WEB_URL');
      expect(String(error)).not.toContain('hunter2');
      expect(String(error)).not.toContain('db.example.org');
    }
  });

  test('take an absolute public directory', () => {
    expect(loadSettings({ ...NEEDED, FILES_PUBLIC_DIR: '/srv/files/public' }).publicDir).toBe(
      '/srv/files/public',
    );
  });

  test('refuse a public directory that readPublicDir refuses, naming the setting', () => {
    for (const value of ['relative/dir', '/srv/../etc', '/srv/with space', '/srv/$HOME']) {
      expect(invalid({ ...NEEDED, FILES_PUBLIC_DIR: value }), value).toEqual(['FILES_PUBLIC_DIR']);
    }
  });

  test('never name the value of a refused public directory', () => {
    try {
      loadSettings({ ...NEEDED, FILES_PUBLIC_DIR: '/srv/../private-place' });
      expect.unreachable();
    } catch (error) {
      expect(String(error)).toContain('FILES_PUBLIC_DIR');
      expect(String(error)).not.toContain('private-place');
    }
  });

  test('name both settings when both are refused', () => {
    expect(
      invalid({ ...NEEDED, DATABASE_WEB_URL: 'ftp://x.example.org', FILES_PUBLIC_DIR: 'x' }),
    ).toEqual(['DATABASE_WEB_URL', 'FILES_PUBLIC_DIR']);
  });
});
