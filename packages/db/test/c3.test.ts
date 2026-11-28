import { randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import { describe, expect, test } from 'vitest';

import { loadMasterKey } from '../src/c3/core.ts';

// Test 18 needs a key ring, and a ring is loaded from the rows of c3_key: it lives in c3.integration.test.ts.

function envWith(key: Uint8Array, id = 'test-1'): Record<string, string | undefined> {
  return { C3_MASTER_KEY: Buffer.from(key).toString('base64'), C3_MASTER_KEY_ID: id };
}

// What a refusal names: the message, and the list of settings when the error carries one.
function namedBy(error: unknown): string {
  const settings = (error as { settings?: unknown }).settings;
  const listed = Array.isArray(settings) ? settings.join(' ') : '';
  return `${error instanceof Error ? error.message : String(error)} ${listed}`;
}

function refusalOf(env: Record<string, string | undefined>): unknown {
  try {
    loadMasterKey(env);
  } catch (error) {
    return error;
  }
  throw new Error('the master key was not refused');
}

describe('loadMasterKey', () => {
  test('reads a key of 32 bytes of base64 and an id in form', () => {
    expect(() => loadMasterKey(envWith(randomBytes(32)))).not.toThrow();
    expect(() => loadMasterKey(envWith(randomBytes(32), 'a-1-b2'))).not.toThrow();
    expect(() => loadMasterKey(envWith(randomBytes(32), 'x'.repeat(32)))).not.toThrow();
  });

  test.each([1, 16, 31, 33, 64])(
    'refuses a key of %i bytes, naming the setting and not the value',
    (size) => {
      const key = randomBytes(size);
      const error = refusalOf(envWith(key));
      expect(namedBy(error)).toContain('C3_MASTER_KEY');
      expect(namedBy(error)).not.toContain(key.toString('base64'));
      expect(namedBy(error)).not.toContain(key.toString('hex'));
    },
  );

  test('refuses a key that is not base64 and a key that is not set, naming the setting', () => {
    expect(
      namedBy(refusalOf({ C3_MASTER_KEY: '%%% not base64 %%%', C3_MASTER_KEY_ID: 'test-1' })),
    ).toContain('C3_MASTER_KEY');
    expect(namedBy(refusalOf({ C3_MASTER_KEY_ID: 'test-1' }))).toContain('C3_MASTER_KEY');
  });

  test.each(['Test-1', 'test_1', 'te st', 'x'.repeat(33), '', 'tést'])(
    'refuses the id %j, naming the setting and not the value',
    (id) => {
      const error = refusalOf(envWith(randomBytes(32), id));
      expect(namedBy(error)).toContain('C3_MASTER_KEY_ID');
      if (id !== '') expect(namedBy(error)).not.toContain(id);
    },
  );

  test('refuses an id that is not set', () => {
    const key = randomBytes(32);
    const error = refusalOf({ C3_MASTER_KEY: key.toString('base64') });
    expect(namedBy(error)).toContain('C3_MASTER_KEY_ID');
  });

  test('gives an object that shows no key byte when printed or written as JSON', () => {
    const key = randomBytes(32);
    const master = loadMasterKey(envWith(key));
    const shown = [JSON.stringify(master), inspect(master, { depth: 6, showHidden: true })];
    for (const text of shown) {
      expect(text).not.toContain(key.toString('base64'));
      expect(text).not.toContain(key.toString('hex'));
      expect(text).not.toContain(JSON.stringify([...key]));
    }
  });
});
