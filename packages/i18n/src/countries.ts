/**
 * The countries a form offers (docs/slices/P1-09.md, "The pieces"; reused by P1-12 for APL-04): the codes of
 * ISO 3166-1 alpha-2, and their names in a language as `Intl.DisplayNames` gives them. No name is written
 * here: the runtime's data names each code, so the three languages stay in step with one source.
 *
 * The codes are written out, because `Intl` lists no regions: a scan of every two-letter code would also
 * take the codes the data names that ISO 3166-1 does not assign (`EU`, `UN`, `XK`, `XA`, `QO`, `EZ`) and the
 * codes it withdrew (`AN`, `CS`, `SU`, `YU`).
 */
import type { Locale } from './locales.ts';

/** The 249 codes ISO 3166-1 assigns, one line per first letter, in alphabetical order. */
const CODES = `
AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ
BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ
CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ
DE DJ DK DM DO DZ
EC EE EG EH ER ES ET
FI FJ FK FM FO FR
GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY
HK HM HN HR HT HU
ID IE IL IM IN IO IQ IR IS IT
JE JM JO JP
KE KG KH KI KM KN KP KR KW KY KZ
LA LB LC LI LK LR LS LT LU LV LY
MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ
NA NC NE NF NG NI NL NO NP NR NU NZ
OM
PA PE PF PG PH PK PL PM PN PR PS PT PW PY
QA
RE RO RS RU RW
SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ
TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ
UA UG UM US UY UZ
VA VC VE VG VI VN VU
WF WS
YE YT
ZA ZM ZW
`;

/** The codes of ISO 3166-1 alpha-2, in alphabetical order. */
export const COUNTRIES: readonly string[] = Object.freeze(CODES.trim().split(/\s+/));

const KNOWN: ReadonlySet<string> = new Set(COUNTRIES);

/** True when the value is one of `COUNTRIES`, as it is: upper case, nothing trimmed. */
export function isCountry(value: unknown): value is string {
  return typeof value === 'string' && KNOWN.has(value);
}

/** A country as a `select` offers it: its code and its name in the page's language. */
export interface CountryName {
  code: string;
  name: string;
}

/** The lists already made, one per language: the names do not change while the process runs. */
const BY_LOCALE = new Map<Locale, readonly CountryName[]>();

/**
 * Every code of `COUNTRIES` with its name in `locale`, sorted by that language's collation. A code the
 * runtime has no name for keeps its code as its name (the default `fallback` of `Intl.DisplayNames`). Each
 * call returns a new array, so a caller that changes it changes no other caller's list.
 */
export function countryNames(locale: Locale): CountryName[] {
  let list = BY_LOCALE.get(locale);
  if (list === undefined) {
    const names = new Intl.DisplayNames([locale], { type: 'region' });
    const collator = new Intl.Collator(locale);
    list = Object.freeze(
      COUNTRIES.map((code) => Object.freeze({ code, name: names.of(code) ?? code })).sort((a, b) =>
        collator.compare(a.name, b.name),
      ),
    );
    BY_LOCALE.set(locale, list);
  }
  return list.map((country) => ({ ...country }));
}
