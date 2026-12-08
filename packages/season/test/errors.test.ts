import { describe, expect, test } from 'vitest';

import { SeasonError, type SeasonErrorCode } from '../src/errors.ts';

// docs/slices/P1-01.md, "packages/season": a refusal names its code and fields, never a value.

const CODES: readonly SeasonErrorCode[] = [
  'not_found',
  'invalid',
  'stale',
  'not_allowed',
  'not_ready',
  'in_transaction',
  'not_candidate',
  'taken',
];

describe('SeasonError', () => {
  test.each(CODES)('carries the code %s, a name and a message of its own', (code) => {
    const error = new SeasonError(code);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('SeasonError');
    expect(error.code).toBe(code);
    expect(error.message).not.toBe('');
    expect(error.fields).toBeUndefined();
    expect(error.items).toBeUndefined();
  });

  test('gives each code a message of its own', () => {
    const messages = CODES.map((code) => new SeasonError(code).message);
    expect(new Set(messages).size).toBe(CODES.length);
  });

  test('carries the fields and the items it is given, and no value in its message', () => {
    const error = new SeasonError('not_ready', {
      fields: ['starts_on'],
      items: [{ code: 'date_missing', weight: 'blocking', field: 'starts_on' }],
    });
    expect(error.fields).toEqual(['starts_on']);
    expect(error.items).toEqual([{ code: 'date_missing', weight: 'blocking', field: 'starts_on' }]);
    expect(error.message).not.toContain('starts_on');
  });
});
