import { SettingsError } from '@platform/core/settings';
import { describe, expect, test } from 'vitest';

import { loadConfig } from './config.ts';

describe('loadConfig', () => {
  test('uses the info level when LOG_LEVEL is not set', () => {
    expect(loadConfig({})).toEqual({ logLevel: 'info' });
  });

  test('reads LOG_LEVEL', () => {
    expect(loadConfig({ LOG_LEVEL: 'debug' })).toEqual({ logLevel: 'debug' });
  });

  test('ignores settings it does not know', () => {
    expect(loadConfig({ LOG_LEVEL: 'warn', UNRELATED: 'x' })).toEqual({ logLevel: 'warn' });
  });

  test('names an invalid setting without repeating its value', () => {
    const attempt = () => loadConfig({ LOG_LEVEL: 'secret-looking-value' });

    expect(attempt).toThrow(SettingsError);
    expect(attempt).toThrow('Invalid settings: LOG_LEVEL');
    expect(attempt).not.toThrow(/secret-looking-value/);
  });
});
