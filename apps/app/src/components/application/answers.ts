/**
 * The core answers of an application as the review and the status page list them (docs/slices/P1-12.md, part
 * 3, rulings 45 and 46): the rows of one step, each with its label and its answer in words. The rows follow
 * `FIELDS`, the list the steps are drawn from, so a field of a step is a row here under the same label.
 *
 * Every answer is given as text, which the component that draws it escapes. The pastor's and the guardian's
 * groups have no rows: `OwnView` holds no value of theirs, and the component says when each was given.
 */
import { type OwnView, storedConsents } from '@platform/apply/application';
import type { ApplicantConsent } from '@platform/apply/consents';
import type { Dependent } from '@platform/apply/core';
import { type FieldSpec, fieldsOf } from '@platform/apply/fields';
import {
  CHILD_SIZES,
  EMERGENCY_RELATIONSHIPS,
  EXPERIENCE_KINDS,
  HELP_BEFORE,
  HELP_DURING,
  isOption,
  LANGUAGES,
  OTHER,
  TRIPS_BEFORE,
  TSHIRT_FITS,
  TSHIRT_SIZES,
} from '@platform/apply/options';
import type { StepKey } from '@platform/apply/steps';
import { formatDate } from '@platform/forms/format';
import type { Answers } from '@platform/forms/validate';
import { countryNames, type Locale, type MessageKey, translator } from '@platform/i18n';

/** One answer: its label, and its text, or `undefined` when the question was not answered. */
export interface AnswerRow {
  label: string;
  text: string | undefined;
}

/** The lists of options of the core fields, under the names their words have. */
const LISTS = {
  helpDuring: HELP_DURING,
  helpBefore: HELP_BEFORE,
  tshirtSizes: TSHIRT_SIZES,
  tshirtFits: TSHIRT_FITS,
  childSizes: CHILD_SIZES,
  languages: LANGUAGES,
  experienceKinds: EXPERIENCE_KINDS,
  tripsBefore: TRIPS_BEFORE,
  emergencyRelationships: EMERGENCY_RELATIONSHIPS,
} as const satisfies Record<string, readonly string[]>;
type ListName = keyof typeof LISTS;

/** The words of an option, or the key as it is stored when its list no longer holds it. */
function optionText(locale: Locale, list: ListName, key: string): string {
  // Each option of these lists has its words under this key (part 1); only such a key is looked up.
  if (!isOption<string>(LISTS[list], key)) return key;
  return translator(locale)(`apply.option.${list}.${key}` as MessageKey);
}

/** A child in one line; one too young for a T-shirt has no size to name. */
function childText(locale: Locale, { name, age, tshirtSize: size }: Dependent): string {
  const t = translator(locale);
  if (size === undefined) return t('applicationPage.child.baby', { name, age: String(age) });
  const list = isOption(CHILD_SIZES, size) ? 'childSizes' : 'tshirtSizes';
  const words = { name, age: String(age), size: optionText(locale, list, size) };
  return t('applicationPage.child.answer', words);
}

/** A text that says something, or `undefined`. */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function yesNo(value: unknown, locale: Locale): string | undefined {
  if (typeof value !== 'boolean') return undefined;
  return translator(locale)(value ? 'forms.yes' : 'forms.no');
}

function chosen(value: unknown, list: ListName, locale: Locale): string | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  return value
    .filter((key): key is string => typeof key === 'string')
    .map((key) => optionText(locale, list, key))
    .join(', ');
}

function countryText(value: unknown, locale: Locale): string | undefined {
  const code = textOf(value);
  if (code === undefined) return undefined;
  return countryNames(locale).find((country) => country.code === code)?.name ?? code;
}

/** Whether the list under `key` holds `other`, so that its own words are asked for. */
function holdsOther(value: unknown): boolean {
  return Array.isArray(value) && value.includes(OTHER);
}

type Plain = Readonly<Record<string, unknown>>;

function plain(value: unknown): Plain {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Plain)
    : {};
}

/** The row of one field: `null` for a field that is no row of its own or that the answers leave unasked. */
function rowOf(spec: FieldSpec, own: OwnView, locale: Locale): AnswerRow | null {
  const label = translator(locale)(spec.labelKey);
  const core = own.core as Plain;
  const row = (text: string | undefined): AnswerRow => ({ label, text });
  const { name } = spec;

  if (!spec.drawnBack) return null;
  // The country of a phone's selector is read in the number, which begins with its calling code.
  if (name === 'phoneCountry' || name.endsWith('.phoneCountry')) return null;

  if (name.startsWith('medical.')) {
    const medical = plain(own.medical);
    const key = name.slice('medical.'.length);
    if (key === 'hasNeeds') return row(yesNo(medical[key], locale));
    // The three texts are asked of someone who answered yes.
    return medical['hasNeeds'] === true ? row(textOf(medical[key])) : null;
  }
  if (name === 'emergency.relationship') {
    // A key of the form's chips in words, or the person's own text as it was written.
    const who = textOf(plain(core['emergency'])['relationship']);
    return row(who === undefined ? undefined : optionText(locale, 'emergencyRelationships', who));
  }
  if (name.startsWith('emergency.')) {
    return row(textOf(plain(core['emergency'])[name.slice('emergency.'.length)]));
  }
  if (name.startsWith('consents.')) {
    const kind = name.slice('consents.'.length) as ApplicantConsent;
    return row(yesNo(storedConsents(core['consents'])[kind], locale));
  }
  if (name.startsWith('dependent.')) return null;

  const value = core[name];
  switch (name) {
    case 'birthDate': {
      const day = textOf(value);
      return row(day === undefined ? undefined : formatDate(day, locale));
    }
    case 'languages':
    case 'helpDuring':
    case 'helpBefore':
    case 'experienceKinds':
      return row(chosen(value, name, locale));
    case 'otherLanguage':
      return holdsOther(core['languages']) ? row(textOf(value)) : null;
    case 'helpDuringOther':
      return holdsOther(core['helpDuring']) ? row(textOf(value)) : null;
    case 'helpBeforeOther':
      return holdsOther(core['helpBefore']) ? row(textOf(value)) : null;
    case 'tripsBefore': {
      const key = textOf(value);
      return row(key === undefined ? undefined : optionText(locale, name, key));
    }
    case 'tshirtSize':
    case 'tshirtFit': {
      const key = textOf(value);
      const list = name === 'tshirtSize' ? 'tshirtSizes' : 'tshirtFits';
      return row(key === undefined ? undefined : optionText(locale, list, key));
    }
    case 'country':
      return row(countryText(value, locale));
    case 'hasDependents':
      return row(yesNo(value, locale));
    default:
      return row(textOf(value));
  }
}

/**
 * The rows of a step, in the order of the form. `email` is the account's verified address, the first row of
 * the contact details, where the step draws it locked; each child travelling is a row after the question.
 */
export function rowsOf(
  step: StepKey,
  own: OwnView,
  email: string | undefined,
  locale: Locale,
): AnswerRow[] {
  const t = translator(locale);
  const rows = fieldsOf(step)
    .map((spec) => rowOf(spec, own, locale))
    .filter((row) => row !== null);
  if (step === 'contact') rows.unshift({ label: t('apply.field.email.label'), text: email });
  if (step === 'dependents') {
    own.dependents.forEach((child, index) => {
      rows.push({
        label: t('applicationPage.child', { number: String(index + 1) }),
        text: childText(locale, child),
      });
    });
  }
  return rows;
}

/**
 * The answers to the season's questions for `AnswerList`: those kept with the application and the sensitive
 * ones the read opened, under the questions' keys.
 */
export function seasonAnswers(own: OwnView): Answers {
  const answers: Answers = { ...own.extra };
  for (const [key, value] of Object.entries(own.sensitive)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      answers[key] = value;
    } else if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
      answers[key] = value;
    }
  }
  return answers;
}
