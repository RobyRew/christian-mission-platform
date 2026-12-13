/**
 * The internal notes of an application (docs/slices/P1-13.md, decision 18). A note is class C3: its text is
 * sealed and opened through the kind's module of `@platform/db/c3`, and goes into no record, error, log line,
 * event, email or export. No event of the history says that one exists.
 *
 * Every function runs on the connection `withContext` gives, in a context made for `applications.notes`,
 * carrying the id of a live reason for a person who holds it only under one.
 */
import { isId } from '@platform/core/access/scopes';
import { insertNote, note, readNotes, removeNote } from '@platform/db/c3/note';
import type { KeyRing } from '@platform/db/c3/core';
import { recordChange } from '@platform/db/records';

import type { Client } from '../application.ts';
import { type RingSource, writeSealed } from '../keys.ts';
import { StaffError, typedText } from './errors.ts';

/** The most code points of a note. */
export const NOTE_LONGEST = 4000;

/** A note as it is listed. */
export interface Note {
  id: string;
  text: string;
  /** Who wrote it. */
  author: { id: string; name: string | null };
  at: Date;
  /** Whether the acting person may remove it: their own, or any with the permission for the organisation. */
  removable: boolean;
}

/**
 * The notes of an application with their authors' names, the newest first, all under one record; none when
 * there are none or the context opens none. One's own application opens none: nobody reads as staff what was
 * written about them.
 */
export async function listNotes(client: Client, ring: KeyRing, id: string): Promise<Note[]> {
  if (!isId(id)) return [];
  const notes = await readNotes(client, ring, id);
  if (notes.length === 0) return [];
  const { rows: people } = await client.query(
    `select person::text as person, given_name, family_name from application_note_authors($1)`,
    [id],
  );
  const names = new Map(
    (people as { person: string; given_name: string; family_name: string }[]).map((row) => [
      row.person,
      `${row.given_name} ${row.family_name}`,
    ]),
  );
  const { rows } = await client.query(
    `select ctx_person()::text as person, ctx_has('applications.notes') as everywhere`,
  );
  const [acting] = rows as { person: string; everywhere: boolean }[];
  return notes.map((each) => ({
    id: each.id,
    text: each.text,
    author: { id: each.author, name: names.get(each.author) ?? null },
    at: each.createdAt,
    removable: acting !== undefined && (acting.everywhere || acting.person === each.author),
  }));
}

/**
 * Why the context may not write or remove a note there, thrown as a `StaffError`; nothing when it may. The
 * policies hold the same: this names the refusal before the statement that would meet it.
 */
async function requireNotes(client: Client, application: string): Promise<void> {
  if (!isId(application)) throw new StaffError('not_found');
  // `application_opens` reads past the policies of the application, which no context made for the notes
  // passes; a person's own policy shows their own row alone.
  const { rows } = await client.query(
    `select application_opens($1, 'applications.notes') as reached,
            application_opens_sensitive($1, 'applications.notes') as opened,
            exists (select from application a where a.id = $1 and a.person_id = ctx_person()) as own`,
    [application],
  );
  const [state] = rows as { reached: boolean; opened: boolean; own: boolean }[];
  if (state?.reached !== true) throw new StaffError('not_found');
  if (state.own) throw new StaffError('own');
  if (!state.opened) throw new StaffError('reason');
}

/**
 * Writes a note of the acting person, 1 to 4,000 code points, and gives its id. The sealing goes through
 * `writeSealed`: given the key holder, a key retired since the ring was loaded is loaded again once.
 *
 * Refused: `invalid` for a text out of form or length, `not_found`, `own`, `reason` when the person's way to
 * the notes asks for a reason and the context carries no live one, `limit` for the hundred and first note.
 */
export async function writeNote(
  client: Client,
  ring: RingSource,
  a: { application: string; text: string },
): Promise<string> {
  const text = typedText('text', a.text, { least: 1, most: NOTE_LONGEST, multiline: true });
  await requireNotes(client, a.application);
  let id: string;
  try {
    id = await writeSealed(client, ring, (current) =>
      insertNote(client, current, { applicationId: a.application, text }),
    );
  } catch (error) {
    if (isLimit(error)) throw new StaffError('limit');
    throw error;
  }
  await recordChange(client, { action: 'application.note_add', entity: note.table, entityId: id });
  return id;
}

/** The refusal of the trigger that counts an application's notes. */
function isLimit(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { constraint } = error as { constraint?: unknown };
  return constraint === `${note.table}_limit`;
}

/**
 * Removes a note: one the acting person wrote, or any for someone who holds the permission for the
 * organisation. Refused as `writeNote` is, and as `not_found` for a note that is not there, is another
 * application's, or is a colleague's whom the person may not remove.
 */
export async function deleteNote(
  client: Client,
  a: { application: string; note: string },
): Promise<void> {
  await requireNotes(client, a.application);
  if (!isId(a.note)) throw new StaffError('not_found');
  if (!(await removeNote(client, { applicationId: a.application, noteId: a.note }))) {
    throw new StaffError('not_found');
  }
  await recordChange(client, {
    action: 'application.note_remove',
    entity: note.table,
    entityId: a.note,
  });
}
