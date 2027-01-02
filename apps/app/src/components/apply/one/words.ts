/**
 * The words and the ids of the one-page form (docs/slices/P1-19.md): the id of a field's control, its help and
 * its fault, and the sentence of each fault. The page draws with it and the browser's script reads the same
 * names, so nothing here imports more than types and the constants of ./pure.ts.
 */
import type { FieldErrorCode } from '@platform/apply/core';
import type { Locale, MessageKey, Translate } from '@platform/i18n';

import type { OneFault, OneLimits, OneValues } from '../one.ts';

import { SAID } from './pure.ts';

/** What every control of the form is drawn from. */
export interface Fill {
  locale: Locale;
  t: Translate;
  values: OneValues;
  /** The faults by the name of the field, as it was posted. */
  faults: ReadonlyMap<string, FieldErrorCode>;
  limits: OneLimits;
  /** The age the season says, as it is written ("16 years"); none when it says none, or has no season. */
  age?: string | undefined;
  /** False where the part around the fields says that they may be left out, so that none says it again. */
  marks?: boolean;
}

/** The one value of a field, empty when it has none. */
export function valueOf(values: OneValues, name: string): string {
  return values.get(name)?.[0] ?? '';
}

/** The faults by field, the first of each. */
export function faultsByField(errors: readonly OneFault[]): Map<string, FieldErrorCode> {
  const faults = new Map<string, FieldErrorCode>();
  for (const { field, code } of errors) if (!faults.has(field)) faults.set(field, code);
  return faults;
}

/** The ids of a field: its first control, its help and its fault. */
export function idsOf(name: string): { id: string; help: string; error: string } {
  const id = `one-${name.replaceAll('.', '-')}`;
  return { id, help: `${id}-help`, error: `${id}-error` };
}

/**
 * The field a fault is drawn beside, which is not always the one it is posted under: a list of children is at
 * fault at its question, a part of a date at the date, and a phone and its country are one field, as are the
 * two readings of a phone or an email. A number without its country asks for that choice, not for a number.
 */
export function placeOfFault({ field, code }: OneFault): OneFault {
  if (field === 'dependents') return { field: 'hasDependents', code };
  if (field.startsWith('birthDate.')) return { field: 'birthDate', code };
  if (/^(?:pastor|guardian)\.(?:phone|email|phoneCountry)$/.test(field)) {
    return { field: field.replace(/\.\w+$/, '.reach'), code };
  }
  return /(?:^|\.)phoneCountry$/.test(field)
    ? { field: field.replace(/phoneCountry$/, 'phone'), code: 'unknown_option' }
    : { field, code };
}

/** The fields in the order the page draws them, by what their names start with; the rest come after. */
const ORDER = [
  ...['givenName', 'familyName', 'email', 'phone', 'birthDate', 'country', 'city', 'languages'],
  ...['otherLanguage', 'church', 'pastor.', 'helpDuring', 'tshirtSize', 'tshirtFit'],
  ...['emergency.name', 'emergency.phone', 'emergency.', 'medical.', 'guardian.name'],
  ...['guardian.reach', 'guardian.', 'hasDependents', 'dependents.', 'q.', 'experience', 'service'],
  ...['trips', 'earlier', 'helpBefore', 'serveWith', 'preferred', 'postal', 'consents.privacy'],
  ...['consents.conduct', 'consents.'],
];

/** The faults in the order of their fields, so that a list of them is followed down the page. */
export function inOrder(faults: readonly OneFault[]): OneFault[] {
  const place = (field: string): number => {
    const found = ORDER.findIndex((start) => field.startsWith(start));
    return found < 0 ? ORDER.length : found;
  };
  return [...faults].sort((a, b) => place(a.field) - place(b.field));
}

/** The sentence of a fault: what to do with that field. */
export function faultKey(field: string, code: FieldErrorCode): MessageKey {
  if (field === 'hasDependents' && code !== 'required') return 'applyOne.fault.children';
  if (code === 'required') {
    if (field === 'consents.privacy' || field === 'consents.conduct') return 'applyOne.fault.tick';
    if (field === 'medical.needs') return 'applyOne.fault.needs';
    if (field.endsWith('.reach')) return 'applyOne.fault.reach';
    if (SEVERAL.test(field)) return 'applyOne.fault.chooseSome';
    if (CHOSEN.test(field)) return 'applyOne.fault.choose';
  }
  if (field.endsWith('.reach') && code !== 'too_long' && code !== 'markup') {
    return 'applyOne.fault.reach';
  }
  if (code === 'not_a_phone') return 'applyOne.fault.phone';
  // The country of a number is the list of its field (`placeOfFault`).
  if (code === 'unknown_option' && /(?:^|\.)phone$/.test(field)) return 'applyOne.fault.code';
  if (field === 'birthDate' && code === 'out_of_range') return 'applyPage.fault.birthDate';
  if (code === 'not_a_date' || (field === 'birthDate' && code === 'wrong_type')) {
    return 'applyOne.fault.date';
  }
  if (/^dependents\.\d+\.age$/.test(field) && code !== 'required') return 'applyOne.fault.age';
  return `apply.error.${code}`;
}

/**
 * The sentence of a fault, with the age the season says in the one that names an age (docs/slices/P1-22.md, P-297).
 * No other age is known here. A season that says none refuses nobody for it, so the sentence without an age is
 * only read on a page drawn before the season said one.
 */
export function faultText(t: Translate, age: string | undefined, key: MessageKey): string {
  if (key !== 'apply.error.too_young') return t(key);
  return age === undefined ? t('applyOne.fault.young') : t(key, { age });
}

/** The fields that take several of a list. */
const SEVERAL = /^(?:languages|helpDuring)$/;

/** The fields answered by choosing one, whose empty answer is not one to fill in. */
const CHOSEN =
  /^(?:country|tshirtSize|tshirtFit|hasDependents|medical\.hasNeeds|consents\.photo|(?:emergency|guardian)\.relationship|guardian\.locale|dependents\.\d+\.tshirtSize)$/;

/** Every sentence a fault may have, by its key: what the script writes beside a field. */
export function faultWords(t: Translate, age?: string): Record<string, string> {
  const keys: MessageKey[] = [
    'applyOne.fault.children',
    'applyOne.fault.tick',
    'applyOne.fault.needs',
    'applyOne.fault.reach',
    'applyOne.fault.phone',
    'applyOne.fault.code',
    'applyOne.fault.choose',
    'applyOne.fault.chooseSome',
    'applyOne.fault.date',
    'applyOne.fault.age',
    'applyPage.fault.birthDate',
    ...ERROR_CODES.map((code): MessageKey => `apply.error.${code}`),
  ];
  return Object.fromEntries(keys.map((key) => [key, faultText(t, age, key)]));
}

/** The refusals the script says in the page, by their name. */
export function saidNotices(t: Translate): Record<string, string> {
  return Object.fromEntries(SAID.map((name) => [name, t(`applyOne.notice.${name}`)]));
}

const ERROR_CODES = [
  'required',
  'too_long',
  'control_character',
  'markup',
  'not_a_date',
  'out_of_range',
  'unknown_option',
  'too_few',
  'too_many',
  'not_a_phone',
  'not_an_email',
  'not_a_contact',
  'same_phone',
  'not_a_name',
  'wrong_type',
  'unknown_field',
  'too_young',
] as const satisfies readonly FieldErrorCode[];
