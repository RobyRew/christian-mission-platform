/**
 * The builder's changes to a list of questions (docs/slices/P1-11.md), as pure functions: the page of part 2
 * reads a draft, applies one posted action here, and saves what comes back with `saveDraft`.
 *
 * Every function returns a new array and leaves the one it was given as it was. Each result is checked
 * whole with `definitionSchema` and given back as its output (defaults filled, texts normalised), so a list
 * the builder hands on is one the store accepts. A question's type and key never change (decisions 7 and
 * 8): a type is changed by removing the question and adding another, which gets a new key.
 */
import { z } from 'zod';

import {
  DATA_CLASSES,
  definitionSchema,
  FILE_KINDS,
  isCalendarDate,
  newKey,
  OPTION_KEY,
  QUESTION_KEY,
  QUESTION_TYPES,
  translatedSchema,
  type Question,
  type QuestionType,
  type Translated,
} from './definition.ts';
import { FormError } from './errors.ts';
import {
  HINT_MAX,
  LABEL_MAX,
  LONG_TEXT_DEFAULT,
  LONG_TEXT_MAX,
  NUMBER_MAGNITUDE_MAX,
  OPTION_LABEL_MAX,
  OPTIONS_MAX,
  OPTIONS_MIN,
  RATING_SCALE_DEFAULT,
  RATING_SCALE_MAX,
  RATING_SCALE_MIN,
  SHORT_TEXT_DEFAULT,
} from './limits.ts';

export interface NewQuestion {
  type: QuestionType;
  key: string;
  label: Translated;
  options?: { key: string; label: Translated }[];
}

/** The places a list failed at, such as `questions.2.label.en`; names and positions only, never a value. */
function pathsOf(error: z.ZodError): string[] {
  const paths = error.issues.map((issue) => issue.path.map(String).join('.'));
  return [...new Set(paths)];
}

/** The list as `definitionSchema` gives it back, or `invalid` with the places that failed. */
function checked(questions: readonly unknown[]): Question[] {
  const result = definitionSchema.safeParse({ questions });
  if (!result.success) throw new FormError('invalid', pathsOf(result.error));
  return result.data.questions;
}

function indexOf(questions: readonly Question[], key: string): number {
  const index = questions.findIndex((question) => question.key === key);
  if (index === -1) throw new FormError('not-found');
  return index;
}

/** The settings a new question of a type starts with. */
function defaultsOf(type: QuestionType): Record<string, unknown> {
  switch (type) {
    case 'short_text':
      return { maxLength: SHORT_TEXT_DEFAULT };
    case 'long_text':
      return { maxLength: LONG_TEXT_DEFAULT };
    case 'number':
      return { integer: true };
    case 'rating':
      return { scale: RATING_SCALE_DEFAULT };
    case 'file':
      return { kinds: ['image', 'pdf'] };
    case 'single_choice':
    case 'multiple_choice':
    case 'date':
    case 'yes_no':
      return {};
  }
}

/**
 * Appends a question. A choice question needs its options, and one posted without them is refused by the
 * check of the whole list (`invalid`, at `questions.<n>.options`); options given for another type are
 * passed over.
 */
export function addQuestion(questions: Question[], input: NewQuestion): Question[] {
  const choice = input.type === 'single_choice' || input.type === 'multiple_choice';
  const question: Record<string, unknown> = {
    key: input.key,
    type: input.type,
    label: input.label,
    required: false,
    class: 'C2',
    ...defaultsOf(input.type),
  };
  if (choice && input.options !== undefined) {
    question['options'] = input.options.map((option) => ({ key: option.key, label: option.label }));
  }
  return checked([...questions, question]);
}

/**
 * Merges a patch into a question. A property of the patch replaces the question's own whole (`options`,
 * `label` and `hint` included); one set to `null` or `undefined` is taken away, so that an optional setting
 * is removed and one with a default goes back to it.
 */
export function updateQuestion(
  questions: Question[],
  key: string,
  patch: Record<string, unknown>,
): Question[] {
  const index = indexOf(questions, key);
  const current = questions[index];
  if (current === undefined) throw new FormError('not-found');
  if ('type' in patch && patch['type'] !== current.type) throw new FormError('type-change');
  if ('key' in patch && patch['key'] !== current.key) throw new FormError('key-change');
  const removed = new Set(
    Object.entries(patch)
      .filter(([, value]) => value === null || value === undefined)
      .map(([name]) => name),
  );
  const merged = Object.fromEntries(
    Object.entries({ ...current, ...patch }).filter(([name]) => !removed.has(name)),
  );
  const next: unknown[] = [...questions];
  next[index] = merged;
  return checked(next);
}

/** Moves a question by one place; the first moved up and the last moved down stay where they are. */
export function moveQuestion(
  questions: Question[],
  key: string,
  direction: 'up' | 'down',
): Question[] {
  const index = indexOf(questions, key);
  const target = direction === 'up' ? index - 1 : index + 1;
  const next = [...questions];
  const moving = next[index];
  const other = next[target];
  if (moving !== undefined && other !== undefined) {
    next[target] = moving;
    next[index] = other;
  }
  return checked(next);
}

export function removeQuestion(questions: Question[], key: string): Question[] {
  const index = indexOf(questions, key);
  return checked(questions.filter((_, position) => position !== index));
}

/** The id of a draft, as the store reads it: 8-4-4-4-12 hexadecimal digits. */
const DRAFT_ID = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

const questionKey = z.string().regex(QUESTION_KEY);

/** A bound of a number (finite, within `NUMBER_MAGNITUDE_MAX`) or of a date (`YYYY-MM-DD` that exists). */
const bound = z.union([
  z.number().min(-NUMBER_MAGNITUDE_MAX).max(NUMBER_MAGNITUDE_MAX),
  z.string().refine(isCalendarDate),
]);

/**
 * The patch of an `update`: the settings a question can have, each optional and each within its own bound,
 * so that an unknown property or a text over its limit is refused before the question is looked for. A
 * setting that can be absent (`hint`, `minSelected`, `maxSelected`, `min`, `max`) takes `null`, which
 * removes it. An option posted without a key is a new one and gets a key when the action is applied. Which
 * settings a question of a type takes, and how they agree with each other (`min` ≤ `max`, a short text's
 * `maxLength` within `SHORT_TEXT_MAX`), `definitionSchema` checks on the whole list.
 */
const patchSchema = z.strictObject({
  label: translatedSchema(LABEL_MAX, false).optional(),
  hint: translatedSchema(HINT_MAX, true).nullable().optional(),
  required: z.boolean().optional(),
  class: z.enum(DATA_CLASSES).optional(),
  maxLength: z.number().int().min(1).max(LONG_TEXT_MAX).optional(),
  options: z
    .array(
      z.strictObject({
        key: z.string().regex(OPTION_KEY).optional(),
        label: translatedSchema(OPTION_LABEL_MAX, false),
      }),
    )
    .min(OPTIONS_MIN)
    .max(OPTIONS_MAX)
    .optional(),
  minSelected: z.number().int().min(1).max(OPTIONS_MAX).nullable().optional(),
  maxSelected: z.number().int().min(1).max(OPTIONS_MAX).nullable().optional(),
  min: bound.nullable().optional(),
  max: bound.nullable().optional(),
  integer: z.boolean().optional(),
  scale: z.number().int().min(RATING_SCALE_MIN).max(RATING_SCALE_MAX).optional(),
  kinds: z.array(z.enum(FILE_KINDS)).min(1).max(FILE_KINDS.length).optional(),
});

/**
 * One posted action of the builder. On `add` the server makes the keys, of the question and of its
 * options; a posted key is an unknown property and is refused. The texts are held to the limits of
 * `limits.ts` here, and the whole list again by `definitionSchema` when the action is applied.
 */
export const builderActionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('open-draft') }),
  z.strictObject({
    action: z.literal('add'),
    draft: DRAFT_ID,
    type: z.enum(QUESTION_TYPES),
    label: translatedSchema(LABEL_MAX, false),
    options: z
      .array(z.strictObject({ label: translatedSchema(OPTION_LABEL_MAX, false) }))
      .max(OPTIONS_MAX)
      .optional(),
  }),
  z.strictObject({
    action: z.literal('update'),
    draft: DRAFT_ID,
    key: questionKey,
    patch: patchSchema,
  }),
  z.strictObject({
    action: z.literal('move'),
    draft: DRAFT_ID,
    key: questionKey,
    direction: z.enum(['up', 'down']),
  }),
  z.strictObject({ action: z.literal('remove'), draft: DRAFT_ID, key: questionKey }),
  z.strictObject({ action: z.literal('discard'), draft: DRAFT_ID }),
  z.strictObject({ action: z.literal('publish'), draft: DRAFT_ID }),
]);

export type BuilderAction = z.infer<typeof builderActionSchema>;

/**
 * The options of a patch, each new one (posted without a key) given a key of its own. An option posted with
 * a key keeps it, so answers stored under it still match (decision 7).
 */
function withOptionKeys(
  patch: Record<string, unknown>,
  keys: (prefix: 'q' | 'o') => string,
): Record<string, unknown> {
  const options = patch['options'];
  if (!Array.isArray(options)) return patch;
  return {
    ...patch,
    options: options.map((option: unknown) => {
      if (typeof option !== 'object' || option === null || Array.isArray(option)) return option;
      return 'key' in option ? option : { ...option, key: keys('o') };
    }),
  };
}

/**
 * Applies `add`, `update`, `move` or `remove` to a list. The other actions change no question; the list
 * comes back as given, in a new array.
 */
export function applyAction(
  questions: Question[],
  action: BuilderAction,
  keys: (prefix: 'q' | 'o') => string = newKey,
): Question[] {
  switch (action.action) {
    case 'add': {
      const input: NewQuestion = { type: action.type, key: keys('q'), label: action.label };
      if (action.options !== undefined) {
        input.options = action.options.map((option) => ({ key: keys('o'), label: option.label }));
      }
      return addQuestion(questions, input);
    }
    case 'update':
      return updateQuestion(questions, action.key, withOptionKeys(action.patch, keys));
    case 'move':
      return moveQuestion(questions, action.key, action.direction);
    case 'remove':
      return removeQuestion(questions, action.key);
    case 'open-draft':
    case 'discard':
    case 'publish':
      return [...questions];
  }
}
