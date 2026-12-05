import { SettingsError } from '@platform/core/settings';
import { describe, expect, test } from 'vitest';

import { loadSettings } from '../src/settings.ts';

const NEEDED = {
  WEB_ORIGIN: 'https://example.org',
  APP_ORIGIN: 'https://app.example.org',
  ORG_NAME: 'Harvest Road Mission',
};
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
  test('need the two origins and a name, and default to a site that is hidden and counts nothing', () => {
    expect(loadSettings(NEEDED)).toEqual({
      origin: 'https://example.org',
      appOrigin: 'https://app.example.org',
      secure: true,
      organisation: 'Harvest Road Mission',
      indexed: false,
      analytics: undefined,
      preview: false,
      donate: undefined,
    });
  });

  test('take the origin without a trailing slash, and know a local one is not secure', () => {
    const local = loadSettings({ ...NEEDED, WEB_ORIGIN: 'http://127.0.0.1:4401/' });
    expect(local.origin).toBe('http://127.0.0.1:4401');
    expect(local.secure).toBe(false);
  });

  test('refuse a missing or empty origin or name', () => {
    expect(invalid({})).toEqual(['APP_ORIGIN', 'ORG_NAME', 'WEB_ORIGIN']);
    expect(invalid({ WEB_ORIGIN: '', APP_ORIGIN: '', ORG_NAME: '   ' })).toEqual([
      'APP_ORIGIN',
      'ORG_NAME',
      'WEB_ORIGIN',
    ]);
  });

  // docs/slices/P1-06.md, decision 6 and acceptance test 20.
  test('take the origin of app without a trailing slash, a local one over HTTP included', () => {
    expect(loadSettings({ ...NEEDED, APP_ORIGIN: 'https://app.example.org/' }).appOrigin).toBe(
      'https://app.example.org',
    );
    expect(loadSettings({ ...NEEDED, APP_ORIGIN: 'http://127.0.0.1:4402' }).appOrigin).toBe(
      'http://127.0.0.1:4402',
    );
  });

  test('refuse a missing or malformed origin of app by its name and never its value', () => {
    expect(invalid({ WEB_ORIGIN: NEEDED.WEB_ORIGIN, ORG_NAME: NEEDED.ORG_NAME })).toEqual([
      'APP_ORIGIN',
    ]);
    for (const value of [
      'http://app.secret-host.example',
      'https://app.secret-host.example/apply',
      'https://user:pw@app.secret-host.example',
      'app.secret-host.example',
      'javascript:alert(1)',
    ]) {
      try {
        loadSettings({ ...NEEDED, APP_ORIGIN: value });
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(SettingsError);
        expect(String(error)).toBe('SettingsError: Invalid settings: APP_ORIGIN');
        expect(String(error)).not.toContain('secret-host');
      }
    }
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

  test('take a hosted donate button id of 8 to 20 capital letters and digits', () => {
    expect(loadSettings({ ...NEEDED, DONATE_PAYPAL_BUTTON_ID: 'TESTBUTTON0001' }).donate).toEqual({
      paypalButtonId: 'TESTBUTTON0001',
    });
    expect(loadSettings({ ...NEEDED, DONATE_PAYPAL_BUTTON_ID: 'AB12CD34' }).donate).toEqual({
      paypalButtonId: 'AB12CD34',
    });
    expect(loadSettings({ ...NEEDED, DONATE_PAYPAL_BUTTON_ID: 'A'.repeat(20) }).donate).toEqual({
      paypalButtonId: 'A'.repeat(20),
    });
  });

  test('have no donate action without a button id or with an empty one', () => {
    expect(loadSettings(NEEDED).donate).toBeUndefined();
    expect(loadSettings({ ...NEEDED, DONATE_PAYPAL_BUTTON_ID: '' }).donate).toBeUndefined();
  });

  test('refuse a malformed button id by its name and never its value', () => {
    for (const value of [
      'testbutton0001',
      'ABC1234',
      'A'.repeat(21),
      'TEST BUTTON1',
      ' TESTBUTTON1',
      'TESTBUTTON"1',
    ]) {
      try {
        loadSettings({ ...NEEDED, DONATE_PAYPAL_BUTTON_ID: value });
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(SettingsError);
        expect(String(error)).toBe('SettingsError: Invalid settings: DONATE_PAYPAL_BUTTON_ID');
        expect(String(error)).not.toContain(value.trim());
      }
    }
  });

  test('name settings in the error and never a value', () => {
    try {
      loadSettings({
        WEB_ORIGIN: 'http://secret-host.example',
        APP_ORIGIN: 'https://app.example.org',
        ORG_NAME: 'x'.repeat(90),
      });
      expect.unreachable();
    } catch (error) {
      expect(String(error)).toBe('SettingsError: Invalid settings: ORG_NAME, WEB_ORIGIN');
    }
  });
});
