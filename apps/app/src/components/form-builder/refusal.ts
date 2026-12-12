/**
 * What the builder answers when an action is refused (docs/slices/P1-11.md, part 2, rulings 35 and 36): the
 * page is drawn again, without a redirect, with the status of the refusal.
 *
 * - `invalid`: 422, each fault beside its field and in the summary, the values posted kept.
 * - `stale` and `not_a_draft`: 409, the page as it is now, nothing of the post kept.
 * - `archived`: 409, the season's questions are read only.
 * - `not_found`: 404. A context that may not act (the database's refusal of a privilege): 403.
 * - A form the page does not read keeps the status `readForm` gave it (400, 413 or 415), and a post that
 *   names no action of the page is 400 (../staff/refusal.ts).
 * - Anything else is logged by its name and code, never its message, and answered 500. A stored row that
 *   fails the engine's schema is one of these: no post caused it.
 */
import type { QuestionType } from '@platform/forms/definition';
import { FormError } from '@platform/forms/errors';

import { type Failure, failure, formRefusalOf, type FormStatus } from '../staff/refusal.ts';

/**
 * A fault: the key of its question (`add` for the form that adds one, empty for the form as a whole), the
 * field as the form names it, and the code of its sentence (`questions.fault.<code>`).
 */
export interface Fault {
  question: string;
  field: string;
  code: string;
}

/** Faults of a post, found by the page or named by the engine. */
export class QuestionFaults extends Error {
  readonly faults: readonly Fault[];

  constructor(faults: readonly Fault[]) {
    super('The post has faults in its fields');
    this.name = 'QuestionFaults';
    this.faults = faults;
  }
}

/** A post to the questions of an archived season, which are read only (ruling 36). */
export class ArchivedSeason extends Error {
  constructor() {
    super('The questions of an archived season are read only');
    this.name = 'ArchivedSeason';
  }
}

/** How a refused action is drawn. */
export type Refusal =
  | { kind: 'invalid'; status: 422; faults: readonly Fault[] }
  | { kind: 'stale'; status: 409 }
  | { kind: 'not_a_draft'; status: 409 }
  | { kind: 'archived'; status: 409 }
  | { kind: 'not_found'; status: 404 }
  | { kind: 'not_allowed'; status: 403 }
  | FormStatus
  | Failure;

/** The code PostgreSQL gives a statement the role or its row security does not allow. */
const INSUFFICIENT_PRIVILEGE = '42501';

/**
 * How `error`, thrown by an action or a read of the builder, is drawn. A failure that is no refusal is
 * logged here, with the id of the request and the page it happened on.
 */
export function refusalOf(error: unknown, where: { requestId: string; page: string }): Refusal {
  const form = formRefusalOf(error);
  if (form !== undefined) return form;
  if (error instanceof QuestionFaults)
    return { kind: 'invalid', status: 422, faults: error.faults };
  if (error instanceof ArchivedSeason) return { kind: 'archived', status: 409 };
  if (error instanceof FormError) {
    if (error.code === 'stale') return { kind: 'stale', status: 409 };
    if (error.code === 'not-a-draft') return { kind: 'not_a_draft', status: 409 };
    if (error.code === 'not-found') return { kind: 'not_found', status: 404 };
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === INSUFFICIENT_PRIVILEGE
  ) {
    return { kind: 'not_allowed', status: 403 };
  }
  return failure(error, 'form builder failure', where);
}

/** The faults beside the fields of one question's form, by the name of the field; the first of each. */
export function faultsOf(
  refusal: Refusal | undefined,
  question: string,
): ReadonlyMap<string, string> {
  const faults = new Map<string, string>();
  if (refusal?.kind !== 'invalid') return faults;
  for (const fault of refusal.faults) {
    if (fault.question === question && !faults.has(fault.field)) {
      faults.set(fault.field, fault.code);
    }
  }
  return faults;
}

/** The parts of a question's form from its top to its end; the settings of the types stand between. */
const FORM_ORDER = ['type', 'label', 'hint', 'options'];
const FORM_END = ['required', 'class'];
/** The controls of a pair of settings or of a group, and the parts of an option, in the order drawn. */
const PART_ORDER = [
  'en',
  'ro',
  'es',
  'label',
  'place',
  'remove',
  'min',
  'minSelected',
  'max',
  'maxSelected',
  'integer',
];

function rankOf(field: string): number[] {
  const [part = '', ...rest] = field.split('.');
  const top = FORM_ORDER.indexOf(part);
  const end = FORM_END.indexOf(part);
  const first = top >= 0 ? top : end >= 0 ? FORM_ORDER.length + 1 + end : FORM_ORDER.length;
  return [
    first,
    ...(first === FORM_ORDER.length ? [part, ...rest] : rest).map((name) =>
      /^[0-9]+$/.test(name) ? Number(name) : PART_ORDER.indexOf(name),
    ),
  ];
}

/**
 * The faults of one post in the order of the form's fields, for the summary: the engine's come after those
 * found while the fields were read, so the text at the top of a form would be named after a setting.
 */
export function inFormOrder(faults: readonly Fault[]): Fault[] {
  return [...faults].sort((a, b) => {
    const [left, right] = [rankOf(a.field), rankOf(b.field)];
    for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
      const difference = (left[index] ?? -1) - (right[index] ?? -1);
      if (difference !== 0) return difference;
    }
    return 0;
  });
}

/** What the engine says of a place it refused: Zod's code, and the engine's own word for a custom check. */
export interface Issue {
  code: string;
  message: string;
}

/** The engine's own words that have a sentence, some under the sentence of another. */
const OWN_CODES: Readonly<Record<string, string>> = {
  blank: 'blank',
  too_long: 'too_long',
  control_character: 'control_character',
  markup: 'markup',
  above_max: 'above_max',
  above_max_selected: 'above_max',
  above_option_count: 'above_option_count',
  not_integer: 'not_integer',
  not_a_date: 'date',
  too_large: 'too_large',
};

/**
 * The code of the sentence for a refused place of a question of `type`: the engine's own word where it gives
 * one, and otherwise what is wrong with that setting, told from the setting itself.
 */
export function codeOf(
  field: string,
  type: QuestionType | undefined,
  issue: Issue | undefined,
): string {
  const own = issue?.code === 'custom' ? OWN_CODES[issue.message] : undefined;
  if (own !== undefined) return own;
  switch (field) {
    case '':
      return 'too_large';
    case 'options':
      return 'option_count';
    case 'kinds':
      return 'kinds';
    case 'min':
    case 'max':
      return type === 'date' ? 'date' : 'out_of_range';
    case 'minSelected':
    case 'maxSelected':
      return 'selected';
    case 'maxLength':
    case 'scale':
      return 'out_of_range';
    default:
      return issue === undefined ? 'invalid' : 'format';
  }
}
