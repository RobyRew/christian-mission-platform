import { SettingsError } from '@platform/core/settings';
import { describe, expect, test } from 'vitest';

import { loadSettings } from '../src/settings.ts';

const NEEDED = { WEB_ORIGIN: 'https://example.org', ORG_NAME: 'Harvest Road Mission' };
const WEBSITE = '0b5b4d0e-6a56-4d1c-9a55-2f7f3a2f9d10';

function invalid(env: Record<string, string | undefined>): readonly string[] {
  try {
    loadSettings(env);
  } catch (error) {
    if (error instanceof SettingsError) return error.settings;
    throw error;
  }
  return [];
}

describe('the settings of the public site', () => {
  test('need an origin and a name, and default to a site that is hidden and counts nothing', () => {
    expect(loadSettings(NEEDED)).toEqual({
      origin: 'https://example.org',
      secure: true,
      organisation: 'Harvest Road Mission',
      indexed: false,
      analytics: undefined,
      preview: false,
    });
  });

  test('take the origin without a trailing slash, and know a local one is not secure', () => {
    const local = loadSettings({ ...NEEDED, WEB_ORIGIN: 'http://127.0.0.1:4401/' });
    expect(local.origin).toBe('http://127.0.0.1:4401');
    expect(local.secure).toBe(false);
  });

  test('refuse a missing or empty origin or name', () => {
    expect(invalid({})).toEqual(['ORG_NAME', 'WEB_ORIGIN']);
    expect(invalid({ WEB_ORIGIN: '', ORG_NAME: '   ' })).toEqual(['ORG_NAME', 'WEB_ORIGIN']);
  });

  test('refuse an origin that is not HTTPS, or that carries a path', () => {
    expect(invalid({ ...NEEDED, WEB_ORIGIN: 'http://example.org' })).toEqual(['WEB_ORIGIN']);
    expect(invalid({ ...NEEDED, WEB_ORIGIN: 'https://example.org/site' })).toEqual(['WEB_ORIGIN']);
  });

  test('refuse a name over 80 characters or with a line break in it', () => {
    expect(invalid({ ...NEEDED, ORG_NAME: 'x'.repeat(81) })).toEqual(['ORG_NAME']);
    expect(invalid({ ...NEEDED, ORG_NAME: 'Harvest\nRoad' })).toEqual(['ORG_NAME']);
    expect(loadSettings({ ...NEEDED, ORG_NAME: '  Școala de Vară  ' }).organisation).toBe(
      'Școala de Vară',
    );
  });

  test('index the site only when told to', () => {
    expect(loadSettings({ ...NEEDED, WEB_ROBOTS: 'index' }).indexed).toBe(true);
    expect(loadSettings({ ...NEEDED, WEB_ROBOTS: 'noindex' }).indexed).toBe(false);
    expect(invalid({ ...NEEDED, WEB_ROBOTS: 'yes' })).toEqual(['WEB_ROBOTS']);
  });

  test('take the statistics script and the identifier together', () => {
    const settings = loadSettings({
      ...NEEDED,
      ANALYTICS_SCRIPT_URL: 'https://stats.example.org/script.js',
      ANALYTICS_WEBSITE_ID: WEBSITE,
    });
    expect(settings.analytics).toEqual({
      script: 'https://stats.example.org/script.js',
      websiteId: WEBSITE,
    });
  });

  test('refuse one statistics setting without the other, naming the one that is missing', () => {
    expect(
      invalid({ ...NEEDED, ANALYTICS_SCRIPT_URL: 'https://stats.example.org/script.js' }),
    ).toEqual(['ANALYTICS_WEBSITE_ID']);
    expect(invalid({ ...NEEDED, ANALYTICS_WEBSITE_ID: WEBSITE })).toEqual(['ANALYTICS_SCRIPT_URL']);
  });

  test('refuse a script that is not served over HTTPS and an identifier that is not one', () => {
    const both = {
      ...NEEDED,
      ANALYTICS_SCRIPT_URL: 'https://stats.example.org/s.js',
      ANALYTICS_WEBSITE_ID: WEBSITE,
    };
    expect(invalid({ ...both, ANALYTICS_SCRIPT_URL: 'http://stats.example.org/s.js' })).toEqual([
      'ANALYTICS_SCRIPT_URL',
    ]);
    expect(invalid({ ...both, ANALYTICS_WEBSITE_ID: '"><script>' })).toEqual([
      'ANALYTICS_WEBSITE_ID',
    ]);
  });

  test('answer the preview pages only for the value on', () => {
    expect(loadSettings({ ...NEEDED, WEB_PREVIEW: 'on' }).preview).toBe(true);
    expect(loadSettings({ ...NEEDED, WEB_PREVIEW: 'true' }).preview).toBe(false);
    expect(loadSettings({ ...NEEDED, WEB_PREVIEW: '' }).preview).toBe(false);
  });

  test('name settings in the error and never a value', () => {
    try {
      loadSettings({ WEB_ORIGIN: 'http://secret-host.example', ORG_NAME: 'x'.repeat(90) });
      expect.unreachable();
    } catch (error) {
      expect(String(error)).toBe('SettingsError: Invalid settings: ORG_NAME, WEB_ORIGIN');
    }
  });
});
