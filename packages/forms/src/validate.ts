// The check of answers against a definition, run by the server and, through `client.ts`, by the browser
// (docs/slices/P1-11.md, decisions 12 and 13). It imports `zod`, `limits.ts`, `text.ts` and
// `definition.ts` only: nothing of a database and nothing of `@platform/i18n`.

import { z } from 'zod';
import { isCalendarDate, type Definition, type Question } from './definition.ts';
import { NUMBER_MAGNITUDE_MAX, NUMBER_TEXT_MAX } from './limits.ts';
import { charCount, normaliseText } from './text.ts';

export { normaliseText } from './text.ts';

export type Answer = string | number | boolean | string[];
export type Answers = Record<string, Answer>;

export const ANSWER_ERROR_CODES = [
  'required',
  'too_long',
  'control_character',
  'markup',
  'not_a_number',
  'not_integer',
  'out_of_range',
  'not_a_date',
  'unknown_option',
  'too_few',
  'too_many',
  'not_a_file',
  'unknown_question',
  'wrong_type',
] as const;

export type AnswerErrorCode = (typeof ANSWER_ERROR_CODES)[number];

/** A refused answer: the question's key and why. It never carries the value. */
export interface AnswerError {
  key: string;
  code: AnswerErrorCode;
}

export type Mode = 'draft' | 'submit';

/** What one field gives: its normalised answer, "not answered", or the code that refuses it. */
type Checked = { answer: Answer } | { answer: undefined } | { code: AnswerErrorCode };

const NOT_ANSWERED: { answer: undefined } = { answer: undefined };

/** A number written as decision 18 says: an optional `-`, digits, and one optional `.` or `,` part. */
const NUMBER_FORM = /^-?\d+(?:[.,]\d+)?$/;

/** A stored file's id: a UUID written as 8-4-4-4-12 hexadecimal digits. */
const UUID_FORM = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/**
 * A number answer as a number: a number as given, or a string written as decision 18 says. Blank text is
 * "not answered". `NaN`, an infinite value and one beyond `NUMBER_MAGNITUDE_MAX` give `not_a_number`.
 */
function readNumber(
  raw: unknown,
): { value: number } | { answer: undefined } | { code: AnswerErrorCode } {
  let value: number;
  if (typeof raw === 'number') {
    value = raw;
  } else if (typeof raw === 'string') {
    const text = raw.trim();
    if (text === '') return NOT_ANSWERED;
    if (text.length > NUMBER_TEXT_MAX || !NUMBER_FORM.test(text)) return { code: 'not_a_number' };
    value = Number(text.replace(',', '.'));
  } else {
    return { code: 'wrong_type' };
  }
  if (!Number.isFinite(value) || Math.abs(value) > NUMBER_MAGNITUDE_MAX)
    return { code: 'not_a_number' };
  // -0 and 0 are one answer; JSON writes both as 0.
  return { value: value === 0 ? 0 : value };
}

function checkText(raw: unknown, multiline: boolean, maxLength: number): Checked {
  if (typeof raw !== 'string') return { code: 'wrong_type' };
  const result = normaliseText(raw, multiline);
  if ('error' in result) return { code: result.error };
  if (result.text === '') return NOT_ANSWERED;
  if (charCount(result.text) > maxLength) return { code: 'too_long' };
  return { answer: result.text };
}

/** Checks one field's value against its question, leaving "required" to the caller. */
function check(question: Question, raw: unknown): Checked {
  if (raw === undefined || raw === null) return NOT_ANSWERED;
  switch (question.type) {
    case 'short_text':
      return checkText(raw, false, question.maxLength);
    case 'long_text':
      return checkText(raw, true, question.maxLength);
    case 'number': {
      const read = readNumber(raw);
      if (!('value' in read)) return read;
      if (question.integer && !Number.isInteger(read.value)) return { code: 'not_integer' };
      if (question.min !== undefined && read.value < question.min) return { code: 'out_of_range' };
      if (question.max !== undefined && read.value > question.max) return { code: 'out_of_range' };
      return { answer: read.value };
    }
    case 'rating': {
      const read = readNumber(raw);
      if (!('value' in read)) return read;
      if (!Number.isInteger(read.value)) return { code: 'not_integer' };
      if (read.value < 1 || read.value > question.scale) return { code: 'out_of_range' };
      return { answer: read.value };
    }
    case 'date': {
      if (typeof raw !== 'string') return { code: 'wrong_type' };
      if (raw === '') return NOT_ANSWERED;
      if (!isCalendarDate(raw)) return { code: 'not_a_date' };
      // Dates written YYYY-MM-DD compare as strings in calendar order.
      if (question.min !== undefined && raw < question.min) return { code: 'out_of_range' };
      if (question.max !== undefined && raw > question.max) return { code: 'out_of_range' };
      return { answer: raw };
    }
    case 'yes_no':
      return typeof raw === 'boolean' ? { answer: raw } : { code: 'wrong_type' };
    case 'single_choice': {
      if (typeof raw !== 'string') return { code: 'wrong_type' };
      if (raw === '') return NOT_ANSWERED;
      if (!question.options.some((option) => option.key === raw)) return { code: 'unknown_option' };
      return { answer: raw };
    }
    case 'multiple_choice': {
      if (!Array.isArray(raw)) return { code: 'wrong_type' };
      const values: unknown[] = raw;
      if (values.length === 0) return NOT_ANSWERED;
      const chosen = new Set<string>();
      for (const value of values) {
        if (typeof value !== 'string' || chosen.has(value)) return { code: 'wrong_type' };
        chosen.add(value);
      }
      const known = new Set(question.options.map((option) => option.key));
      for (const value of chosen) {
        if (!known.has(value)) return { code: 'unknown_option' };
      }
      if (question.minSelected !== undefined && chosen.size < question.minSelected) {
        return { code: 'too_few' };
      }
      if (question.maxSelected !== undefined && chosen.size > question.maxSelected) {
        return { code: 'too_many' };
      }
      return {
        answer: question.options
          .filter((option) => chosen.has(option.key))
          .map((option) => option.key),
      };
    }
    case 'file': {
      if (typeof raw !== 'string') return { code: 'wrong_type' };
      if (raw === '') return NOT_ANSWERED;
      return UUID_FORM.test(raw) ? { answer: raw } : { code: 'not_a_file' };
    }
  }
}

/** One field's check and, when it passes, its normalised answer (`undefined` when not answered). */
function checkField(
  question: Question,
  raw: unknown,
  mode: Mode,
): { error: AnswerError } | { answer: Answer | undefined } {
  const checked = check(question, raw);
  if ('code' in checked) return { error: { key: question.key, code: checked.code } };
  if (checked.answer === undefined && mode === 'submit' && question.required) {
    return { error: { key: question.key, code: 'required' } };
  }
  return { answer: checked.answer };
}

/**
 * The check of one field, as the browser runs it on leaving a field and the server runs it for each
 * question. `undefined` and `null` are "not answered"; a required question not answered gives `required`
 * in `submit` mode and nothing in `draft` mode.
 */
export function validateAnswer(question: Question, raw: unknown, mode: Mode): AnswerError | null {
  const result = checkField(question, raw, mode);
  return 'error' in result ? result.error : null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** The parameters of an issue of `answersSchema`, from which `validateAnswers` reads its answer error. */
function issueParams(key: string, code: AnswerErrorCode): Record<string, string> {
  return { key, code };
}

/**
 * The Zod schema of an answer set for `definition` in `mode`. Its output holds the normalised answers of
 * the questions answered, in the order of the questions. Each refusal is one custom issue whose `params`
 * hold the question's key (`''` for the whole input) and the answer error code, and whose message is the
 * code: an issue never carries the value.
 */
export function answersSchema(definition: Definition, mode: Mode) {
  const known = new Set(definition.questions.map((question) => question.key));
  return z.unknown().transform((input, ctx): Answers => {
    if (!isPlainObject(input)) {
      ctx.addIssue({
        code: 'custom',
        path: [],
        message: 'wrong_type',
        params: issueParams('', 'wrong_type'),
      });
      return z.NEVER;
    }
    const answers: [string, Answer][] = [];
    let failed = false;
    for (const question of definition.questions) {
      const raw = Object.hasOwn(input, question.key) ? input[question.key] : undefined;
      const result = checkField(question, raw, mode);
      if ('error' in result) {
        failed = true;
        ctx.addIssue({
          code: 'custom',
          path: [question.key],
          message: result.error.code,
          params: issueParams(question.key, result.error.code),
        });
      } else if (result.answer !== undefined) {
        answers.push([question.key, result.answer]);
      }
    }
    if (Object.keys(input).some((name) => !known.has(name))) {
      failed = true;
      ctx.addIssue({
        code: 'custom',
        path: [],
        message: 'unknown_question',
        params: issueParams('', 'unknown_question'),
      });
    }
    if (failed) return z.NEVER;
    return Object.fromEntries(answers);
  });
}

function isAnswerErrorCode(value: unknown): value is AnswerErrorCode {
  return typeof value === 'string' && (ANSWER_ERROR_CODES as readonly string[]).includes(value);
}

/**
 * Checks an answer set: at most one error per question in the order of the questions, then one
 * `unknown_question` error (key `''`) however many names the definition lacks. An input that is not a plain
 * object gives `[{ key: '', code: 'wrong_type' }]`. On success the answers come back normalised, in the
 * order of the questions, the unanswered ones left out.
 */
export function validateAnswers(
  definition: Definition,
  input: unknown,
  mode: Mode,
): { ok: true; answers: Answers } | { ok: false; errors: AnswerError[] } {
  const parsed = answersSchema(definition, mode).safeParse(input);
  if (parsed.success) return { ok: true, answers: parsed.data };
  const errors = parsed.error.issues.map((issue): AnswerError => {
    const params: Record<string, unknown> = issue.code === 'custom' ? (issue.params ?? {}) : {};
    const key = params['key'];
    const code = params['code'];
    return {
      key: typeof key === 'string' ? key : '',
      code: isAnswerErrorCode(code) ? code : 'wrong_type',
    };
  });
  return { ok: false, errors };
}
