/**
 * The words of a step (docs/slices/P1-12.md, decision 8): the options of each list, the sentence of each
 * fault, the ids that tie a field to its purpose, its message and the summary, and an answer as a person
 * reads it. Pure: the components call it with the page's translator.
 */
import type { FieldError } from '@platform/apply/core';
import { type FieldSpec, fieldSpec, fieldsOf } from '@platform/apply/fields';
import {
  CHILD_SIZES,
  GUARDIAN_LOCALES,
  HELP_BEFORE,
  HELP_DURING,
  LANGUAGES,
  TSHIRT_FITS,
  TSHIRT_SIZES,
} from '@platform/apply/options';
import type { StepKey } from '@platform/apply/steps';
import { type Definition, type Question, textIn } from '@platform/forms/definition';
import { formatAnswer, formatDate } from '@platform/forms/format';
import {
  type Answer,
  type AnswerError,
  type AnswerErrorCode,
  validateAnswer,
} from '@platform/forms/validate';
import { countryNames, type Locale, type MessageKey, type Translate } from '@platform/i18n';
import { callingCode } from '@platform/i18n/countries';

import { partId } from '../apply-file/notice.ts';

import { QUESTION_PREFIX, rowName, ROWS, type Values } from './posted.ts';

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

/** The choices of a field of `FIELDS` drawn as a list, radios or boxes; none for a field that is typed. */
export function choicesOf(name: string, locale: Locale, t: Translate): Choice[] {
  switch (name) {
    case 'languages':
      return listed(t, LANGUAGES, (key) => `apply.option.languages.${key}`);
    case 'guardian.locale':
      return listed(t, GUARDIAN_LOCALES, (key) => `apply.option.languages.${key}`);
    case 'tshirtSize':
      return listed(t, TSHIRT_SIZES, (key) => `apply.option.tshirtSizes.${key}`);
    case 'tshirtFit':
      return listed(t, TSHIRT_FITS, (key) => `apply.option.tshirtFits.${key}`);
    case 'dependent.tshirtSize':
      return listed(t, CHILD_SIZES, (key) => `apply.option.childSizes.${key}`);
    case 'helpDuring':
      return listed(t, HELP_DURING, (key) => `apply.option.helpDuring.${key}`);
    case 'helpBefore':
      return listed(t, HELP_BEFORE, (key) => `apply.option.helpBefore.${key}`);
    case 'country':
      return countryNames(locale).map(({ code, name: label }) => ({ value: code, label }));
    case 'phoneCountry':
    case 'pastor.phoneCountry':
    case 'emergency.phoneCountry':
    case 'guardian.phoneCountry':
      return countryNames(locale).map(({ code, name: label }) => ({
        value: code,
        label: `${label} (+${callingCode(code) ?? ''})`,
      }));
    case 'medical.hasNeeds':
    case 'hasDependents':
    case 'consents.photo':
      return [
        { value: 'yes', label: t('forms.yes') },
        { value: 'no', label: t('forms.no') },
      ];
    default:
      return [];
  }
}

/** The ids of a field: its control, the line of its purpose, its message. */
export function fieldIds(name: string): { id: string; purpose: string; error: string } {
  const id = `apply-${name.replaceAll('.', '-')}`;
  return { id, purpose: `${id}-purpose`, error: `${id}-error` };
}

/** The fields sending does not ask for, beside the ones of which one of two is enough. */
const NOT_REQUIRED: ReadonlySet<string> = new Set([
  'postalAddress',
  'serveWith',
  'preferredLocation',
  'medical.needs',
  'medical.allergies',
  'medical.diet',
  'pastor.phone',
  'pastor.email',
  'guardian.phone',
  'guardian.email',
]);

export function isRequired(spec: FieldSpec): boolean {
  return !NOT_REQUIRED.has(spec.name);
}

// ---------------------------------------------------------------------------------------------------------
// Faults
// ---------------------------------------------------------------------------------------------------------

/** The faults of a step as it draws them, and the first of them, which takes the focus. */
export interface Faults {
  byName: ReadonlyMap<string, FieldError>;
  /** A field of the step, by its posted name; none when the faults are of no field it draws. */
  first: string | undefined;
  /** Whether a fault is of a field the step does not have: the form was changed, or is an old one. */
  unknown: boolean;
}

/** The name of the group of rows, which a fault of their number is under. */
const CHILDREN = 'dependents';

/** The names of the fields `step` draws, in the order it draws them. */
export function namesOf(step: StepKey): string[] {
  return fieldsOf(step).flatMap((spec) =>
    spec.name.startsWith('dependent.')
      ? ROWS.map((row) => rowName(row, spec.name.slice('dependent.'.length)))
      : [spec.name],
  );
}

/** A row's fields stand together, so the rows' names are put in the order of the rows. */
function drawnOrder(step: StepKey): string[] {
  const names = namesOf(step);
  if (step !== 'dependents') return names;
  const rows = ROWS.flatMap((row) => names.filter((name) => name.startsWith(rowName(row, ''))));
  return ['hasDependents', CHILDREN, ...rows];
}

export function faultsOf(step: StepKey, errors: readonly FieldError[]): Faults {
  const names = drawnOrder(step);
  const byName = new Map<string, FieldError>();
  for (const name of names) {
    const error = errors.find((each) => each.field === name);
    if (error !== undefined) byName.set(name, error);
  }
  return {
    byName,
    first: byName.keys().next().value,
    unknown: errors.some((error) => !byName.has(error.field)),
  };
}

/** The label of a field by its posted name. */
export function labelOf(name: string, t: Translate): string {
  const spec = fieldSpec(name);
  if (spec === undefined) return t('apply.step.dependents');
  const row = /^dependents\.([0-9]+)\./.exec(name)?.[1];
  return row === undefined
    ? t(spec.labelKey)
    : t('applyPage.child.field', { number: String(Number(row) + 1), field: t(spec.labelKey) });
}

/** The sentence of a fault, in words that say what to do with that field. */
export function faultText(error: FieldError, t: Translate): string {
  const { field, code } = error;
  if (code === 'too_few' && field === CHILDREN) return t('applyPage.fault.children');
  if (code === 'required') {
    if (field === 'consents.privacy' || field === 'consents.conduct')
      return t('applyPage.fault.tick');
    if (field === 'pastor.phone' || field === 'guardian.phone') return t('applyPage.fault.either');
    if (field === 'medical.needs') return t('applyPage.fault.medical');
    if (/(?:^|\.)phoneCountry$/.test(field)) return t('applyPage.fault.phoneCountry');
    const input = fieldSpec(field)?.input;
    if (input === 'radio' || input === 'select' || input === 'checkbox') {
      return t('apply.error.unknown_option');
    }
  }
  // A date and an age out of their range are answered with the range.
  if (field === 'birthDate' && code === 'out_of_range') return t('applyPage.fault.birthDate');
  if (
    /^dependents\.[0-9]+\.age$/.test(field) &&
    (code === 'out_of_range' || code === 'wrong_type')
  ) {
    return t('applyPage.fault.age');
  }
  return t(`apply.error.${code}`);
}

/** The faults of the season's questions as the form engine's components take them. */
export function answerFaults(
  definition: Definition,
  errors: readonly FieldError[],
  answers: Readonly<Record<string, unknown>>,
  mode: 'draft' | 'submit',
): AnswerError[] {
  const faults: AnswerError[] = [];
  for (const { field, code } of errors) {
    const question = definition.questions.find((each) => each.key === field);
    // The save names a fault in the codes of the core fields, fewer than the engine's: the engine is asked
    // again for its own, so that its sentence names what is wrong with a number.
    const own = question === undefined ? null : validateAnswer(question, answers[field], mode);
    if (own !== null) faults.push(own);
    else if (question !== undefined && code in ANSWER_CODES) {
      faults.push({ key: field, code: code as AnswerErrorCode });
    } else faults.push({ key: '', code: 'unknown_question' });
  }
  return faults;
}

/** The codes of a save's fault that the engine has words for under the same name. */
const ANSWER_CODES: Readonly<Partial<Record<AnswerErrorCode, true>>> = {
  required: true,
  too_long: true,
  control_character: true,
  markup: true,
  not_a_date: true,
  out_of_range: true,
  unknown_option: true,
  too_few: true,
  too_many: true,
  wrong_type: true,
};

/** The id of the first control of a question, which the summary's link leads to. */
export function questionId(question: Question): string {
  const id = `${QUESTION_PREFIX}${question.key}`.replaceAll('.', '-');
  switch (question.type) {
    case 'yes_no':
      return `${id}-yes`;
    case 'rating':
      return `${id}-1`;
    case 'single_choice':
    case 'multiple_choice':
      return `${id}-${question.options[0]?.key ?? ''}`;
    case 'file':
      return partId(question.key);
    default:
      return id;
  }
}

// ---------------------------------------------------------------------------------------------------------
// What was typed, in words
// ---------------------------------------------------------------------------------------------------------

/** One answer as a person reads it: its label and its value. */
export interface Line {
  label: string;
  value: string;
}

/**
 * A phone of digits and separators as its digits without the trunk's 0, the form it is drawn back in; any
 * other text as it is.
 */
function plain(value: string, input: FieldSpec['input']): string {
  return input === 'tel' && /^[\d\s().-]*$/.test(value)
    ? value.replace(/\D/g, '').replace(/^0/, '')
    : value;
}

/**
 * What was typed into a step that another device has saved since, where it differs from what is saved now:
 * the fields hold what is saved, and these lines are what the person copies from.
 */
export function typedLines(
  step: StepKey,
  typed: Values,
  saved: Values,
  locale: Locale,
  t: Translate,
): Line[] {
  const lines: Line[] = [];
  for (const name of namesOf(step)) {
    const spec = fieldSpec(name);
    const values = (typed.get(name) ?? []).filter((value) => value.trim() !== '');
    if (spec === undefined || values.length === 0) continue;
    const kept = saved.get(name) ?? [];
    const same = values.every(
      (value, index) => plain(value, spec.input) === plain(kept[index] ?? '', spec.input),
    );
    if (same && values.length === kept.length) continue;
    const choices = choicesOf(spec.name, locale, t);
    const words = values.map((value) => {
      if (spec.input === 'date') return formatDate(value, locale);
      if (name.startsWith('consents.') && spec.input === 'checkbox') return t('forms.yes');
      return choices.find((choice) => choice.value === value)?.label ?? value;
    });
    lines.push({ label: labelOf(name, t), value: words.join(', ') });
  }
  return lines;
}

/** A posted answer out of form, as it was typed. */
function asTyped(answer: unknown): string {
  const texts = (Array.isArray(answer) ? answer : [answer]).map((each) =>
    typeof each === 'string' || typeof each === 'number' ? String(each) : '',
  );
  return texts.filter((text) => text.trim() !== '').join(', ');
}

/**
 * The same for the season's questions: the answers that differ from the ones saved, one out of form as it was
 * typed, since nothing else on the page holds it (ruling 73).
 */
export function typedAnswers(
  definition: Definition,
  typed: Readonly<Record<string, unknown>>,
  saved: Readonly<Record<string, unknown>>,
  locale: Locale,
): Line[] {
  const lines: Line[] = [];
  for (const question of definition.questions) {
    const answer = typed[question.key];
    if (answer === undefined || answer === '' || question.type === 'file') continue;
    if (Array.isArray(answer) && answer.length === 0) continue;
    const inForm = validateAnswer(question, answer, 'draft') === null;
    const value = inForm ? formatAnswer(question, answer as Answer, locale) : asTyped(answer);
    if (value.trim() === '') continue;
    // A number is posted as text and kept as a number, so the two are compared as they are written out.
    const kept = saved[question.key];
    if (kept !== undefined && formatAnswer(question, kept as Answer, locale) === value) continue;
    lines.push({ label: textIn(question.label, locale), value });
  }
  return lines;
}
