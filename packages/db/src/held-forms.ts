/**
 * What was typed in a form whose act asks a fresh sign-in, held while the person is at the sign-in service
 * (docs/slices/P1-22.md, 3.1; migrations/0087_held_form.sql). This module carries bytes: the marks and the seal are
 * made by `app` (apps/app/src/held-form.ts), under keys the database never has.
 */
import type { Queryable } from './context.ts';

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** One form to hold: the mark it is found by, the mark its holder is counted by, and its sealed fields. */
export interface HeldRow {
  mark: Uint8Array;
  holderMark: Uint8Array;
  sealed: Uint8Array;
}

/**
 * Holds a form for 15 minutes in place of what was held for the same mark. A holder has the five latest; the ones
 * before them go. Runs in no context, on a connection of `app_rw`.
 */
export async function keepHeldForm(client: Queryable, row: HeldRow): Promise<void> {
  await client.query('select held_form_keep($1, $2, $3)', [row.mark, row.holderMark, row.sealed]);
}

/** The sealed fields held for a mark, given once and removed; `undefined` when none is held or its time is over. */
export async function takeHeldForm(
  client: Queryable,
  mark: Uint8Array,
): Promise<Uint8Array | undefined> {
  const [row] = rowsOf<{ sealed: Uint8Array | null }>(
    await client.query('select held_form_take($1) as sealed', [mark]),
  );
  return row?.sealed ?? undefined;
}

/**
 * Removes what is held past its 15 minutes and gives how many. Under the system context `retention`, on a
 * connection of `worker_rw`; refused under any other.
 */
export async function removeHeldForms(client: Queryable): Promise<number> {
  const [row] = rowsOf<{ removed: number }>(
    await client.query('select held_form_remove() as removed'),
  );
  return row?.removed ?? 0;
}
