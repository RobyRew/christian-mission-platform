// A form described as data: its questions, their settings and their limits (docs/slices/P1-11.md,
// "src/definition.ts"). The browser loads this module through `validate.ts`, so it imports nothing of a
// database and nothing of `@platform/i18n` but a type.

import { z } from 'zod';
import type { Locale } from '@platform/i18n';
import {
  HINT_MAX,
  LABEL_MAX,
  LONG_TEXT_DEFAULT,
  LONG_TEXT_MAX,
  MAX_QUESTIONS,
  NUMBER_MAGNITUDE_MAX,
  OPTION_LABEL_MAX,
  OPTIONS_MAX,
  OPTIONS_MIN,
  RATING_SCALE_DEFAULT,
  RATING_SCALE_MAX,
  RATING_SCALE_MIN,
  SCHEMA_MAX_BYTES,
  SHORT_TEXT_DEFAULT,
  SHORT_TEXT_MAX,
} from './limits.ts';
import { charCount, normaliseText } from './text.ts';

export const QUESTION_TYPES = [
  'short_text',
  'long_text',
  'single_choice',
  'multiple_choice',
  'number',
  'date',
  'yes_no',
  'rating',
  'file',
] as const;

/** The kinds of definition of `form_definition.kind` (docs/plan/03-data-and-permissions.md §2). */
export const FORM_KINDS = ['application', 'survey', 'testimonial', 'travel'] as const;

/** The classes an answer can have; a question carries its own (decision 6). */
export const DATA_CLASSES = ['C2', 'C3'] as const;

export const FILE_KINDS = ['image', 'pdf'] as const;

/** A question's stable key: `q` and ten lower-case letters or digits (decisions 7 and 22). */
export const QUESTION_KEY = /^q[a-z0-9]{10}$/;

/** A choice option's stable key: `o` and ten lower-case letters or digits. */
export const OPTION_KEY = /^o[a-z0-9]{10}$/;

const DATE_FORM = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * True when `value` is written `YYYY-MM-DD` and names a day of the proleptic Gregorian calendar: a month of
 * 1 to 12 and a day that month has. Shared with `validate.ts`, which checks date answers the same way.
 */
export function isCalendarDate(value: string): boolean {
  const match = DATE_FORM.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const lengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= (lengths[month - 1] ?? 0);
}

/** The number of bytes `text` takes in UTF-8, counted without encoding it. */
function utf8Length(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        // A lone surrogate is written as U+FFFD by an encoder: three bytes.
        bytes += 3;
      }
    } else bytes += 3;
  }
  return bytes;
}

/**
 * One text of a translated value: normalised by `normaliseText`, and refused for what it refuses or for
 * being longer than `max` characters. A text blank after normalisation comes out as `undefined`; the
 * enclosing object decides whether that is allowed.
 */
function normalisedText(max: number, multiline: boolean) {
  return z.string().transform((value, ctx): string | undefined => {
    const result = normaliseText(value, multiline);
    if ('error' in result) {
      ctx.addIssue({ code: 'custom', message: result.error, params: { code: result.error } });
      return z.NEVER;
    }
    const length = charCount(result.text);
    if (length === 0) return undefined;
    if (length > max) {
      ctx.addIssue({ code: 'custom', message: 'too_long', params: { code: 'too_long' } });
      return z.NEVER;
    }
    return result.text;
  });
}

interface TranslatedText {
  en: string;
  ro?: string;
  es?: string;
}

/**
 * A text in the three languages: English required, Romanian and Spanish optional. Each goes through
 * `normaliseText`; English must be 1 to `max` characters after it, and a blank Romanian or Spanish text is
 * left out of the output (decision 23).
 */
export function translatedSchema(max: number, multiline: boolean) {
  return z
    .strictObject({
      en: normalisedText(max, multiline),
      ro: normalisedText(max, multiline).optional(),
      es: normalisedText(max, multiline).optional(),
    })
    .transform((value, ctx): TranslatedText => {
      if (value.en === undefined) {
        ctx.addIssue({ code: 'custom', path: ['en'], message: 'blank', params: { code: 'blank' } });
        return z.NEVER;
      }
      const text: TranslatedText = { en: value.en };
      if (value.ro !== undefined) text.ro = value.ro;
      if (value.es !== undefined) text.es = value.es;
      return text;
    });
}

/** Adds an issue at `path` for each item whose key an earlier item already has. */
function refuseRepeats(
  keys: readonly string[],
  ctx: z.RefinementCtx,
  path: (index: number) => (string | number)[],
): void {
  const seen = new Set<string>();
  keys.forEach((key, index) => {
    if (seen.has(key)) {
      ctx.addIssue({ code: 'custom', path: path(index), message: 'repeated' });
    }
    seen.add(key);
  });
}

const base = {
  key: z.string().regex(QUESTION_KEY),
  label: translatedSchema(LABEL_MAX, false),
  hint: translatedSchema(HINT_MAX, true).optional(),
  required: z.boolean().default(false),
  class: z.enum(DATA_CLASSES).default('C2'),
};

const optionSchema = z.strictObject({
  key: z.string().regex(OPTION_KEY),
  label: translatedSchema(OPTION_LABEL_MAX, false),
});

const optionsSchema = z
  .array(optionSchema)
  .min(OPTIONS_MIN)
  .max(OPTIONS_MAX)
  .superRefine((options, ctx) => {
    refuseRepeats(
      options.map((option) => option.key),
      ctx,
      (index) => [index, 'key'],
    );
  });

const numberBound = z.number().min(-NUMBER_MAGNITUDE_MAX).max(NUMBER_MAGNITUDE_MAX).optional();

const dateBound = z.string().refine(isCalendarDate, { error: 'not_a_date' }).optional();

const shortTextQuestion = z.strictObject({
  ...base,
  type: z.literal('short_text'),
  maxLength: z.number().int().min(1).max(SHORT_TEXT_MAX).default(SHORT_TEXT_DEFAULT),
});

const longTextQuestion = z.strictObject({
  ...base,
  type: z.literal('long_text'),
  maxLength: z.number().int().min(1).max(LONG_TEXT_MAX).default(LONG_TEXT_DEFAULT),
});

const singleChoiceQuestion = z.strictObject({
  ...base,
  type: z.literal('single_choice'),
  options: optionsSchema,
});

const multipleChoiceQuestion = z
  .strictObject({
    ...base,
    type: z.literal('multiple_choice'),
    options: optionsSchema,
    minSelected: z.number().int().min(1).optional(),
    maxSelected: z.number().int().min(1).optional(),
  })
  .superRefine((question, ctx) => {
    const count = question.options.length;
    const { minSelected, maxSelected } = question;
    if (minSelected !== undefined && minSelected > count) {
      ctx.addIssue({ code: 'custom', path: ['minSelected'], message: 'above_option_count' });
    }
    if (maxSelected !== undefined && maxSelected > count) {
      ctx.addIssue({ code: 'custom', path: ['maxSelected'], message: 'above_option_count' });
    }
    if (minSelected !== undefined && maxSelected !== undefined && minSelected > maxSelected) {
      ctx.addIssue({ code: 'custom', path: ['minSelected'], message: 'above_max_selected' });
    }
  });

const numberQuestion = z
  .strictObject({
    ...base,
    type: z.literal('number'),
    min: numberBound,
    max: numberBound,
    integer: z.boolean().default(true),
  })
  .superRefine((question, ctx) => {
    const { min, max } = question;
    if (min !== undefined && max !== undefined && min > max) {
      ctx.addIssue({ code: 'custom', path: ['min'], message: 'above_max' });
    }
    if (question.integer) {
      if (min !== undefined && !Number.isInteger(min)) {
        ctx.addIssue({ code: 'custom', path: ['min'], message: 'not_integer' });
      }
      if (max !== undefined && !Number.isInteger(max)) {
        ctx.addIssue({ code: 'custom', path: ['max'], message: 'not_integer' });
      }
    }
  });

const dateQuestion = z
  .strictObject({
    ...base,
    type: z.literal('date'),
    min: dateBound,
    max: dateBound,
  })
  .superRefine((question, ctx) => {
    const { min, max } = question;
    // Dates written YYYY-MM-DD compare as strings in calendar order.
    if (min !== undefined && max !== undefined && min > max) {
      ctx.addIssue({ code: 'custom', path: ['min'], message: 'above_max' });
    }
  });

const yesNoQuestion = z.strictObject({
  ...base,
  type: z.literal('yes_no'),
});

const ratingQuestion = z.strictObject({
  ...base,
  type: z.literal('rating'),
  scale: z.number().int().min(RATING_SCALE_MIN).max(RATING_SCALE_MAX).default(RATING_SCALE_DEFAULT),
});

const fileQuestion = z.strictObject({
  ...base,
  type: z.literal('file'),
  kinds: z
    .array(z.enum(FILE_KINDS))
    .min(1)
    .superRefine((kinds, ctx) => {
      refuseRepeats(kinds, ctx, (index) => [index]);
    }),
});

/** One question: a strict object per type, told apart by `type`. */
export const questionSchema = z.discriminatedUnion('type', [
  shortTextQuestion,
  longTextQuestion,
  singleChoiceQuestion,
  multipleChoiceQuestion,
  numberQuestion,
  dateQuestion,
  yesNoQuestion,
  ratingQuestion,
  fileQuestion,
]);

/**
 * A whole definition: 0 to `MAX_QUESTIONS` questions with distinct keys, and at most `SCHEMA_MAX_BYTES` of
 * UTF-8 in `JSON.stringify` of the parsed output (decision 20). Every object in it is strict, so an unknown
 * property anywhere is refused.
 */
export const definitionSchema = z
  .strictObject({
    questions: z.array(questionSchema).max(MAX_QUESTIONS),
  })
  .superRefine((definition, ctx) => {
    refuseRepeats(
      definition.questions.map((question) => question.key),
      ctx,
      (index) => ['questions', index, 'key'],
    );
    if (utf8Length(JSON.stringify(definition)) > SCHEMA_MAX_BYTES) {
      ctx.addIssue({ code: 'custom', path: [], message: 'too_large' });
    }
  });

export type Translated = z.output<ReturnType<typeof translatedSchema>>;
export type Question = z.output<typeof questionSchema>;
export type Definition = z.output<typeof definitionSchema>;
export type QuestionType = Question['type'];
export type QuestionOf<T extends QuestionType> = Extract<Question, { type: T }>;
export type FormKind = (typeof FORM_KINDS)[number];
export type DataClass = Question['class'];
export type FileKind = QuestionOf<'file'>['kinds'][number];

/** The text in `locale`, or the English one when that language has none. */
export function textIn(text: Translated, locale: Locale): string {
  return text[locale] ?? text.en;
}

export interface MissingTranslation {
  key: string;
  part: 'label' | 'hint' | 'option';
  /** The option's key, for `part: 'option'`. */
  option?: string;
  locale: 'ro' | 'es';
}

const TRANSLATED_LOCALES = ['ro', 'es'] as const;

/**
 * Every Romanian and Spanish text a definition lacks, for the builder's markers and SEA-05's check
 * (decision 10). In the order of the questions; within one, the label, the hint, then the options in their
 * order; within one text, Romanian before Spanish. A question without a hint gives no `hint` entry.
 */
export function missingTranslations(definition: Definition): MissingTranslation[] {
  const missing: MissingTranslation[] = [];
  for (const question of definition.questions) {
    const { key } = question;
    for (const locale of TRANSLATED_LOCALES) {
      if (question.label[locale] === undefined) missing.push({ key, part: 'label', locale });
    }
    const { hint } = question;
    if (hint !== undefined) {
      for (const locale of TRANSLATED_LOCALES) {
        if (hint[locale] === undefined) missing.push({ key, part: 'hint', locale });
      }
    }
    if (question.type === 'single_choice' || question.type === 'multiple_choice') {
      for (const option of question.options) {
        for (const locale of TRANSLATED_LOCALES) {
          if (option.label[locale] === undefined) {
            missing.push({ key, part: 'option', option: option.key, locale });
          }
        }
      }
    }
  }
  return missing;
}

const KEY_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const KEY_LENGTH = 10;
// 252 is the largest multiple of 36 a byte can hold; a byte at or above it is drawn again, so every
// character of the alphabet is equally likely.
const BYTE_LIMIT = Math.floor(256 / KEY_ALPHABET.length) * KEY_ALPHABET.length;

function cryptoRandom(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

/**
 * A new key: `prefix` and ten characters of `a-z0-9`. Each draw asks `random` for as many bytes as
 * characters are still wanted, and uses them in order; a byte of 252 or more is passed over. The prefixes:
 * `q` a question, `o` an option, `b` a page's block, `i` an item of a `rule_cards` card
 * (docs/slices/P1-07.md, decision 9).
 */
export function newKey(
  prefix: 'q' | 'o' | 'b' | 'i' = 'q',
  random: (length: number) => Uint8Array = cryptoRandom,
): string {
  let key = prefix;
  while (key.length < KEY_LENGTH + 1) {
    const bytes = random(KEY_LENGTH + 1 - key.length);
    for (const byte of bytes) {
      if (key.length === KEY_LENGTH + 1) break;
      if (byte < BYTE_LIMIT) key += KEY_ALPHABET.charAt(byte % KEY_ALPHABET.length);
    }
  }
  return key;
}
