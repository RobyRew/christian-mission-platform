/**
 * What the forms of the tasks post (docs/slices/P3-05.md), read into typed values or refused with
 * `TaskError('invalid')` naming the fields at fault. A text is normalised as every form of the platform
 * normalises it (`@platform/forms/text`); the limits are those of 0045_tasks.sql.
 */
import { isId } from '@platform/core/access/scopes';
import { charCount, normaliseText } from '@platform/forms/text';

import { TaskError } from './errors.ts';

export const TASK_STATES = ['todo', 'doing', 'done'] as const;

export type TaskState = (typeof TASK_STATES)[number];

export function isTaskState(value: unknown): value is TaskState {
  return typeof value === 'string' && (TASK_STATES as readonly string[]).includes(value);
}

/** The longest title, description and checklist item, in code points. */
export const TITLE_MOST = 200;
export const DESCRIPTION_MOST = 4000;
export const LABEL_MOST = 200;

function typed(
  value: unknown,
  options: { most: number; required: boolean; multiline: boolean },
): string | null | undefined {
  const normalised = normaliseText(typeof value === 'string' ? value : '', options.multiline);
  if ('error' in normalised) return undefined;
  const { text } = normalised;
  if (text === '') return options.required ? undefined : null;
  return charCount(text) > options.most ? undefined : text;
}

/** A date of the calendar written `YYYY-MM-DD`, `null` for none, `undefined` when it is no such date. */
function day(value: unknown): string | null | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(text)) return undefined;
  const parsed = new Date(`${text}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text
    ? text
    : undefined;
}

export interface TaskValues {
  title: string;
  description: string | null;
  /** `YYYY-MM-DD`, or null for a task without a due date. */
  dueOn: string | null;
}

/** The words and the due date of a task's form. */
export function readTaskValues(form: {
  title?: unknown;
  description?: unknown;
  dueOn?: unknown;
}): TaskValues {
  const title = typed(form.title, { most: TITLE_MOST, required: true, multiline: false });
  const description = typed(form.description, {
    most: DESCRIPTION_MOST,
    required: false,
    multiline: true,
  });
  const dueOn = day(form.dueOn);
  const fields = Object.entries({ title, description, dueOn })
    .filter(([, value]) => value === undefined)
    .map(([name]) => name);
  if (fields.length > 0) throw new TaskError('invalid', fields);
  return { title: title ?? '', description: description ?? null, dueOn: dueOn ?? null };
}

/** A checklist item's words, or `invalid` on `label`. */
export function readLabel(value: unknown): string {
  const label = typed(value, { most: LABEL_MOST, required: true, multiline: false });
  if (label === undefined || label === null) throw new TaskError('invalid', ['label']);
  return label;
}

/** A state from a form, or `invalid` on `state`. */
export function readState(value: unknown): TaskState {
  if (isTaskState(value)) return value;
  throw new TaskError('invalid', ['state']);
}

/** An id from a form, or `invalid` naming its field. */
export function readId(value: unknown, field: string): string {
  if (typeof value === 'string' && isId(value.toLowerCase())) return value.toLowerCase();
  throw new TaskError('invalid', [field]);
}

/** The ids a form posts under one name, each an id, none twice; `invalid` naming the field otherwise. */
export function readIds(values: readonly unknown[], field: string): string[] {
  const ids = values.map((value) => readId(value, field));
  return [...new Set(ids)];
}

/** A version a form posts back, or `invalid` on `expected`. */
export function readVersion(value: unknown): number {
  if (typeof value === 'string' && /^[1-9]\d{0,8}$/u.test(value)) return Number(value);
  throw new TaskError('invalid', ['expected']);
}
