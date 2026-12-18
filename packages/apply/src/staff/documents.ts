/**
 * The files of an application (docs/slices/P1-13.md, decision 19): which file an address names, and the rows
 * of the files staff add and remove. The bytes are the store's (`@platform/media`): the caller keeps them
 * before the row is written and deletes them when the row could not be, or once it is removed.
 *
 * Reading is part of `applications.read`; adding and removing ask for `applications.decide`. Each function
 * runs on the connection `withContext` gives and says which context that is. A file's name goes into its row
 * and nowhere else.
 */
import { isId } from '@platform/core/access/scopes';
import { recordAccess, recordChange } from '@platform/db/records';
import { charCount } from '@platform/forms/text';
import { cleanName } from '@platform/media/upload';

import type { Client } from '../application.ts';
import type { FieldErrorCode } from '../core.ts';
import { StaffError } from './errors.ts';
import { Bindings, reachOf } from './list.ts';

/** The most files staff add to one application; those the applicant answered with are not counted. */
export const MOST_DOCUMENTS = 20;

/** The most code points of a file's name, as the column allows. */
const NAME_LONGEST = 200;

/**
 * The asset and the name of a file of the application, in a context made for `applications.read`; null when
 * the application is not in reach or has no such file. The name is null for a file the applicant uploaded
 * under a name of which nothing was left. The reading is one record, with the row's id.
 */
export async function readDocument(
  client: Client,
  application: string,
  document: string,
): Promise<{ asset: string; name: string | null } | null> {
  if (!isId(application) || !isId(document)) return null;
  const { rows } = await client.query(
    `select asset_id::text as asset, name from document
      where id = $1 and application_id = $2 and application_opens(application_id, 'applications.read')`,
    [document, application],
  );
  const [found] = rows as { asset: string; name: string | null }[];
  if (found === undefined) return null;
  await recordAccess(client, {
    kind: 'read',
    subject: 'document',
    filter: { id: document, application },
    rowCount: 1,
  });
  return found;
}

/**
 * The version of an application the context may change the files of, its row locked for the transaction, so
 * that two files added at once are counted one after the other. Refused as `not_found` and `own`.
 */
async function lockedVersion(client: Client, application: string): Promise<number> {
  if (!isId(application)) throw new StaffError('not_found');
  const bound = new Bindings();
  const where = `a.id = ${bound.bind(application)} and ${reachOf('applications.decide', bound)}`;
  const { rows: found } = await client.query(
    `select a.person_id = ctx_person() as own from application a where ${where}`,
    bound.values,
  );
  const [seen] = found as { own: boolean }[];
  if (seen === undefined) throw new StaffError('not_found');
  if (seen.own) throw new StaffError('own');
  const { rows } = await client.query(
    `select a.version from application a where ${where} for update`,
    bound.values,
  );
  const [row] = rows as { version: number }[];
  if (row === undefined) throw new StaffError('not_found');
  return row.version;
}

async function recordDocument(
  client: Client,
  application: string,
  document: string,
  change: 'add' | 'remove',
): Promise<void> {
  await client.query(`insert into application_event (application_id, kind) values ($1, $2)`, [
    application,
    change === 'add' ? 'document_added' : 'document_removed',
  ]);
  await recordChange(client, {
    action: `application.document_${change}`,
    entity: 'document',
    entityId: document,
  });
}

/**
 * A file's name as the row keeps it: 1 to 200 code points, trimmed, with nothing `cleanName` takes out (a
 * control character, a slash, a control of the text's direction). Any other is `invalid`: the caller passes
 * an uploaded file's name through `cleanName` first, and a name that is still out of form is a fault.
 */
function fileName(value: string): string {
  const name = value.trim();
  const refuse = (code: FieldErrorCode): StaffError =>
    new StaffError('invalid', [{ field: 'name', code }]);
  if (name === '') throw refuse('required');
  if (charCount(name) > NAME_LONGEST) throw refuse('too_long');
  if (cleanName(name) !== name) throw refuse('control_character');
  return name;
}

/**
 * The name of a file to add, once the application takes one more under it: the name in form, the
 * application in reach and not one's own, at the version the page was drawn with, its row locked, and fewer
 * than twenty files of staff. Refused: `invalid`, `not_found`, `own`, `stale`, `limit`.
 */
async function admitted(
  client: Client,
  a: { application: string; name: string; expected: number },
): Promise<string> {
  const name = fileName(a.name);
  const version = await lockedVersion(client, a.application);
  if (version !== a.expected) throw new StaffError('stale');
  const { rows: held } = await client.query(
    `select count(*)::integer as n from document where application_id = $1 and question_key is null`,
    [a.application],
  );
  if (((held as { n: number }[])[0]?.n ?? 0) >= MOST_DOCUMENTS) throw new StaffError('limit');
  return name;
}

/**
 * The checks of a file to add, made before its bytes are stored (decision 19, the order of P1-08 ruling 22:
 * the application and its version come before `acceptUpload`). In a context made for `applications.decide`;
 * it writes nothing. `addDocument` makes them again with the row, since the application may change between
 * the two transactions.
 *
 * Refused as `addDocument` is: `invalid`, `not_found`, `own`, `stale`, `limit`.
 */
export async function checkDocument(
  client: Client,
  a: { application: string; name: string; expected: number },
): Promise<void> {
  await admitted(client, a);
}

/**
 * Adds a stored file to the application under its name and gives the row's id, with an event and an audit
 * entry. In a context made for `applications.decide`. The application's version is compared and not raised:
 * no answer changed.
 *
 * Refused, for the caller to delete the stored file again: `invalid` for a name out of form, `not_found`,
 * `own`, `stale`, `limit` for the twenty-first file of staff.
 */
export async function addDocument(
  client: Client,
  a: { application: string; asset: string; name: string; expected: number },
): Promise<{ id: string }> {
  const name = await admitted(client, a);

  const { rows } = await client.query(
    `insert into document (application_id, asset_id, uploaded_by, name)
     values ($1, $2, ctx_person(), $3)
     returning id::text as id`,
    [a.application, a.asset, name],
  );
  const [added] = rows as { id: string }[];
  if (added === undefined) throw new StaffError('not_found');
  await recordDocument(client, a.application, added.id, 'add');
  return added;
}

/**
 * Removes a file staff added and gives its asset, for the caller to delete once the transaction committed.
 * In a context made for `applications.decide`. Refused: `own`, and `not_found` for an application out of
 * reach, for a file that is not there, and for one the applicant answered a question with, which staff never
 * remove.
 */
export async function removeDocument(
  client: Client,
  a: { application: string; document: string },
): Promise<{ asset: string }> {
  await lockedVersion(client, a.application);
  if (!isId(a.document)) throw new StaffError('not_found');
  const { rows } = await client.query(
    `delete from document where id = $1 and application_id = $2 and question_key is null
     returning asset_id::text as asset`,
    [a.document, a.application],
  );
  const [removed] = rows as { asset: string }[];
  if (removed === undefined) throw new StaffError('not_found');
  await recordDocument(client, a.application, a.document, 'remove');
  return removed;
}
