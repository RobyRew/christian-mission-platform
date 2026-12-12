/**
 * The fields of a question as the builder's forms post them, and back (docs/slices/P1-11.md, part 2, ruling
 * 34). A field is named by its path in the question (`label.ro`, `options.2.label.es`, `maxLength`). A post
 * is flat: it is read here into the `label`, `options` and settings of an action, which
 * `builderActionSchema` then checks. What a text cannot say by itself is a fault found here: a setting that
 * is no number, a box with another value than its own, a field the question's type does not take.
 *
 * The options of a choice are rows in the order drawn. A stored one carries its key in a hidden field, a
 * place and a box that removes it; a new one has no key. A row without a key whose three texts are blank is
 * no option. A field posted twice is read by its first value, as `postedValues` of ../staff/form.ts draws it
 * again.
 */
import type { Question, QuestionType } from '@platform/forms/definition';
import { HINT_MAX, LABEL_MAX, OPTION_LABEL_MAX, OPTIONS_MAX } from '@platform/forms/limits';
import type { Locale } from '@platform/i18n';

import { FORM_MAX_BYTES } from '../../staff.ts';
import type { Values } from '../staff/form.ts';
import { LANGUAGES } from '../staff/words.ts';

/** The empty rows a choice starts with when it is added, and those at the end of a stored one. */
export const FIRST_ROWS = 4;
export const BLANK_ROWS = 2;

/**
 * The largest post the builder reads, in bytes (ruling 35): every text of a question of `OPTIONS_MAX`
 * options at its limit in the three languages, each character of a text written as at most four bytes of
 * UTF-8 and each of those as three characters (`%C4`), with the staff pages' own cap more for the names of
 * the fields and the settings.
 */
export const QUESTION_FORM_MAX_BYTES =
  (LABEL_MAX + HINT_MAX + OPTIONS_MAX * OPTION_LABEL_MAX) * LANGUAGES.length * 4 * 3 +
  FORM_MAX_BYTES;

/** The settings of each type, beside the label, the hint, `required` and `class` that every type has. */
export const SETTINGS: Readonly<Record<QuestionType, readonly string[]>> = {
  short_text: ['maxLength'],
  long_text: ['maxLength'],
  single_choice: [],
  multiple_choice: ['minSelected', 'maxSelected'],
  number: ['min', 'max', 'integer'],
  date: ['min', 'max'],
  yes_no: [],
  rating: ['scale'],
  file: ['kinds.image', 'kinds.pdf'],
};

export function isChoice(type: QuestionType): type is 'single_choice' | 'multiple_choice' {
  return type === 'single_choice' || type === 'multiple_choice';
}

/** The value of a box that is ticked; `class` alone posts the class it gives (decision 6). */
export const TICKED = 'yes';
export const SENSITIVE = 'C3';

/** A number as a field holds it: the language's decimal separator, no separator of thousands. */
function numberText(value: number, locale: Locale): string {
  return new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 20 }).format(
    value,
  );
}

interface Text {
  en: string;
  ro?: string;
  es?: string;
}

function textValues(name: string, text: Text | undefined): Record<string, string> {
  return Object.fromEntries(
    LANGUAGES.map((language) => [`${name}.${language}`, text?.[language] ?? '']),
  );
}

/** The values a stored question's form is drawn with. A box that is not ticked has no value. */
export function questionValues(question: Question, locale: Locale): Values {
  const values: Record<string, string> = {
    ...textValues('label', question.label),
    ...textValues('hint', question.hint),
  };
  if (question.required) values['required'] = TICKED;
  if (question.class === 'C3') values['class'] = SENSITIVE;
  const number = (name: string, value: number | undefined): void => {
    values[name] = value === undefined ? '' : numberText(value, locale);
  };
  switch (question.type) {
    case 'short_text':
    case 'long_text':
      number('maxLength', question.maxLength);
      break;
    case 'multiple_choice':
      number('minSelected', question.minSelected);
      number('maxSelected', question.maxSelected);
      break;
    case 'number':
      number('min', question.min);
      number('max', question.max);
      if (question.integer) values['integer'] = TICKED;
      break;
    case 'date':
      values['min'] = question.min ?? '';
      values['max'] = question.max ?? '';
      break;
    case 'rating':
      number('scale', question.scale);
      break;
    case 'file':
      for (const kind of question.kinds) values[`kinds.${kind}`] = TICKED;
      break;
    case 'single_choice':
    case 'yes_no':
      break;
  }
  if (question.type === 'single_choice' || question.type === 'multiple_choice') {
    question.options.forEach((option, index) => {
      values[`options.${String(index)}.key`] = option.key;
      values[`options.${String(index)}.place`] = String(index + 1);
      Object.assign(values, textValues(`options.${String(index)}.label`, option.label));
    });
  }
  return values;
}

/** The number of rows a stored choice of `count` options is drawn with: its own and the empty ones. */
export function rowsOf(count: number): number {
  return Math.min(OPTIONS_MAX, count + BLANK_ROWS);
}

/** What a post holds of a question, the faults found while reading it, and the row of each option read. */
export interface PostedQuestion {
  value: Record<string, unknown>;
  faults: ReadonlyMap<string, string>;
  rows: readonly number[];
}

const OPTION_FIELD = /^options\.(0|[1-9][0-9]?)\.(key|place|remove|label\.(?:en|ro|es))$/;

const NUMBER = /^-?[0-9]{1,16}(?:[.,][0-9]{1,12})?$/;

/** Reads the fields of one form, keeping each fault under the name of its field. */
class Reader {
  readonly faults = new Map<string, string>();
  readonly #form: URLSearchParams;

  constructor(form: URLSearchParams) {
    this.#form = form;
  }

  value(name: string): string {
    return this.#form.get(name) ?? '';
  }

  text(name: string): Text {
    const [en, ro, es] = LANGUAGES.map((language) => this.value(`${name}.${language}`));
    return { en: en ?? '', ro: ro ?? '', es: es ?? '' };
  }

  blank(name: string): boolean {
    return LANGUAGES.every((language) => this.value(`${name}.${language}`).trim() === '');
  }

  box(name: string, ticked: string = TICKED): boolean {
    const value = this.value(name);
    if (value !== '' && value !== ticked) this.faults.set(name, 'format');
    return value === ticked;
  }

  /** A whole number, or `null` for an empty field; another text is the fault `code`. */
  whole(name: string, code = 'whole'): number | null {
    const text = this.value(name).trim();
    if (text === '') return null;
    if (!/^[0-9]{1,6}$/.test(text)) this.faults.set(name, code);
    return Number(text);
  }

  /** A number with either decimal separator, or `null` for an empty field. */
  number(name: string): number | null {
    const text = this.value(name).trim();
    if (text === '') return null;
    if (!NUMBER.test(text)) this.faults.set(name, 'number');
    return Number(text.replace(',', '.'));
  }

  /** Refuses each field that is not one of `names`, nor of an option when the form has options. */
  only(names: readonly string[], options: (name: string) => boolean): void {
    const allowed = new Set(names);
    for (const name of this.#form.keys()) {
      if (!allowed.has(name) && !options(name)) this.faults.set(name, 'format');
    }
  }

  /** The rows of options posted, by their number in the form. */
  rows(): number[] {
    const rows = new Set<number>();
    for (const name of this.#form.keys()) {
      const match = OPTION_FIELD.exec(name);
      if (match !== null) rows.add(Number(match[1]));
    }
    return [...rows].sort((a, b) => a - b);
  }
}

const TEXT_FIELDS = (name: string): string[] => LANGUAGES.map((language) => `${name}.${language}`);

/** The fields of the second step of adding a question of `type`: its label, and the options of a choice. */
export function readNew(form: URLSearchParams, type: QuestionType): PostedQuestion {
  const reader = new Reader(form);
  reader.only(
    ['action', 'draft', 'expected', 'type', ...TEXT_FIELDS('label')],
    (name) => isChoice(type) && name.includes('.label.') && OPTION_FIELD.test(name),
  );
  const value: Record<string, unknown> = { label: reader.text('label') };
  let rows: number[] = [];
  if (isChoice(type)) {
    rows = reader.rows().filter((row) => !reader.blank(`options.${String(row)}.label`));
    value['options'] = rows.map((row) => ({ label: reader.text(`options.${String(row)}.label`) }));
  }
  return { value, faults: reader.faults, rows };
}

/**
 * The rows of a stored choice in the order their places ask for. Two rows may ask for one place, since a
 * person writes only the place that changes: the one moved up to it goes before the one that was there, and
 * the one moved down to it after. A row without a place keeps its own; a new one goes to the end.
 */
function ordered(
  rows: readonly { row: number; place: number | null; stored: boolean }[],
): number[] {
  return rows
    .map(({ row, place, stored }) => {
      const own = row + 1;
      const asked = place ?? (stored ? own : Number.POSITIVE_INFINITY);
      return { row, asked, tie: asked < own ? 0 : asked === own ? 1 : 2 };
    })
    .sort((a, b) =>
      a.asked === b.asked ? a.tie - b.tie || a.row - b.row : a.asked < b.asked ? -1 : 1,
    )
    .map(({ row }) => row);
}

/**
 * The patch of an `update` of the stored `question`. An empty setting that may be absent is `null`, which
 * removes it, and so is a hint with no text; the length of a text has to be given. The key of an option is
 * one of the question's own, so that a post can neither rename an option nor choose the key of a new one.
 */
export function readPatch(form: URLSearchParams, question: Question): PostedQuestion {
  const reader = new Reader(form);
  const { type } = question;
  reader.only(
    [
      'action',
      'draft',
      'expected',
      'key',
      ...TEXT_FIELDS('label'),
      ...TEXT_FIELDS('hint'),
      'required',
      'class',
      ...SETTINGS[type],
    ],
    (name) => isChoice(type) && OPTION_FIELD.test(name),
  );
  const value: Record<string, unknown> = {
    label: reader.text('label'),
    hint: reader.blank('hint') ? null : reader.text('hint'),
    required: reader.box('required'),
    class: reader.box('class', SENSITIVE) ? 'C3' : 'C2',
  };
  let rows: number[] = [];
  switch (question.type) {
    case 'short_text':
    case 'long_text':
      value['maxLength'] = reader.whole('maxLength');
      if (value['maxLength'] === null) reader.faults.set('maxLength', 'blank');
      break;
    case 'multiple_choice':
      value['minSelected'] = reader.whole('minSelected', 'selected');
      value['maxSelected'] = reader.whole('maxSelected', 'selected');
      break;
    case 'number':
      value['min'] = reader.number('min');
      value['max'] = reader.number('max');
      value['integer'] = reader.box('integer');
      break;
    case 'date':
      value['min'] = reader.value('min').trim() || null;
      value['max'] = reader.value('max').trim() || null;
      break;
    case 'rating':
      value['scale'] = reader.whole('scale');
      if (value['scale'] === null) reader.faults.set('scale', 'blank');
      break;
    case 'file':
      value['kinds'] = (['image', 'pdf'] as const).filter((kind) => reader.box(`kinds.${kind}`));
      break;
    case 'single_choice':
    case 'yes_no':
      break;
  }
  if (question.type === 'single_choice' || question.type === 'multiple_choice') {
    const keys = new Set(question.options.map((option) => option.key));
    const kept: { row: number; place: number | null; stored: boolean }[] = [];
    for (const row of reader.rows()) {
      const name = `options.${String(row)}`;
      const key = reader.value(`${name}.key`);
      if (key === '' && reader.blank(`${name}.label`)) continue;
      if (reader.box(`${name}.remove`)) continue;
      if (key !== '' && !keys.has(key)) reader.faults.set(`${name}.key`, 'format');
      const place = reader.whole(`${name}.place`, 'place');
      if (place === 0) reader.faults.set(`${name}.place`, 'place');
      kept.push({ row, place, stored: key !== '' });
    }
    rows = ordered(kept);
    value['options'] = rows.map((row) => {
      const key = reader.value(`options.${String(row)}.key`);
      const label = reader.text(`options.${String(row)}.label`);
      return key === '' ? { label } : { key, label };
    });
  }
  return { value, faults: reader.faults, rows };
}

/** The name in the form of a place in the question read from it: an option is named by its row. */
export function postedField(path: string, rows: readonly number[]): string {
  const match = /^options\.([0-9]+)(\..+)?$/.exec(path);
  if (match === null) return path;
  const row = rows[Number(match[1])];
  if (row === undefined) return 'options';
  return match[2] === undefined ? 'options' : `options.${String(row)}${match[2]}`;
}

/**
 * The control a fault of `field` is marked on and the summary leads to (ruling 47): the field itself, or the
 * first control of the group for a fault of a text, of the options or of the kinds of file as a whole.
 */
export function firstControl(field: string): string {
  const first: Readonly<Record<string, string>> = {
    label: 'label.en',
    hint: 'hint.en',
    options: 'options.0.label.en',
    kinds: 'kinds.image',
  };
  return first[field] ?? field;
}

/** The id of the control of a field, in the form of the question `question` (a key, or `add`). */
export function controlId(question: string, field: string): string {
  return `${question}-${firstControl(field).replaceAll('.', '-')}`;
}
