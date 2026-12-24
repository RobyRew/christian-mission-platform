/**
 * The form of the application as it was posted (docs/slices/P1-19.md, "The contract"): its control fields, the
 * answers under the names they were posted under, and the files of the season's questions. An answer is kept as
 * typed, to be drawn again; what `checkOne` takes is made from it by `inputOf`.
 */
import type { OneInput } from '@platform/apply/one';
import type { Definition } from '@platform/forms/definition';
import { readAnswers } from '@platform/forms/form-data';

import {
  ACTION,
  CHALLENGE,
  CODE,
  EMAIL,
  EXPECTED,
  HONEYPOT,
  type OneValues,
  QUESTIONS,
  TEXTS,
  TOKEN,
} from './one.ts';

/** The values of the form by the name of each field. */
export type Values = OneValues;

export const NO_VALUES: Values = new Map();

/** The fields that carry the post and hold no answer. The address is drawn back apart from the answers. */
const CONTROL: ReadonlySet<string> = new Set([
  ACTION,
  TOKEN,
  EXPECTED,
  HONEYPOT,
  TEXTS,
  CODE,
  CHALLENGE,
  EMAIL,
]);

/** What the name of a question's file ends with, as the forms engine draws it. */
const FILE_SUFFIX = '.file';

/** The box that takes a child off the list without a script: ticked, the row is passed over. */
export const REMOVE_FIELD = 'remove';

const VERSION = /^[1-9][0-9]{0,8}$/;
const ROW = /^dependents\.([0-9]{1,3})\./;

/** The name of a field of a child's row. */
export function rowName(row: number | string, field: string): string {
  return `dependents.${String(row)}.${field}`;
}

/** The one value of a field, empty when it has none. */
export function valueOf(values: Values, name: string): string {
  return values.get(name)?.[0] ?? '';
}

/** One post of the form. */
export interface Posted {
  action: string;
  token: string;
  /** The version of the application the form was drawn from, or `undefined` when it names none. */
  expected: number | undefined;
  honeypot: string;
  texts: string | undefined;
  challenge: string;
  email: string;
  /** None when the form had no field for it or it was left empty. */
  code: string | undefined;
  values: Values;
  /** The files by the key of their question; a field without one is absent. */
  files: ReadonlyMap<string, File>;
}

/** The fields a post of the form may carry beside its questions': more than the page draws, all of them filled in. */
const FIELDS_MAX = 200;

/**
 * Whether a post carries more fields than the form can have, with these questions: a field each, one for each
 * option, and a file's. Counted before anything is read out of it, since every name costs work and an answer to
 * someone who has proven nothing.
 */
export function hasTooMany(form: FormData, definition: Definition | undefined): boolean {
  let most = FIELDS_MAX;
  for (const question of definition?.questions ?? []) {
    most += 2 + ('options' in question ? question.options.length : 0);
  }
  return [...form.keys()].length > most;
}

/** Reads a post; a text field posted as a file is passed over, as is a file under any other name. */
export function readPosted(form: FormData): Posted {
  const text = (name: string): string => {
    const value = form.get(name);
    return typeof value === 'string' ? value : '';
  };
  const removed = new Set<string>();
  for (const [name, value] of form.entries()) {
    const row = ROW.exec(name)?.[1];
    if (row !== undefined && name === rowName(row, REMOVE_FIELD) && value !== '') removed.add(row);
  }
  const values = new Map<string, string[]>();
  const files = new Map<string, File>();
  for (const [name, value] of form.entries()) {
    if (CONTROL.has(name)) continue;
    if (typeof value !== 'string') {
      if (value.size > 0 && name.startsWith(QUESTIONS) && name.endsWith(FILE_SUFFIX)) {
        files.set(name.slice(QUESTIONS.length, -FILE_SUFFIX.length), value);
      }
      continue;
    }
    // Without a script a file field left empty may post an empty text.
    if (name.startsWith(QUESTIONS) && name.endsWith(FILE_SUFFIX)) continue;
    const row = ROW.exec(name)?.[1];
    if (row !== undefined && (removed.has(row) || name === rowName(row, REMOVE_FIELD))) continue;
    const known = values.get(name);
    if (known === undefined) values.set(name, [value]);
    else known.push(value);
  }
  const expected = text(EXPECTED);
  const code = text(CODE).trim();
  return {
    action: text(ACTION),
    token: text(TOKEN),
    expected: VERSION.test(expected) ? Number(expected) : undefined,
    honeypot: text(HONEYPOT),
    texts: form.has(TEXTS) ? text(TEXTS) : undefined,
    challenge: text(CHALLENGE),
    email: text(EMAIL),
    code: code === '' ? undefined : code,
    values,
    files,
  };
}

/** The answers to the season's questions as `validateAnswers` takes them, under the questions' keys. */
export function answersOf(definition: Definition, values: Values): Record<string, unknown> {
  const data = new FormData();
  for (const [name, all] of values) {
    if (name.startsWith(QUESTIONS)) for (const value of all) data.append(name, value);
  }
  return readAnswers(definition, data, QUESTIONS);
}

/**
 * The post as `checkOne` takes it. A name that is neither the form's nor a question's is kept among the fields,
 * so that it is refused as one the form does not have.
 */
export function inputOf(definition: Definition, posted: Posted): OneInput {
  const fields = Object.fromEntries(
    [...posted.values]
      .filter(([name]) => !name.startsWith(QUESTIONS))
      .map(([name, all]) => [name, all.length === 1 ? all[0] : [...all]]),
  );
  return {
    fields,
    answers: answersOf(definition, posted.values),
    files: new Set(posted.files.keys()),
  };
}
