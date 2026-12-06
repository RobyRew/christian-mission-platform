/**
 * Answers to the questions of a form that are marked sensitive.
 *
 * The one source file, beside its migration, that names the table `application_sensitive_answer`
 * (docs/slices/P0-10.md, decision 12). One row per application and question, under the question's key,
 * each answer sealed on its own (docs/slices/P1-12.md, decision 7). The applicant reads and changes their
 * own answers; staff's reader is P1-13's.
 */
import { randomUUID } from 'node:crypto';

import type { Queryable } from '../context.ts';
import type { JsonValue, KeyRing } from './core.ts';
import { c3Helper } from './helper.ts';

export const sensitiveAnswer = c3Helper('sensitive_answer', 'application_sensitive_answer');

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/**
 * The application's sensitive answers, opened, under their questions' keys. All are opened under one
 * record, which names the application (P-161); with no answer nothing is opened and nothing recorded.
 */
export async function readSensitiveAnswers(
  client: Queryable,
  ring: KeyRing,
  applicationId: string,
): Promise<Record<string, JsonValue>> {
  const rows = rowsOf<{ id: string; question_key: string; key_id: string; sealed: Uint8Array }>(
    await client.query(
      `select id::text as id, question_key, key_id::text as key_id, sealed
         from application_sensitive_answer
        where application_id = $1
        order by question_key`,
      [applicationId],
    ),
  );
  const answers: Record<string, JsonValue> = {};
  if (rows.length === 0) return answers;
  const values = await sensitiveAnswer.openMany(
    client,
    ring,
    rows.map((row) => ({ id: row.id, keyId: row.key_id, sealed: row.sealed })),
    'read',
    { application_id: applicationId },
  );
  rows.forEach((row, index) => {
    const value = values[index];
    if (value !== undefined) answers[row.question_key] = value;
  });
  return answers;
}

/**
 * Saves the answer to one question, sealed under the kind's active key. The row keeps its id when it is
 * changed, since the seal is bound to it; a first answer makes the id before sealing. A row the context
 * may not change is left to the database to refuse: the update then touches nothing, and the insert that
 * follows is refused by the table's policy.
 */
export async function writeSensitiveAnswer(
  client: Queryable,
  ring: KeyRing,
  applicationId: string,
  questionKey: string,
  value: JsonValue,
): Promise<void> {
  const [existing] = rowsOf<{ id: string }>(
    await client.query(
      `select id::text as id
         from application_sensitive_answer
        where application_id = $1 and question_key = $2`,
      [applicationId, questionKey],
    ),
  );
  if (existing !== undefined) {
    const { keyId, sealed } = sensitiveAnswer.seal(ring, existing.id, value);
    const updated = rowsOf<{ id: string }>(
      await client.query(
        `update application_sensitive_answer
            set key_id = $3, sealed = $4, updated_at = now()
          where id = $1 and application_id = $2
          returning id`,
        [existing.id, applicationId, keyId, sealed],
      ),
    );
    if (updated.length > 0) return;
  }
  const id = randomUUID();
  const { keyId, sealed } = sensitiveAnswer.seal(ring, id, value);
  await client.query(
    `insert into application_sensitive_answer (id, application_id, question_key, key_id, sealed)
     values ($1, $2, $3, $4, $5)`,
    [id, applicationId, questionKey, keyId, sealed],
  );
}

/**
 * Deletes the application's answers to every question whose key is not in `keepKeys`, as when the draft
 * moves to a version that no longer asks them, and gives how many went. Nothing is opened.
 */
export async function deleteSensitiveAnswers(
  client: Queryable,
  applicationId: string,
  keepKeys: readonly string[],
): Promise<number> {
  const deleted = rowsOf<{ id: string }>(
    await client.query(
      `delete from application_sensitive_answer
        where application_id = $1 and not (question_key = any ($2::text[]))
        returning id`,
      [applicationId, [...keepKeys]],
    ),
  );
  return deleted.length;
}

/** The keys of the questions the application has an answer to, in order. Nothing is opened. */
export async function sensitiveAnswerKeys(
  client: Queryable,
  applicationId: string,
): Promise<string[]> {
  const rows = rowsOf<{ question_key: string }>(
    await client.query(
      `select question_key
         from application_sensitive_answer
        where application_id = $1
        order by question_key`,
      [applicationId],
    ),
  );
  return rows.map((row) => row.question_key);
}
