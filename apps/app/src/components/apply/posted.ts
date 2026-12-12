/**
 * The form of a step as it was posted (docs/slices/P1-12.md, ruling 43): the fields every step has, and the
 * values under the names of `FIELDS`. A value is kept as typed, to be drawn again; what `checkStep` takes is
 * made from it by `inputOf`.
 */
import { countryOfPhone, toE164 } from '@platform/apply/phone';
import { LIMITS } from '@platform/apply/core';
import type { Definition } from '@platform/forms/definition';
import { readAnswers } from '@platform/forms/form-data';

import { isStepAction, type StepAction } from './guards.ts';

export const ACTION_FIELD = 'action';
export const TOKEN_FIELD = 'token';
export const EXPECTED_FIELD = 'expected';
/** The honeypot: a text field out of view that a person leaves empty (decision 16). */
export const HONEYPOT_FIELD = 'website';
/** The references of the consents' texts the step was drawn with (decision 18). */
export const TEXTS_FIELD = 'texts';

const OWN_FIELDS: ReadonlySet<string> = new Set([
  ACTION_FIELD,
  TOKEN_FIELD,
  EXPECTED_FIELD,
  HONEYPOT_FIELD,
  TEXTS_FIELD,
]);

/** What the names of the season's questions start with, as `FormFields` writes and `readAnswers` reads. */
export const QUESTION_PREFIX = 'q.';

/** The box that takes a child off the list without a script: ticked, the save passes the row over. */
export const REMOVE_FIELD = 'remove';

/** The values of a step by the name of each field, as posted or as stored. */
export type Values = ReadonlyMap<string, readonly string[]>;

export const NO_VALUES: Values = new Map();

/** The one value of a field, empty when it has none. */
export function valueOf(values: Values, name: string): string {
  return values.get(name)?.[0] ?? '';
}

export interface Posted {
  action: StepAction | undefined;
  token: string;
  /** The version the step was drawn from, or `undefined` when it names none. */
  expected: number | undefined;
  honeypot: string;
  texts: string | undefined;
  values: Values;
}

const VERSION = /^[1-9][0-9]{0,8}$/;
const ROW = /^dependents\.([0-9]{1,3})\./;

export function readPosted(form: URLSearchParams): Posted {
  const action = form.get(ACTION_FIELD);
  const expected = form.get(EXPECTED_FIELD) ?? '';
  const removed = new Set<string>();
  for (const [name, value] of form) {
    const row = ROW.exec(name)?.[1];
    if (row !== undefined && name === rowName(row, REMOVE_FIELD) && value !== '') removed.add(row);
  }
  const values = new Map<string, string[]>();
  for (const [name, value] of form) {
    if (OWN_FIELDS.has(name)) continue;
    const row = ROW.exec(name)?.[1];
    if (row !== undefined && (removed.has(row) || name === rowName(row, REMOVE_FIELD))) continue;
    const known = values.get(name);
    if (known === undefined) values.set(name, [value]);
    else known.push(value);
  }
  return {
    action: isStepAction(action) ? action : undefined,
    token: form.get(TOKEN_FIELD) ?? '',
    expected: VERSION.test(expected) ? Number(expected) : undefined,
    honeypot: form.get(HONEYPOT_FIELD) ?? '',
    texts: form.get(TEXTS_FIELD) ?? undefined,
    values,
  };
}

/** The name of a field of a child's row. */
export function rowName(row: number | string, field: string): string {
  return `dependents.${String(row)}.${field}`;
}

/** The rows the step of the children draws, one for each a person may name. */
export const ROWS: readonly number[] = Array.from({ length: LIMITS.dependents }, (_, row) => row);

/** The values as `checkStep` takes them: one text, or the list of them for a name posted more than once. */
export function inputOf(values: Values): Record<string, unknown> {
  return Object.fromEntries(
    [...values].map(([name, all]) => [name, all.length === 1 ? all[0] : [...all]]),
  );
}

/**
 * The values of the step `contact` with the country of residence filled in: left empty, it is the country of
 * the phone's selector, or the one a number typed with its `+` belongs to (APL-07, decision 9). The empty
 * choice of the list says so.
 */
export function withResidence(values: Values): Values {
  if (valueOf(values, 'country') !== '') return values;
  const picked = valueOf(values, 'phoneCountry');
  const typed = toE164(picked, valueOf(values, 'phone'));
  const country = typed === undefined ? picked : (countryOfPhone(typed, picked) ?? picked);
  return country === '' ? values : new Map([...values, ['country', [country]]]);
}

/**
 * The answers to the season's questions as `validateAnswers` takes them. A name of another field is kept, so
 * that the engine refuses it as one the form does not have.
 */
export function answersOf(definition: Definition, values: Values): Record<string, unknown> {
  const data = new FormData();
  const others: [string, string][] = [];
  for (const [name, all] of values) {
    for (const value of all) {
      if (name.startsWith(QUESTION_PREFIX)) data.append(name, value);
      else others.push([name, value]);
    }
  }
  return {
    ...readAnswers(definition, data, QUESTION_PREFIX),
    ...Object.fromEntries(others),
  };
}
