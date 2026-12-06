/**
 * Acceptance test 3 of docs/slices/P1-12.md (decision 9): the phone is a country (its calling code) and a
 * national number; `toE164` keeps the digits only, drops one leading `0` of the national number and gives
 * `+<code><digits>` when that matches `^\+[1-9][0-9]{7,14}$` (the column check of `person.phone` in
 * `0021_application.sql`). `countryOfPhone` gives the country the selector shows for a number; where two
 * countries share a code (`+1`, `+7`) it gives one of them, and that country gives the number back.
 *
 * Every number is invented; none is meant to reach anyone.
 */
import { describe, expect, test } from 'vitest';

import { COUNTRIES } from '@platform/i18n/countries';

import { countryOfPhone, toE164 } from '../src/phone.ts';

const E164 = /^\+[1-9][0-9]{7,14}$/;

/** The countries that share the calling code +1 (the North American plan) that this test names. */
const SHARING_ONE = ['US', 'CA'];

describe('test 3: toE164', () => {
  test('RO and 0722 123 456 give +40722123456', () => {
    expect(toE164('RO', '0722 123 456')).toBe('+40722123456');
  });

  test('keeps the digits only, whatever separates them', () => {
    for (const national of [
      '0722123456',
      '722 123 456',
      '0722-123-456',
      '(0722) 123.456',
      ' 0722 123 456 ',
    ]) {
      expect(toE164('RO', national), national).toBe('+40722123456');
    }
  });

  test('drops one leading 0 only', () => {
    expect(toE164('RO', '722123456')).toBe('+40722123456');
    expect(toE164('RO', '00722123456')).toBe('+400722123456');
  });

  test('gives the calling code of each country', () => {
    expect(toE164('ES', '612 345 678')).toBe('+34612345678');
    expect(toE164('GB', '020 7946 0000')).toBe('+442079460000');
    expect(toE164('MD', '0601 23 456')).toBe('+37360123456');
    expect(toE164('US', '202 555 0123')).toBe('+12025550123');
    expect(toE164('CA', '613 555 0123')).toBe('+16135550123');
    expect(toE164('RU', '912 345 67 89')).toBe('+79123456789');
    expect(toE164('KZ', '701 234 56 78')).toBe('+77012345678');
    expect(toE164('UA', '050 123 4567')).toBe('+380501234567');
    expect(toE164('DE', '030 12345678')).toBe('+493012345678');
  });

  test('refuses letters', () => {
    for (const national of [
      'O722 123 456',
      '0722 12a 456',
      'O722I23456',
      '0722 123 456 ext',
      'unu doi trei',
    ]) {
      expect(toE164('RO', national), national).toBeUndefined();
    }
  });

  test('refuses too few digits and takes the fewest allowed', () => {
    // +40 and six digits are eight digits, the fewest E.164 allows here.
    expect(toE164('RO', '123456')).toBe('+40123456');
    expect(toE164('RO', '0123456')).toBe('+40123456');
    expect(toE164('RO', '12345')).toBeUndefined();
    expect(toE164('RO', '012345')).toBeUndefined();
    expect(toE164('RO', '')).toBeUndefined();
    expect(toE164('RO', '0')).toBeUndefined();
    expect(toE164('RO', ' - ')).toBeUndefined();
  });

  test('refuses too many digits and takes the most allowed', () => {
    // +40 and thirteen digits are fifteen digits, the most E.164 allows.
    expect(toE164('RO', '7221234567890')).toBe('+407221234567890');
    expect(toE164('RO', '07221234567890')).toBe('+407221234567890');
    expect(toE164('RO', '72212345678901')).toBeUndefined();
    expect(toE164('US', '202555012345678')).toBeUndefined();
  });

  test('refuses a country that is not in the list', () => {
    expect(toE164('ZZ', '0722 123 456')).toBeUndefined();
    expect(toE164('', '0722 123 456')).toBeUndefined();
  });

  test('every number it gives has the form of E.164', () => {
    for (const country of COUNTRIES) {
      const e164 = toE164(country, '0612 345 678');
      if (e164 === undefined) continue;
      expect(e164, country).toMatch(E164);
      expect(e164.endsWith('612345678'), country).toBe(true);
    }
  });

  test('knows the calling code of nearly every country of the list', () => {
    const known = COUNTRIES.filter((country) => toE164(country, '612 345 678') !== undefined);
    expect(known.length).toBeGreaterThanOrEqual(230);
  });
});

describe('test 3: countryOfPhone', () => {
  test('gives the country of a code that one country holds', () => {
    expect(countryOfPhone('+40722123456')).toBe('RO');
    expect(countryOfPhone('+34612345678')).toBe('ES');
    expect(countryOfPhone('+493012345678')).toBe('DE');
    expect(countryOfPhone('+380501234567')).toBe('UA');
  });

  test('reads the longest code that fits: +373 is MD, +351 is PT, +420 is CZ', () => {
    expect(countryOfPhone('+37360123456')).toBe('MD');
    expect(countryOfPhone('+351912345678')).toBe('PT');
    expect(countryOfPhone('+420601234567')).toBe('CZ');
    expect(countryOfPhone('+359881234567')).toBe('BG');
  });

  test('gives one of the countries of a shared +1, and that country gives the number back', () => {
    const country = countryOfPhone('+12025550123');
    expect(country).toBeDefined();
    if (country === undefined) return;
    expect(COUNTRIES).toContain(country);
    expect(toE164(country, '202 555 0123')).toBe('+12025550123');
    for (const sharing of SHARING_ONE) {
      expect(toE164(sharing, '202 555 0123'), sharing).toBe('+12025550123');
    }
  });

  test('gives one of the countries of a shared +7, and that country gives the number back', () => {
    const country = countryOfPhone('+79123456789');
    expect(country).toBeDefined();
    if (country === undefined) return;
    expect(['RU', 'KZ']).toContain(country);
    expect(toE164(country, '912 345 67 89')).toBe('+79123456789');
  });

  test('gives back, for every number toE164 makes, a country that makes the same number', () => {
    for (const country of COUNTRIES) {
      const e164 = toE164(country, '612 345 678');
      if (e164 === undefined) continue;
      const selected = countryOfPhone(e164);
      expect(selected, `${country} ${e164}`).toBeDefined();
      if (selected === undefined) continue;
      expect(toE164(selected, '612 345 678'), `${country} ${e164} ${selected}`).toBe(e164);
    }
  });

  test('gives the country picked when it holds the code, and ignores a pick that does not', () => {
    expect(countryOfPhone('+16135550123', 'CA')).toBe('CA');
    expect(countryOfPhone('+77012345678', 'KZ')).toBe('KZ');
    // A pick of another code is not the country of the number.
    expect(countryOfPhone('+40722123456', 'ES')).toBe('RO');
    expect(countryOfPhone('+12025550123', 'RU')).toBe('US');
    expect(countryOfPhone('+79123456789', 'CA')).toBe('RU');
    expect(countryOfPhone('+40722123456', 'ZZ')).toBe('RO');
  });

  test('gives, for a shared code with no pick, the country whose plan it is', () => {
    // The first country of each code in alphabetical order is another one (AG, KZ, BV, AX, EH, BL, BQ, AQ).
    expect(countryOfPhone('+12025550123')).toBe('US');
    expect(countryOfPhone('+79123456789')).toBe('RU');
    expect(countryOfPhone('+4791234567')).toBe('NO');
    expect(countryOfPhone('+358401234567')).toBe('FI');
    expect(countryOfPhone('+212612345678')).toBe('MA');
    expect(countryOfPhone('+590690123456')).toBe('GP');
    expect(countryOfPhone('+5999123456')).toBe('CW');
    expect(countryOfPhone('+672321234')).toBe('NF');
  });

  test('gives nothing for a value that is not E.164', () => {
    for (const value of [
      '',
      '0722123456',
      '40722123456',
      '+0722123456',
      '+4072212345678901',
      'abc',
    ]) {
      expect(countryOfPhone(value), value).toBeUndefined();
    }
  });
});
