/**
 * Helpers of the form tests: definitions built as objects (past the checks, so a test can also build what the
 * checks would refuse), thrown errors read as values, and the database side of the store's integration tests
 * (docs/slices/P1-11.md).
 */
import { randomBytes } from 'node:crypto';

import { expect } from 'vitest';

import { withClient, type Client } from '../../../db/src/client.ts';
import type { MigratedDatabase } from '../../../db/test/support/database.ts';
import type {
  Definition,
  FormKind,
  Question,
  QuestionOf,
  QuestionType,
  Translated,
} from '../../src/definition.ts';
import { FormError, type FormErrorCode } from '../../src/errors.ts';

/** A translated text: English, and the other languages when given. */
export function text(en: string, others: { ro?: string; es?: string } = {}): Translated {
  return { en, ...others };
}

/** A question key of the form `q` and ten of `a-z0-9`, made from a number. */
export function questionKey(n: number): string {
  return `q${n.toString(36).padStart(10, '0')}`;
}

/** An option key of the form `o` and ten of `a-z0-9`, made from a number. */
export function optionKey(n: number): string {
  return `o${n.toString(36).padStart(10, '0')}`;
}

/** `count` options with English, Romanian and Spanish labels, keys `optionKey(1)` upwards. */
export function options(count: number): { key: string; label: Translated }[] {
  return Array.from({ length: count }, (_, index) => ({
    key: optionKey(index + 1),
    label: text(`Option ${index + 1}`, { ro: `Opțiunea ${index + 1}`, es: `Opción ${index + 1}` }),
  }));
}

type Extra<T extends QuestionType> = Partial<Omit<QuestionOf<T>, 'type' | 'key'>>;

function base(n: number): { key: string; label: Translated; required: false; class: 'C2' } {
  return {
    key: questionKey(n),
    label: text(`Question ${n}`, { ro: `Întrebarea ${n}`, es: `Pregunta ${n}` }),
    required: false,
    class: 'C2',
  };
}

export function shortText(n: number, extra: Extra<'short_text'> = {}): QuestionOf<'short_text'> {
  return { ...base(n), type: 'short_text', maxLength: 100, ...extra };
}

export function longText(n: number, extra: Extra<'long_text'> = {}): QuestionOf<'long_text'> {
  return { ...base(n), type: 'long_text', maxLength: 2000, ...extra };
}

export function singleChoice(
  n: number,
  extra: Extra<'single_choice'> = {},
): QuestionOf<'single_choice'> {
  return { ...base(n), type: 'single_choice', options: options(3), ...extra };
}

export function multipleChoice(
  n: number,
  extra: Extra<'multiple_choice'> = {},
): QuestionOf<'multiple_choice'> {
  return { ...base(n), type: 'multiple_choice', options: options(4), ...extra };
}

export function numberQuestion(n: number, extra: Extra<'number'> = {}): QuestionOf<'number'> {
  return { ...base(n), type: 'number', integer: true, ...extra };
}

export function dateQuestion(n: number, extra: Extra<'date'> = {}): QuestionOf<'date'> {
  return { ...base(n), type: 'date', ...extra };
}

export function yesNo(n: number, extra: Extra<'yes_no'> = {}): QuestionOf<'yes_no'> {
  return { ...base(n), type: 'yes_no', ...extra };
}

export function rating(n: number, extra: Extra<'rating'> = {}): QuestionOf<'rating'> {
  return { ...base(n), type: 'rating', scale: 5, ...extra };
}

export function fileQuestion(n: number, extra: Extra<'file'> = {}): QuestionOf<'file'> {
  return { ...base(n), type: 'file', kinds: ['image', 'pdf'], ...extra };
}

/** One question of each of the nine types, numbered 1 to 9 in the order of `QUESTION_TYPES`. */
export function oneOfEach(): Question[] {
  return [
    shortText(1),
    longText(2),
    singleChoice(3),
    multipleChoice(4),
    numberQuestion(5),
    dateQuestion(6),
    yesNo(7),
    rating(8),
    fileQuestion(9),
  ];
}

export function definitionOf(...questions: Question[]): Definition {
  return { questions };
}

/** Freezes an object and everything under it, so that a function that changes its argument throws. */
export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

/** What `work` throws; fails the test when it throws nothing. */
export function thrownBy(work: () => unknown): unknown {
  try {
    work();
  } catch (error) {
    return error;
  }
  throw new Error('nothing was thrown');
}

/** What a promise rejects with; fails the test when it resolves. */
export async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise was not rejected');
}

/** Asserts that `error` is a `FormError` with `code` and returns it. */
export function expectFormError(error: unknown, code: FormErrorCode): FormError {
  expect(error).toBeInstanceOf(FormError);
  if (!(error instanceof FormError)) throw new Error('not a FormError');
  expect(error.code).toBe(code);
  return error;
}

/** The element at `index`; fails the test when there is none. */
export function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`no element at ${index}`);
  return item;
}

// ---------------------------------------------------------------------------------------------------------
// The database
// ---------------------------------------------------------------------------------------------------------

/** Runs `work` in a transaction on one connection to `url`: it commits when `work` returns, rolls back when it throws. */
export async function inTransaction<T>(
  url: string,
  work: (client: Client) => Promise<T>,
): Promise<T> {
  return withClient(url, async (client) => {
    await client.query('begin');
    try {
      const result = await work(client);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    }
  });
}

/** One transaction on an `app_rw` connection: the store as the staff application runs it. */
export function asApp<T>(
  database: MigratedDatabase,
  work: (client: Client) => Promise<T>,
): Promise<T> {
  return inTransaction(database.urls.app, work);
}

/** A season put in through the superuser; returns its id. */
export async function seedSeason(database: MigratedDatabase): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into season (slug, name, time_zone) values ($1, $2::jsonb, 'Europe/Madrid') returning id`,
      [`s-${randomBytes(6).toString('hex')}`, JSON.stringify({ en: 'Example season' })],
    );
    return at(result.rows, 0).id;
  });
}

/** A person put in through the superuser; returns the id. */
export async function seedPerson(database: MigratedDatabase): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Example', 'Person', 'staff') returning id`,
    );
    return at(result.rows, 0).id;
  });
}

export interface RawRow {
  seasonId: string;
  createdBy: string;
  kind?: string;
  version?: number;
  status?: 'draft' | 'published';
  /** The text of the JSON value, written as given. */
  schema?: string;
  publishedBy?: string | null;
  /** An instant as text. */
  publishedAt?: string | null;
}

/**
 * Puts a row in through the superuser, without the store. A published row gets `published_at` and
 * `published_by` (the author) unless the caller says otherwise; a draft gets neither.
 */
export async function insertRaw(database: MigratedDatabase, row: RawRow): Promise<string> {
  const status = row.status ?? 'draft';
  const published = status === 'published';
  const publishedAt =
    row.publishedAt === undefined && published
      ? new Date().toISOString()
      : (row.publishedAt ?? null);
  const publishedBy =
    row.publishedBy === undefined && published ? row.createdBy : (row.publishedBy ?? null);
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into form_definition (season_id, kind, version, status, schema, created_by, published_at, published_by)
       values ($1, $2, $3, $4, $5::jsonb, $6, $7::timestamptz, $8)
       returning id`,
      [
        row.seasonId,
        row.kind ?? 'application',
        row.version ?? 1,
        status,
        row.schema ?? '{"questions":[]}',
        row.createdBy,
        publishedAt,
        publishedBy,
      ],
    );
    return at(result.rows, 0).id;
  });
}

/** The whole row as JSON, read through the superuser; null when there is none. */
export async function rowOf(database: MigratedDatabase, id: string): Promise<unknown> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ row: unknown }>(
      `select to_jsonb(f) as row from form_definition f where id = $1`,
      [id],
    );
    return result.rows.length === 0 ? null : at(result.rows, 0).row;
  });
}

/** How many rows `form_definition` holds for a season and kind. */
export async function countRows(
  database: MigratedDatabase,
  seasonId: string,
  kind: FormKind = 'application',
): Promise<number> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ n: string }>(
      `select count(*) as n from form_definition where season_id = $1 and kind = $2`,
      [seasonId, kind],
    );
    return Number(at(result.rows, 0).n);
  });
}

export interface Statement {
  text: string;
  values?: unknown[];
}

export function sql(text: string, ...values: unknown[]): Statement {
  return { text, values };
}

export interface Refusal {
  code: string;
  message: string;
  constraint: string;
}

function describeError(error: unknown): Refusal {
  const fields = (typeof error === 'object' && error !== null ? error : {}) as {
    code?: unknown;
    message?: unknown;
    constraint?: unknown;
  };
  return {
    code: typeof fields.code === 'string' ? fields.code : 'no-code',
    message: typeof fields.message === 'string' ? fields.message : '',
    constraint: typeof fields.constraint === 'string' ? fields.constraint : '',
  };
}

/**
 * Runs the statements in turn on one connection to `url`, each on its own (no transaction), and returns the
 * refusal of the last one. Fails the test when the last statement is not refused; an earlier statement that
 * fails is an error of the test.
 */
export async function refusal(url: string, ...statements: Statement[]): Promise<Refusal> {
  return withClient(url, async (client) => {
    for (const [index, statement] of statements.entries()) {
      try {
        await client.query(statement.text, statement.values);
      } catch (error) {
        if (index === statements.length - 1) return describeError(error);
        throw error;
      }
    }
    throw new Error('the last statement was not refused');
  });
}
