/**
 * What an applicant's pastor wrote.
 *
 * The one source file, beside its migration, that names the table `application_pastor`
 * (docs/slices/P0-10.md, decision 12). One row per application: the pastor's name and contact, sealed whole
 * (docs/slices/P1-12.md, decision 7).
 *
 * The applicant writes the group and never reads it back (03 §5 row 9; P1-12, decision 7): this module has
 * no query that selects a row, the kind's helper opens only a row handed to it, and the applicant's own
 * context has no policy that selects one. Staff's reader is P1-13's.
 */
import { randomUUID } from 'node:crypto';

import type { Queryable } from '../context.ts';
import type { JsonValue, KeyRing } from './core.ts';
import { c3Helper } from './helper.ts';

export const pastor = c3Helper('pastor', 'application_pastor');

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
