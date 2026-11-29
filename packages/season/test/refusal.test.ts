import { describe, expect, expectTypeOf, test } from 'vitest';

import type { PageKey } from '@platform/content/blocks';

import { type ReadinessItem, SeasonError } from '../src/errors.ts';
import { seasonRefusal } from '../src/store.ts';

// docs/slices/P1-01.md, "src/store.ts" and the lead's rulings 14 and 20: a refusal of the database becomes
// this package's error by its SQLSTATE and constraint, and never carries the driver's message.

/** A message as the driver writes it, holding a value a person typed. */
const DRIVER_MESSAGE = 'date/time field value out of range: "0000-01-01"';

function refusalOf(error: unknown): SeasonError {
  const refusal = seasonRefusal(error);
  if (refusal === null) throw new Error('no refusal');
  return refusal;
}

describe('seasonRefusal, class 22', () => {
  test.each(['22008', '22007', '22P02', '22003', '22001', '22000'])(
    '%s is invalid, without fields and without the driver message',
    (code) => {
      const refusal = refusalOf({ code, message: DRIVER_MESSAGE });
      expect(refusal).toBeInstanceOf(SeasonError);
      expect(refusal.code).toBe('invalid');
      expect(refusal.fields).toBeUndefined();
      expect(refusal.message).not.toContain('0000');
      expect(refusal.message).not.toContain('out of range');
    },
  );

  test('{ code: 22008 } alone is invalid', () => {
    expect(refusalOf({ code: '22008' }).code).toBe('invalid');
  });
});

describe('seasonRefusal, the other codes', () => {
  test('42501 is not_allowed', () => {
    const refusal = refusalOf({ code: '42501', message: DRIVER_MESSAGE });
    expect(refusal.code).toBe('not_allowed');
    expect(refusal.fields).toBeUndefined();
  });

  test.each(['season_guard', 'season_transition_guard'])('23514 of %s is not_allowed', (name) => {
    const refusal = refusalOf({ code: '23514', constraint: name });
    expect(refusal.code).toBe('not_allowed');
    expect(refusal.fields).toBeUndefined();
  });

  test.each([
    ['23514', 'season_time_zone_check', ['time_zone']],
    ['23514', 'season_closes_before_start', ['registration_closes_on']],
    ['23514', 'season_public_dates', ['registration_opens_on', 'starts_on', 'ends_on']],
    ['23505', 'season_slug_key', ['slug']],
    ['23505', 'season_one_featured', ['featured']],
    ['23503', 'season_cost_region_id_fkey', ['region']],
    ['23514', 'season_cost_something', ['amount_minor', 'note']],
  ] as const)('%s of %s is invalid naming its fields', (code, constraint, fields) => {
    const refusal = refusalOf({ code, constraint, message: DRIVER_MESSAGE });
    expect(refusal.code).toBe('invalid');
    expect(refusal.fields).toEqual(fields);
    expect(refusal.message).not.toContain('out of range');
  });

  test.each(['23514', '23505', '23503'])(
    '%s of a constraint it does not know is invalid',
    (code) => {
      const refusal = refusalOf({ code, constraint: 'another_constraint' });
      expect(refusal.code).toBe('invalid');
      expect(refusal.fields).toBeUndefined();
    },
  );

  test.each([
    ['a serialisation failure', { code: '40001' }],
    ['a lock that is not available', { code: '55P03' }],
    ['an error without a code', { message: DRIVER_MESSAGE }],
    ['a code that is no text', { code: 22008 }],
    ['nothing', null],
    ['a text', '22008'],
    ['a refusal of this package', new SeasonError('stale')],
  ])('%s is no refusal of the store', (_name, error) => {
    expect(seasonRefusal(error)).toBeNull();
  });
});

describe('ReadinessItem', () => {
  test('names its page by a PageKey', () => {
    expectTypeOf<ReadinessItem['page']>().toEqualTypeOf<PageKey | undefined>();
    const item: ReadinessItem = { code: 'block_untranslated', weight: 'warning', page: 'home' };
    expect(item.page).toBe('home');
  });
});
