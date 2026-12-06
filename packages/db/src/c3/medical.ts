/**
 * Medical details of an applicant.
 *
 * The one source file, beside its migration, that names the table `application_medical`
 * (docs/slices/P0-10.md, decision 12). One row per application: medical needs, allergies and diet, sealed
 * whole (docs/slices/P1-12.md, decision 7). The applicant reads and changes their own row; staff's reader
 * is P1-13's.
 */
import { randomUUID } from 'node:crypto';

import type { Queryable } from '../context.ts';
import type { JsonValue, KeyRing } from './core.ts';
import { c3Helper } from './helper.ts';

export const medical = c3Helper('medical', 'application_medical');

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/**
 * The application's medical answers, opened, and whether they passed the rules of sending when they were
 * saved; null when none were saved or the context sees none. The opening is recorded first, in the
 * caller's transaction (P-161). Nothing opened, nothing recorded.
 */
export async function readMedical(
  client: Queryable,
  ring: KeyRing,
  applicationId: string,
): Promise<{ value: JsonValue; complete: boolean } | null> {
  const [row] = rowsOf<{ id: string; key_id: string; sealed: Uint8Array; complete: boolean }>(
    await client.query(
      `select id::text as id, key_id::text as key_id, sealed, complete
         from application_medical
        where application_id = $1`,
      [applicationId],
    ),
  );
  if (row === undefined) return null;
  const value = await medical.open(client, ring, {
    id: row.id,
    keyId: row.key_id,
    sealed: row.sealed,
  });
  return { value, complete: row.complete };
}

/**
 * Saves the application's medical answers, sealed under the kind's active key. The row keeps its id when
 * it is changed, since the seal is bound to it; a first save makes the id before sealing. A row the
 * context may not change is left to the database to refuse: the update then touches nothing, and the
 * insert that follows is refused by the table's policy.
 */
export async function writeMedical(
  client: Queryable,
  ring: KeyRing,
  applicationId: string,
  value: JsonValue,
  complete: boolean,
): Promise<void> {
  const [existing] = rowsOf<{ id: string }>(
    await client.query(`select id::text as id from application_medical where application_id = $1`, [
      applicationId,
    ]),
  );
  if (existing !== undefined) {
    const { keyId, sealed } = medical.seal(ring, existing.id, value);
    const updated = rowsOf<{ id: string }>(
      await client.query(
        `update application_medical
            set key_id = $3, sealed = $4, complete = $5, updated_at = now()
          where id = $1 and application_id = $2
          returning id`,
        [existing.id, applicationId, keyId, sealed, complete],
      ),
    );
    if (updated.length > 0) return;
  }
  const id = randomUUID();
  const { keyId, sealed } = medical.seal(ring, id, value);
  await client.query(
    `insert into application_medical (id, application_id, key_id, sealed, complete)
     values ($1, $2, $3, $4, $5)`,
    [id, applicationId, keyId, sealed, complete],
  );
}
