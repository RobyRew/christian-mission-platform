/**
 * What the contact forms draw from choices (src/components/contact/form-view.ts): the country a proposal is
 * drawn again with.
 */
import { describe, expect, test } from 'vitest';

import { countryChoice } from '../src/components/contact/form-view.ts';

describe('countryChoice', () => {
  const NEAR = ['RO', 'MD'];

  test('nothing posted chooses nothing', () => {
    expect(countryChoice({}, NEAR)).toEqual({ chip: '', listed: '' });
  });

  test('a country near is its chip, any other the list under "Another country"', () => {
    expect(countryChoice({ country: 'MD' }, NEAR)).toEqual({ chip: 'MD', listed: '' });
    expect(countryChoice({ country: 'other', countryOther: 'DE' }, NEAR)).toEqual({
      chip: 'other',
      listed: 'DE',
    });
    // A form drawn before the chips posts the country itself.
    expect(countryChoice({ country: 'DE' }, NEAR)).toEqual({ chip: 'other', listed: 'DE' });
  });
});
