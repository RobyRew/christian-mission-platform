/**
 * A season's form definitions in the table `form_definition` (docs/slices/P1-11.md, migration
 * 0006_form_definition.sql): the versions, the one draft, publishing.
 *
 * Every function takes a connection inside a transaction its caller opened (`withContext` in a route), and
 * sends raw SQL with bound values only. Nothing of `@platform/db` is imported: `Queryable` is this module's
 * own, and a `pg` client fits it.
 *
 * The database holds the rules a bug here must not break: a published row never changes (its trigger), one
 * draft per season and kind (a unique index), one row per version (a unique constraint). This module adds
 * the shape of the questions, which only the engine knows.
 */
import type { z } from 'zod';

import { definitionSchema, FORM_KINDS, type Definition, type FormKind } from './definition.ts';
import { FormError } from './errors.ts';

export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }>;
}

export interface StoredDefinition {
  id: string;
  seasonId: string;
  kind: FormKind;
  version: number;
  status: 'draft' | 'published';
  definition: Definition;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  publishedAt: Date | null;
  publishedBy: string | null;
}

export interface VersionSummary {
  id: string;
  version: number;
  status: 'draft' | 'published';
  publishedAt: Date | null;
}

/** An id as the column holds one. Another text names no row, and is not sent to be cast. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const COLUMNS = `id, season_id, kind, version, status, schema, created_by, created_at, updated_at,
  published_at, published_by`;

/**
 * The lock of a season and a kind for the length of the transaction (decision 24 of the slice), so that two
 * calls at once give one draft and one next version. The season's id is cast to `uuid` and back, so that
 * one id written in two cases takes one lock.
 */
const LOCK = `select pg_advisory_xact_lock(
  hashtextextended('form_definition/' || $1::uuid::text || '/' || $2::text, 0))`;

interface Row {
  id: string;
  season_id: string;
  kind: string;
  version: number;
  status: string;
  schema: unknown;
  created_by: string;
  created_at: Date | string;
  updated_at: Date | string;
  published_at: Date | string | null;
  published_by: string | null;
}

function dateOf(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function isKind(value: string): value is FormKind {
  return (FORM_KINDS as readonly string[]).includes(value);
}

/** The places a definition failed at: names and positions, never a text. */
function invalid(error: z.ZodError): FormError {
  return new FormError('invalid', [
    ...new Set(error.issues.map((issue) => issue.path.map(String).join('.'))),
  ]);
}

/** A definition checked by `definitionSchema`, as its output; `invalid` otherwise. */
function parsed(value: unknown): Definition {
  const result = definitionSchema.safeParse(value);
  if (!result.success) throw invalid(result.error);
  return result.data;
}

/** A row as the engine reads it. A schema that fails `definitionSchema` is refused, not handed on. */
function stored(value: unknown): StoredDefinition {
  const row = value as Row;
  if (!isKind(row.kind) || (row.status !== 'draft' && row.status !== 'published')) {
    throw new FormError('invalid', [isKind(row.kind) ? 'status' : 'kind']);
  }
  return {
    id: row.id,
    seasonId: row.season_id,
    kind: row.kind,
    version: row.version,
    status: row.status,
    definition: parsed(row.schema),
    createdBy: row.created_by,
    createdAt: dateOf(row.created_at),
    updatedAt: dateOf(row.updated_at),
    publishedAt: row.published_at === null ? null : dateOf(row.published_at),
    publishedBy: row.published_by,
  };
}

/** The one row of a result that must hold one. */
function only(rows: unknown[]): StoredDefinition {
  const [row] = rows;
  if (row === undefined) throw new FormError('not-found');
  return stored(row);
}

/** Every version of a season's form of a kind, highest first; the draft, if there is one, among them. */
export async function listVersions(
  client: Queryable,
  seasonId: string,
  kind: FormKind,
): Promise<VersionSummary[]> {
  if (!UUID.test(seasonId)) return [];
  const { rows } = await client.query(
    `select id, version, status, published_at from form_definition
      where season_id = $1 and kind = $2
      order by version desc`,
    [seasonId, kind],
  );
  return rows.map((value) => {
    const row = value as Pick<Row, 'id' | 'version' | 'status' | 'published_at'>;
    return {
      id: row.id,
      version: row.version,
      status: row.status === 'published' ? 'published' : 'draft',
      publishedAt: row.published_at === null ? null : dateOf(row.published_at),
    };
  });
}

export async function getDefinition(
  client: Queryable,
  id: string,
): Promise<StoredDefinition | null> {
  if (!UUID.test(id)) return null;
  const { rows } = await client.query(`select ${COLUMNS} from form_definition where id = $1`, [id]);
  const [row] = rows;
  return row === undefined ? null : stored(row);
}

/** The published row with the highest version: what an applicant answers. A draft is never current. */
export async function currentPublished(
  client: Queryable,
  seasonId: string,
  kind: FormKind,
): Promise<StoredDefinition | null> {
  if (!UUID.test(seasonId)) return null;
  const { rows } = await client.query(
    `select ${COLUMNS} from form_definition
      where season_id = $1 and kind = $2 and status = 'published'
      order by version desc
      limit 1`,
    [seasonId, kind],
  );
  const [row] = rows;
  return row === undefined ? null : stored(row);
}

/**
 * The draft of a season's form of a kind: the one there is, unchanged, or a new one at the next version
 * holding the current published questions with their keys (none when nothing is published yet).
 */
export async function openDraft(
  client: Queryable,
  input: { seasonId: string; kind: FormKind; personId: string },
): Promise<StoredDefinition> {
  const { seasonId, kind, personId } = input;
  if (!UUID.test(seasonId) || !isKind(kind)) throw new FormError('not-found');
  const season = await client.query('select 1 from season where id = $1', [seasonId]);
  if (season.rows.length === 0) throw new FormError('not-found');

  await client.query(LOCK, [seasonId, kind]);

  const draft = await client.query(
    `select ${COLUMNS} from form_definition
      where season_id = $1 and kind = $2 and status = 'draft'`,
    [seasonId, kind],
  );
  const [existing] = draft.rows;
  if (existing !== undefined) return stored(existing);

  const next = await client.query(
    `select coalesce(max(version), 0) + 1 as version from form_definition
      where season_id = $1 and kind = $2`,
    [seasonId, kind],
  );
  const [counted] = next.rows;
  const version = Number((counted as { version: number | string } | undefined)?.version ?? 1);
  const current = await currentPublished(client, seasonId, kind);
  const definition: Definition = current?.definition ?? { questions: [] };

  const inserted = await client.query(
    `insert into form_definition (season_id, kind, version, schema, created_by)
      values ($1, $2, $3, $4::jsonb, $5)
      returning ${COLUMNS}`,
    [seasonId, kind, version, JSON.stringify(definition), personId],
  );
  return only(inserted.rows);
}

/**
 * The row of an id, locked for the rest of the transaction; `not-found` or `not-a-draft` otherwise.
 *
 * `expected` is the draft's `updatedAt` as the caller read it (part 2, ruling 33): a draft has no counter, and
 * every save moves that instant. A draft saved since is `stale`. The comparison is in whole milliseconds,
 * which is what a `Date` keeps of the column. Left out, as by the content tool, nothing is compared.
 */
async function lockedDraft(
  client: Queryable,
  id: string,
  expected: Date | undefined,
): Promise<void> {
  if (!UUID.test(id)) throw new FormError('not-found');
  const { rows } = await client.query(
    `select status, floor(extract(epoch from updated_at) * 1000)::text as updated
       from form_definition where id = $1 for update`,
    [id],
  );
  const [row] = rows;
  if (row === undefined) throw new FormError('not-found');
  const { status, updated } = row as { status: string; updated: string };
  if (status !== 'draft') throw new FormError('not-a-draft');
  if (expected !== undefined && Number(updated) !== expected.getTime()) {
    throw new FormError('stale');
  }
}

/** Writes a draft's questions, as `definitionSchema` gives them back; `stale` for another `expected`. */
export async function saveDraft(
  client: Queryable,
  input: { id: string; definition: unknown; expected?: Date },
): Promise<StoredDefinition> {
  await lockedDraft(client, input.id, input.expected);
  const definition = parsed(input.definition);
  const { rows } = await client.query(
    `update form_definition set schema = $2::jsonb, updated_at = now()
      where id = $1
      returning ${COLUMNS}`,
    [input.id, JSON.stringify(definition)],
  );
  return only(rows);
}

export async function discardDraft(client: Queryable, id: string, expected?: Date): Promise<void> {
  await lockedDraft(client, id, expected);
  await client.query('delete from form_definition where id = $1', [id]);
}

/** Turns the draft into the next published version. From then on the database keeps it as it is. */
export async function publishDraft(
  client: Queryable,
  input: { id: string; personId: string; expected?: Date },
): Promise<StoredDefinition> {
  const { id, personId, expected } = input;
  if (!UUID.test(id)) throw new FormError('not-found');
  const found = await client.query('select season_id, kind from form_definition where id = $1', [
    id,
  ]);
  const [target] = found.rows;
  if (target === undefined) throw new FormError('not-found');
  const { season_id: seasonId, kind } = target as Pick<Row, 'season_id' | 'kind'>;

  await client.query(LOCK, [seasonId, kind]);
  await lockedDraft(client, id, expected);

  const { rows } = await client.query(`select schema from form_definition where id = $1`, [id]);
  const [row] = rows;
  if (row === undefined) throw new FormError('not-found');
  parsed((row as Pick<Row, 'schema'>).schema);

  const published = await client.query(
    `update form_definition
        set status = 'published', published_at = now(), published_by = $2, updated_at = now()
      where id = $1
      returning ${COLUMNS}`,
    [id, personId],
  );
  return only(published.rows);
}
