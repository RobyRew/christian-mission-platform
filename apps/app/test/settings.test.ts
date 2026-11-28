import { SettingsError } from '@platform/core/settings';
import { describe, expect, test } from 'vitest';

import { loadSettings } from '../src/settings.ts';

// docs/slices/P0-10.md, part A: the settings of `app`. A missing or malformed one is named, never shown.

function faults(env: Record<string, string>): readonly string[] {
  try {
    loadSettings(env);
  } catch (error) {
    if (error instanceof SettingsError) return error.settings;
    throw error;
  }
  return [];
}

describe('the settings of app', () => {
  test('are the origin alone, when the deployment has neither an identity provider nor a chat', () => {
    expect(loadSettings({ APP_ORIGIN: 'https://app.example.org' })).toEqual({
      origin: 'https://app.example.org',
      secure: true,
      identityOrigin: undefined,
      chatOrigin: undefined,
    });
  });

  test('take an origin written with the slash that ends it, and keep it without', () => {
    const settings = loadSettings({
      APP_ORIGIN: 'https://app.example.org/',
      IDP_ENDPOINT: 'https://id.example.org/',
      CHAT_ORIGIN: 'https://chat.example.org/',
    });
    expect(settings.origin).toBe('https://app.example.org');
    expect(settings.identityOrigin).toBe('https://id.example.org');
    expect(settings.chatOrigin).toBe('https://chat.example.org');
  });

  test('know a local origin over http as not secure', () => {
    expect(loadSettings({ APP_ORIGIN: 'http://127.0.0.1:4402' })).toMatchObject({
      origin: 'http://127.0.0.1:4402',
      secure: false,
    });
  });

  test('name the origin when it is missing, empty or out of form', () => {
    expect(faults({})).toEqual(['APP_ORIGIN']);
    expect(faults({ APP_ORIGIN: '' })).toEqual(['APP_ORIGIN']);
    for (const value of [
      'app.example.org',
      'http://app.example.org',
      'https://app.example.org/x',
    ]) {
      expect(faults({ APP_ORIGIN: value }), value).toEqual(['APP_ORIGIN']);
    }
  });

  test('name each optional origin that is out of form, and never a value', () => {
    const env = {
      APP_ORIGIN: 'https://app.example.org',
      IDP_ENDPOINT: 'https://id.example.org/secret-path',
      CHAT_ORIGIN: 'chat.example.org',
    };
    expect(faults(env)).toEqual(['CHAT_ORIGIN', 'IDP_ENDPOINT']);
    try {
      loadSettings(env);
    } catch (error) {
      expect((error as Error).message).not.toContain('secret-path');
    }
  });
});
