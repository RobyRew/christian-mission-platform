/**
 * What an applicant's pastor wrote.
 *
 * The one source file, beside its migration, that names the table `application_pastor`
 * (docs/slices/P0-10.md, decision 12). One row per application: the pastor's name and contact, sealed whole
 * (docs/slices/P1-12.md, decision 7).
 *
 * The applicant writes the group and never reads it back (03 §5 row 9; P1-12, decision 7): no policy shows
 * their own context a row, so `readPastor` finds none there and records nothing. Staff read it in a context
 * made for `applications.read_pastor` (docs/slices/P1-13.md, decision 14).
 */
import { randomUUID } from 'node:crypto';

import type { Queryable } from '../context.ts';
import { C3Error, type JsonValue, type KeyRing } from './core.ts';
import { c3Helper } from './helper.ts';

export const pastor = c3Helper('pastor', 'application_pastor');

/**
 * The pastor's name and contact as they were sealed: an object under the names the applicant's form gives
 * them. The caller reads each field and checks its form.
 */
export type PastorDetails = Readonly<Record<string, JsonValue>>;

function isDetails(value: JsonValue): value is PastorDetails {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The pastor's contact of an application, opened; null when none was given or the context sees none. The
 * opening is recorded first, in the caller's transaction (P-161). Nothing opened, nothing recorded.
 */
export async function readPastor(
  client: Queryable,
  ring: KeyRing,
  applicationId: string,
): Promise<PastorDetails | null> {
  const result = (await client.query(
    `select id::text as id, key_id::text as key_id, sealed
       from application_pastor
      where application_id = $1`,
    [applicationId],
  )) as { rows: { id: string; key_id: string; sealed: Uint8Array }[] };
  const [row] = result.rows;
  if (row === undefined) return null;
  const value = await pastor.open(client, ring, {
    id: row.id,
    keyId: row.key_id,
    sealed: row.sealed,
  });
  if (!isDetails(value)) throw new C3Error('value');
  return value;
}

/**
 * Saves the group typed again whole: a new row under a new id, sealed under the kind's active key. The
 * applicant cannot see the row it replaces, so the database's trigger `c3_part_replace` removes it as the
 * new one arrives; an insert the policy refuses takes that removal back with it.
 */
export async function writePastor(
  client: Queryable,
  ring: KeyRing,
  applicationId: string,
  value: JsonValue,
  complete: boolean,
): Promise<void> {
  const id = randomUUID();
  const { keyId, sealed } = pastor.seal(ring, id, value);
  await client.query(
    `insert into application_pastor (id, application_id, key_id, sealed, complete)
     values ($1, $2, $3, $4, $5)`,
    [id, applicationId, keyId, sealed, complete],
  );
}
