/**
 * The choices of the lists of the form (docs/slices/P1-12.md, decision 8a; docs/slices/P1-19.md), each with its
 * words in the page's language, in the order it is drawn. Pure.
 */
import {
  CHILD_SIZES,
  EMERGENCY_RELATIONSHIPS,
  EXPERIENCE_KINDS,
  GUARDIAN_LOCALES,
  GUARDIAN_RELATIONSHIPS,
  HELP_BEFORE,
  HELP_DURING,
  LANGUAGES,
  TRIPS_BEFORE,
  TSHIRT_FITS,
  TSHIRT_SIZES,
} from '@platform/apply/options';
import { countryNames, type Locale, type MessageKey, type Translate } from '@platform/i18n';
import { callingCode } from '@platform/i18n/countries';

import type { OneLists } from './one.ts';

/** One choice of a list: the value posted and the words beside it. */
export interface Choice {
  value: string;
  label: string;
}

/** The choices of a list whose words are `apply.option.<list>.<key>`. */
function listed<T extends string>(
  t: Translate,
  keys: readonly T[],
  key: (value: T) => MessageKey,
): Choice[] {
  return keys.map((value) => ({ value, label: t(key(value)) }));
}

/** The months by name, `1` to `12`, as the language writes them alone. */
function months(locale: Locale): Choice[] {
  const name = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' });
  return Array.from({ length: 12 }, (_, month) => ({
    value: String(month + 1),
    label: name.format(new Date(Date.UTC(2000, month, 1))),
  }));
}

/** Every list of the form but the churches, which are read from the database. */
export function listsOf(locale: Locale, t: Translate): Omit<OneLists, 'churches'> {
  const countries = countryNames(locale).map(({ code, name: label }) => ({ value: code, label }));
  return {
    languages: listed(t, LANGUAGES, (key) => `apply.option.languages.${key}`),
    countries,
    phoneCountries: countries.map((country) => ({
      ...country,
      code: `+${callingCode(country.value) ?? ''}`,
    })),
    helpDuring: listed(t, HELP_DURING, (key) => `apply.option.helpDuring.${key}`),
    helpBefore: listed(t, HELP_BEFORE, (key) => `apply.option.helpBefore.${key}`),
    tshirtSizes: listed(t, TSHIRT_SIZES, (key) => `apply.option.tshirtSizes.${key}`),
    tshirtFits: listed(t, TSHIRT_FITS, (key) => `apply.option.tshirtFits.${key}`),
    childSizes: [
      ...CHILD_SIZES.map((value) => ({ value, label: value.replace('-', '–'), from: 2, to: 14 })),
      ...TSHIRT_SIZES.map((value) => ({ value, label: value.toUpperCase(), from: 15, to: 17 })),
    ],
    experienceKinds: listed(t, EXPERIENCE_KINDS, (key) => `apply.option.experienceKinds.${key}`),
    tripsBefore: listed(t, TRIPS_BEFORE, (key) => `apply.option.tripsBefore.${key}`),
    emergencyRelationships: listed(
      t,
      EMERGENCY_RELATIONSHIPS,
      (key) => `apply.option.emergencyRelationships.${key}`,
    ),
    guardianRelationships: listed(
      t,
      GUARDIAN_RELATIONSHIPS,
      (key) => `apply.option.guardianRelationships.${key}`,
    ),
    guardianLocales: listed(t, GUARDIAN_LOCALES, (key) => `apply.option.languages.${key}`),
    months: months(locale),
  };
}
