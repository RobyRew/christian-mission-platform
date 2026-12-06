/**
 * Phone numbers in E.164's form (docs/slices/P1-12.md, decision 9). The form asks for two inputs, a country
 * (its calling code) and the national number; the number is kept as `+<code><digits>`. No library of
 * numbering plans is used: E.164's form is all the plan asks, so a number of the right length for no real
 * line still passes. Pure: the browser and the server run the same code.
 */
import { CALLING_CODES, callingCode } from '@platform/i18n/countries';

/** E.164's form: a `+`, a first digit that is not 0, and 8 to 15 digits in all. */
export const E164 = /^\+[1-9][0-9]{7,14}$/;

/**
 * What a typed number may hold: digits, the separators people type (space, `-`, `.`, `/`, brackets) and one
 * `+` at its start. A letter or any other sign is refused rather than dropped, so that `0722 CALL ME` is
 * not read as a number.
 */
const TYPED = /^\+?[0-9 ().\-/]*$/;

/** True when `value` is in E.164's form. */
export function isE164(value: unknown): value is string {
  return typeof value === 'string' && E164.test(value);
}

/**
 * The number `national` dialled in `country`, in E.164's form, or `undefined` when it cannot be one. The
 * separators are dropped and one leading `0` of the national number with them (the trunk prefix most
 * countries of the list write); the country's calling code is put in front. A number typed with a leading
 * `+` is read as already international, and `country` is not used for it. Refused: a country outside the
 * list, a letter or another sign, and a result of fewer than 8 or more than 15 digits.
 */
export function toE164(country: string, national: string): string | undefined {
  const typed = national.trim();
  if (typed === '' || !TYPED.test(typed)) return undefined;
  const digits = typed.replace(/[^0-9]/g, '');
  if (typed.startsWith('+')) {
    const international = `+${digits}`;
    return E164.test(international) ? international : undefined;
  }
  const code = callingCode(country);
  if (code === undefined) return undefined;
  const number = `+${code}${digits.startsWith('0') ? digits.slice(1) : digits}`;
  return E164.test(number) ? number : undefined;
}

/**
 * The country the selector shows for a code several countries share: the one whose plan it is, or the
 * largest by people. The applicant's own pick is kept when it is given (`countryOfPhone`'s `picked`).
 */
const SHARED: Readonly<Record<string, string>> = {
  '1': 'US',
  '7': 'RU',
  '39': 'IT',
  '44': 'GB',
  '47': 'NO',
  '61': 'AU',
  '64': 'NZ',
  '212': 'MA',
  '262': 'RE',
  '358': 'FI',
  '500': 'FK',
  '590': 'GP',
  '599': 'CW',
  '672': 'NF',
};

/** The countries of each calling code, in the order of `COUNTRIES`. */
const BY_CODE: ReadonlyMap<string, readonly string[]> = (() => {
  const map = new Map<string, string[]>();
  for (const [country, code] of Object.entries(CALLING_CODES)) {
    const list = map.get(code);
    if (list === undefined) map.set(code, [country]);
    else list.push(country);
  }
  return map;
})();

/** The calling code an E.164 number starts with: calling codes are 1 to 3 digits and none begins another. */
export function codeOfPhone(e164: string): string | undefined {
  if (!E164.test(e164)) return undefined;
  for (let length = 1; length <= 3; length += 1) {
    const code = e164.slice(1, 1 + length);
    if (BY_CODE.has(code)) return code;
  }
  return undefined;
}

/**
 * The country the phone's selector shows for a number kept in E.164's form, or `undefined` when the number
 * is out of form or starts with no calling code of the list. A code of one country gives that country. For
 * a code several countries share (`+1`, `+7`, `+44` …) it gives `picked` when `picked` is one of them, the
 * country the applicant chose when typing the number; otherwise the country of `SHARED`.
 */
export function countryOfPhone(e164: string, picked?: string): string | undefined {
  const code = codeOfPhone(e164);
  if (code === undefined) return undefined;
  const countries = BY_CODE.get(code) ?? [];
  if (picked !== undefined && countries.includes(picked)) return picked;
  if (countries.length === 1) return countries[0];
  return SHARED[code] ?? countries[0];
}

/**
 * The national part of a number kept in E.164's form, as the phone's input draws it again beside the
 * selector: the digits after the calling code. `undefined` when the number is out of form.
 */
export function nationalOfPhone(e164: string): string | undefined {
  const code = codeOfPhone(e164);
  return code === undefined ? undefined : e164.slice(1 + code.length);
}
