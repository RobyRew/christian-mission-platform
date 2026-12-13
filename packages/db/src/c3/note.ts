/**
 * Staff notes on an application.
 *
 * The one source file, beside its migration, that names the table `application_note`
 * (docs/slices/P0-10.md, decision 12). One row per note: its text sealed, its author and its moment in
 * clear (docs/slices/P1-13.md, decision 18). A note is never changed: a decision was made on it as it was
 * written. The table's policies admit a context made for `applications.notes` where the application is, and
 * let a note be removed by its author or by someone who holds that permission for the organisation.
 */
import { randomUUID } from 'node:crypto';

import type { Queryable } from '../context.ts';
import { C3Error, type KeyRing } from './core.ts';
import { c3Helper } from './helper.ts';

export const note = c3Helper('note', 'application_note');

/** A note, opened. */
export interface StoredNote {
  id: string;
  /** The person who wrote it. */
  author: string;
  text: string;
  createdAt: Date;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/**
 * The notes of an application, opened, the newest first; none when there are none or the context sees none.
 * All are opened under one record, which names the application and not each note: a hundred ids are more than
 * a record's filter holds. With no note nothing is opened and nothing recorded.
 */
export async function readNotes(
  client: Queryable,
  ring: KeyRing,
  applicationId: string,
): Promise<StoredNote[]> {
  const rows = rowsOf<{
    id: string;
    author: string;
    key_id: string;
    sealed: Uint8Array;
    created_at: Date;
  }>(
    await client.query(
      `select id::text as id, author::text as author, key_id::text as key_id, sealed, created_at
         from application_note
        where application_id = $1
        order by created_at desc, id desc`,
      [applicationId],
    ),
  );
  if (rows.length === 0) return [];
  const values = await note.openMany(
    client,
    ring,
    rows.map((row) => ({ id: row.id, keyId: row.key_id, sealed: row.sealed })),
    'read',
    { application_id: applicationId },
  );
  return rows.map((row, index) => {
    const text = values[index];
    if (typeof text !== 'string') throw new C3Error('value');
    return { id: row.id, author: row.author, text, createdAt: row.created_at };
  });
}

/**
 * Writes a note of the context's person, sealed under the kind's active key, and gives its id, made before
 * the sealing since the seal is bound to it. The database gives the row its author and its moment, and
 * refuses the hundred and first note of an application (`application_note_limit`).
 */
export async function insertNote(
  client: Queryable,
  ring: KeyRing,
  a: { applicationId: string; text: string },
): Promise<string> {
  const id = randomUUID();
  const { keyId, sealed } = note.seal(ring, id, a.text);
  await client.query(
    `insert into application_note (id, application_id, key_id, sealed) values ($1, $2, $3, $4)`,
    [id, a.applicationId, keyId, sealed],
  );
  return id;
}

/** Removes a note of an application; false when there is none the context may remove. Nothing is opened. */
export async function removeNote(
  client: Queryable,
  a: { applicationId: string; noteId: string },
): Promise<boolean> {
  const removed = rowsOf<{ id: string }>(
    await client.query(
      `delete from application_note where id = $1 and application_id = $2 returning id::text as id`,
      [a.noteId, a.applicationId],
    ),
  );
  return removed.length === 1;
}
