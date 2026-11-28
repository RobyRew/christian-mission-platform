import { SettingsError } from '@platform/core/settings';
import { describe, expect, test } from 'vitest';

import { readPrivateDir, readPublicDir } from '../src/settings.ts';

const readers = [
  ['readPrivateDir', 'FILES_PRIVATE_DIR', readPrivateDir],
  ['readPublicDir', 'FILES_PUBLIC_DIR', readPublicDir],
] as const;

describe.each(readers)('%s', (_name, setting, read) => {
  test.each(['/srv/files/private', '/data', '/var/lib/platform_files/a-b.c', '/a'])(
    'gives the directory %s',
    (directory) => {
      expect(read({ [setting]: directory })).toBe(directory);
    },
  );

  test('ignores the other setting', () => {
    expect(read({ [setting]: '/srv/files', FILES_OTHER_DIR: 'relative' })).toBe('/srv/files');
  });

  test.each([
    ['an absent value', {}],
    ['an empty value', { v: '' }],
    ['a relative path', { v: 'files/private' }],
    ['a dot-relative path', { v: './files' }],
    ['a .. segment', { v: '/srv/../etc' }],
    ['a .. segment at the end', { v: '/srv/files/..' }],
    ['a space', { v: '/srv/my files' }],
    ['a quote', { v: '/srv/"files"' }],
    ['a single quote', { v: "/srv/'files'" }],
    ['a semicolon', { v: '/srv/files;rm' }],
    ['a backslash', { v: '/srv\\files' }],
    ['a line feed', { v: '/srv/files\n' }],
    ['a dollar sign', { v: '/srv/$HOME' }],
    ['a letter outside ASCII', { v: '/srv/ficheros-é' }],
  ])('refuses %s with an error that names the setting', (_case, entry) => {
    const env = 'v' in entry ? { [setting]: entry.v } : {};
    let caught: unknown;
    try {
      read(env);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(SettingsError);
    expect((caught as SettingsError).settings).toEqual([setting]);
    expect((caught as SettingsError).message).toContain(setting);
  });

  test('does not hold the value in the error', () => {
    const value = '/secret-looking/../value with space';
    let caught: unknown;
    try {
      read({ [setting]: value });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(SettingsError);
    const text = JSON.stringify(caught, Object.getOwnPropertyNames(caught));
    expect(text).not.toContain('secret-looking');
    expect(text).not.toContain('value with space');
  });
});
