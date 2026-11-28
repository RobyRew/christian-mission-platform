/**
 * Builders for the tests of definitions and answers (docs/slices/P1-11.md). The `raw` builders give what an
 * author would post, with only the settings a type needs, so a test sees the defaults the schema adds.
 */
import { definitionSchema } from '../../src/definition.ts';
import type { Definition, Question } from '../../src/definition.ts';

export type Raw = Record<string, unknown>;

function suffix(n: number): string {
  return n.toString(36).padStart(10, '0');
}

/** A question key of the form `q` and ten of a-z0-9, one for each number. */
export function questionKey(n: number): string {
  return `q${suffix(n)}`;
}

/** An option key of the form `o` and ten of a-z0-9, one for each number. */
export function optionKey(n: number): string {
  return `o${suffix(n)}`;
}

/** A translated text with English and whatever else is given. */
export function text(en: string, more: Raw = {}): Raw {
  return { en, ...more };
}

/** `count` options with the keys `optionKey(first)` onward. */
export function options(count: number, first = 1): Raw[] {
  return Array.from({ length: count }, (_, i) => ({
    key: optionKey(first + i),
    label: text(`Option ${first + i}`),
  }));
}

export function shortText(n = 1, over: Raw = {}): Raw {
  return { key: questionKey(n), type: 'short_text', label: text(`Question ${n}`), ...over };
}

export function longText(n = 1, over: Raw = {}): Raw {
  return { key: questionKey(n), type: 'long_text', label: text(`Question ${n}`), ...over };
}

export function singleChoice(n = 1, over: Raw = {}): Raw {
  return {
    key: questionKey(n),
    type: 'single_choice',
    label: text(`Question ${n}`),
    options: options(3),
    ...over,
  };
}

export function multipleChoice(n = 1, over: Raw = {}): Raw {
  return {
    key: questionKey(n),
    type: 'multiple_choice',
    label: text(`Question ${n}`),
    options: options(5),
    ...over,
  };
}

export function numberQuestion(n = 1, over: Raw = {}): Raw {
  return { key: questionKey(n), type: 'number', label: text(`Question ${n}`), ...over };
}

export function dateQuestion(n = 1, over: Raw = {}): Raw {
  return { key: questionKey(n), type: 'date', label: text(`Question ${n}`), ...over };
}

export function yesNo(n = 1, over: Raw = {}): Raw {
  return { key: questionKey(n), type: 'yes_no', label: text(`Question ${n}`), ...over };
}

export function rating(n = 1, over: Raw = {}): Raw {
  return { key: questionKey(n), type: 'rating', label: text(`Question ${n}`), ...over };
}

export function fileQuestion(n = 1, over: Raw = {}): Raw {
  return {
    key: questionKey(n),
    type: 'file',
    label: text(`Question ${n}`),
    kinds: ['image', 'pdf'],
    ...over,
  };
}

/** One valid question of each of the nine types, keys numbered from `first`. */
export function allTypes(first = 1): Raw[] {
  return [
    shortText(first),
    longText(first + 1),
    singleChoice(first + 2),
    multipleChoice(first + 3),
    numberQuestion(first + 4),
    dateQuestion(first + 5),
    yesNo(first + 6),
    rating(first + 7),
    fileQuestion(first + 8),
  ];
}

export function rawDefinition(...questions: Raw[]): Raw {
  return { questions };
}

/** The parsed definition; throws when the schema refuses it. */
export function parseDefinition(raw: unknown): Definition {
  return definitionSchema.parse(raw);
}

/** A definition of one question, with the parsed question and its key. */
export function single(raw: Raw): { definition: Definition; question: Question; key: string } {
  const definition = parseDefinition(rawDefinition(raw));
  const question = definition.questions[0];
  if (question === undefined) {
    throw new Error('the definition of one question holds no question');
  }
  return { definition, question, key: question.key };
}

export function parseQuestion(raw: Raw): Question {
  return single(raw).question;
}

/** A well-formed file id. */
export const FILE_ID = '0b9f3f1e-5d2a-4c3b-8a7e-1f2d3c4b5a69';
