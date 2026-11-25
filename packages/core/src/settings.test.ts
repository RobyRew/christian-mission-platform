import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import { readSettings, SettingsError } from './settings.ts';

const schema = z.object({
  PORT: z.coerce.number().int().min(1),
  TOKEN: z.string().min(8),
  MODE: z.enum(['a', 'b']).default('a'),
});

describe('readSettings', () => {
  test('returns the parsed settings, with defaults and coercions applied', () => {
    expect(readSettings(schema, { PORT: '8080', TOKEN: 'long-enough', UNRELATED: 'x' })).toEqual({
      PORT: 8080,
      TOKEN: 'long-enough',
      MODE: 'a',
    });
  });

  test('treats a setting left empty as one that is not set', () => {
    expect(readSettings(schema, { PORT: '8080', TOKEN: 'long-enough', MODE: '' }).MODE).toBe('a');
    expect(() => readSettings(schema, { PORT: '8080', TOKEN: '' })).toThrow(
      'Invalid settings: TOKEN',
    );
  });

  test('names every setting at fault, sorted and once each', () => {
    const attempt = () => readSettings(schema, { PORT: '0', MODE: 'c' });

    expect(attempt).toThrow(SettingsError);
    expect(attempt).toThrow('Invalid settings: MODE, PORT, TOKEN');
  });

  test('never repeats a value in the error', () => {
    try {
      readSettings(schema, { PORT: '8080', TOKEN: 'short', MODE: 'secret-looking-value' });
      expect.unreachable('the settings are invalid');
    } catch (error) {
      expect(error).toBeInstanceOf(SettingsError);
      const text = `${String(error)} ${JSON.stringify(error)}`;
      expect(text).not.toContain('short');
      expect(text).not.toContain('secret-looking-value');
      expect((error as SettingsError).settings).toEqual(['MODE', 'TOKEN']);
    }
  });

  test('names a fault that belongs to no single setting', () => {
    const pair = z
      .object({ A: z.string().optional(), B: z.string().optional() })
      .refine((value) => value.A !== undefined || value.B !== undefined);

    expect(() => readSettings(pair, {})).toThrow('Invalid settings: (settings)');
  });
});
