/**
 * The statements of the file of a question (docs/slices/P1-12.md, decision 28 and ruling 48). Each runs on
 * the connection of a transaction in the person's own context (`asOwn`), under the policies of `document`:
 * the person reads the rows of their own applications, and adds or removes one while the application may
 * still be changed by them. The person and the season come from the request, never from the post.
 *
 * The answer of a file question is the asset's id in `extra`, under the question's key, and it is written
 * here in the transaction that writes the `document` row naming the same asset, so that neither stands
 * without the other. A row is never updated: a replaced file is a row removed and another added.
 *
 * The questions are those the page draws (`questionsOf`): of a draft whose season published a later version,
 * that version, to which the write of the file moves the draft as a save of a step does (decision 12). The
 * move is in the same transaction, so a file question that only the later version holds is answered without
 * a save before it, and no answer stands under a version that does not ask it.
 *
 * A refusal is an `ApplyError`: `not-found` for an application or a question that is not there for this
 * person, `form-changed` for a question of the version the draft names that the later one does not ask,
 * `not-editable` once review started, `stale` for another version, `invalid` for an answer that may not be
 * removed. None of them carries a value.
 */
import {
  type ApplicationRow,
  type AskedQuestions,
  type Client,
  definitionOf,
  dropUnasked,
  questionsOf,
  readRow,
} from '@platform/apply/application';
import { ApplyError } from '@platform/apply/errors';
import { recordAccess, recordChange } from '@platform/db/records';
import type { Definition, Question, QuestionOf } from '@platform/forms/definition';
import { getAsset, type MediaAsset } from '@platform/media/assets';
import { cleanName } from '@platform/media/upload';

/** Whose file, of which application of which season, at which version, under which question. */
export interface Place {
  person: string;
  /** The season's id. */
  season: string;
  application: string;
  /** The version of the application the form was drawn from. */
  expected: number;
  /** The question's key. */
  question: string;
}

/** The file a question holds, as the applicant is shown it. */
export interface HeldFile {
  asset: string;
  /** The name it was uploaded under, cleaned by the upload; null when nothing of it was left. */
  name: string | null;
  bytes: number;
  /** Whether the file is a picture that could not be opened once it was stored. */
  unreadable: boolean;
}

/** A question that is answered with a file here: of that type, and not marked sensitive (decision 28). */
export function fileQuestion(
  question: Question | undefined,
): question is QuestionOf<'file'> & { class: 'C2' } {
  return question?.type === 'file' && question.class === 'C2';
}

/** The file question of `definition` under `key`. */
export function fileQuestionOf(
  definition: Definition,
  key: string,
): (QuestionOf<'file'> & { class: 'C2' }) | undefined {
  const found = definition.questions.find((question) => question.key === key);
  return fileQuestion(found) ? found : undefined;
}

/**
 * The application and the question of a post, checked against the version the form was drawn from; the row
 * is locked for the transaction when `lock` is set. The question is one of those the next write of the
 * application answers (`questionsOf`).
 */
export async function readPlace(
  client: Client,
  place: Place,
  lock = false,
): Promise<{ row: ApplicationRow; question: QuestionOf<'file'>; asked: AskedQuestions }> {
  const row = await readRow(client, place.person, { application: place.application }, lock);
  if (row?.season !== place.season) throw new ApplyError('not-found');
  if (row.status !== 'draft' && row.status !== 'submitted') throw new ApplyError('not-editable');
  if (row.version !== place.expected) throw new ApplyError('stale');
  const asked = await questionsOf(client, row);
  const question = fileQuestionOf(asked.definition, place.question);
  if (question !== undefined) return { row, question, asked };
  const drawn = asked.moved ? await definitionOf(client, row.formDefinitionId) : undefined;
  const gone = drawn !== undefined && fileQuestionOf(drawn, place.question) !== undefined;
  throw new ApplyError(gone ? 'form-changed' : 'not-found');
}

/**
 * Makes `asset` the answer of the question, or leaves it without one when `asset` is null: the row of
 * `document`, the answer in `extra` and the application's version, under the lock of the application. A draft
 * moves with it to a later version of the questions, as a save of a step moves it: the answers that one does
 * not ask are dropped, the sensitive ones too. A required answer of a sent application is not removed. An
 * edit after sending is recorded as a save of the step records it (decision 27). The file's `name` is kept
 * in the row of `document`, cleaned, and not with the asset, whose table has no row security. Gives the
 * assets the question named before, whose files nothing needs any more once the transaction has committed,
 * and whether the draft moved.
 */
export async function setFile(
  client: Client,
  place: Place,
  asset: string | null,
  name: string | null = null,
): Promise<{ replaced: string[]; moved: boolean }> {
  const { row, question, asked } = await readPlace(client, place, true);
  if (asset === null && question.required && row.status === 'submitted') {
    throw new ApplyError('invalid', { fields: [{ field: question.key, code: 'required' }] });
  }

  const { rows: removed } = await client.query(
    `delete from document where application_id = $1 and question_key = $2
     returning asset_id::text as asset`,
    [row.id, question.key],
  );
  const replaced = (removed as { asset: string }[]).map((held) => held.asset);
  if (asset !== null) {
    await client.query(
      `insert into document (application_id, question_key, asset_id, uploaded_by, name)
       values ($1, $2, $3, $4, $5)`,
      [row.id, question.key, asset, row.person, name === null ? null : cleanName(name)],
    );
  }

  const answered = Object.hasOwn(row.extra, question.key);
  // Removed twice, from two tabs: there is nothing left to write, and the version stays.
  if (asset === null && !answered) return { replaced, moved: false };
  const extra: Record<string, unknown> = Object.fromEntries(
    Object.entries(asked.extra).filter(([key]) => key !== question.key),
  );
  if (asset !== null) extra[question.key] = asset;
  const { rowCount } = await client.query(
    `update application
        set extra = $3::jsonb, form_definition_id = $4, version = version + 1, updated_at = now()
      where id = $1 and version = $2`,
    [row.id, row.version, JSON.stringify(extra), asked.id],
  );
  if (rowCount !== 1) throw new ApplyError('stale');
  if (asked.moved) await dropUnasked(client, row.id, asked.definition);

  if (row.status === 'submitted') {
    const changed = ['extra'];
    await client.query(
      `insert into application_event (application_id, kind, from_status, to_status, fields)
       values ($1, 'edited', 'submitted', 'submitted', $2::text[])`,
      [row.id, changed],
    );
    await recordChange(client, {
      action: 'application.edit',
      entity: 'application',
      entityId: row.id,
      fields: changed,
    });
  }
  return { replaced, moved: asked.moved };
}

/**
 * The file the question holds: the asset of its `document` row, when the application's answer names the same
 * one. An id in the answers that no row names is no file of the person's, and is not shown as one.
 */
export async function heldFile(
  client: Client,
  a: { application: string; question: string; answer: unknown },
): Promise<HeldFile | null> {
  if (typeof a.answer !== 'string') return null;
  const { rows } = await client.query(
    `select d.asset_id::text as asset, d.name, m.byte_size, m.state
       from document d join media_asset m on m.id = d.asset_id
      where d.application_id = $1 and d.question_key = $2`,
    [a.application, a.question],
  );
  const [row] = rows as {
    asset: string;
    name: string | null;
    byte_size: string | number;
    state: string;
  }[];
  if (row?.asset !== a.answer.toLowerCase()) return null;
  return {
    asset: row.asset,
    name: row.name,
    bytes: Number(row.byte_size),
    unreadable: row.state === 'failed',
  };
}

/**
 * The asset, when a `document` row of the person's application in the season names it, under the name that
 * row holds: the asset's own table has no row security and keeps none (ruling 57). Null for any other. The
 * reading is recorded (03 §5, note 6), by ids alone.
 */
export async function ownFile(
  client: Client & Parameters<typeof getAsset>[0],
  a: { person: string; season: string; asset: string },
): Promise<MediaAsset | null> {
  const { rows } = await client.query(
    `select d.id::text as id, d.name
       from document d join application a on a.id = d.application_id
      where a.person_id = $1 and a.season_id = $2 and d.asset_id = $3`,
    [a.person, a.season, a.asset],
  );
  const [row] = rows as { id: string; name: string | null }[];
  if (row === undefined) return null;
  await recordAccess(client, {
    kind: 'read',
    subject: 'document',
    filter: { id: row.id },
    rowCount: 1,
  });
  const asset = await getAsset(client, a.asset);
  return asset === null ? null : { ...asset, name: row.name };
}
