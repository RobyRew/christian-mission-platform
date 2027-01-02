/**
 * The moment an account was signed out on every device (docs/slices/P2-02.md, decision 7;
 * migrations/0111_signed_out_everywhere.sql). This module carries bytes: the mark of an account is made by `app`
 * (apps/app/src/signed-out.ts), under a key the database never has. The first three run in no context, on a connection
 * of `app_rw`.
 */
import type { Queryable } from './context.ts';

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** Keeps that the account is signed out on every device from now on, in place of an earlier moment. */
export async function keepSignedOut(client: Queryable, account: Uint8Array): Promise<void> {
  await client.query('select signed_out_keep($1)', [account]);
}

/**
 * Whether the account was signed out on every device after it authenticated at `authenticatedAt`, in milliseconds;
 * also when that is not known (`null`). The moment is read to the second, as the sign-in service gives its own.
 */
export async function signedOutSince(
  client: Queryable,
  account: Uint8Array,
  authenticatedAt: number | null,
): Promise<boolean> {
  const at = authenticatedAt === null ? null : new Date(authenticatedAt);
  const [row] = rowsOf<{ refused: boolean }>(
    await client.query('select signed_out_since($1, $2) as refused', [account, at]),
  );
  return row?.refused === true;
}

/** Forgets the moment of an account whose person is erased. */
export async function forgetSignedOut(client: Queryable, account: Uint8Array): Promise<void> {
  await client.query('select signed_out_forget($1)', [account]);
}

/**
 * Removes the moments past their time and gives how many. Under the system context `retention`, on a connection of
 * `worker_rw`; refused under any other.
 */
export async function removeSignedOut(client: Queryable): Promise<number> {
  const [row] = rowsOf<{ removed: number }>(
    await client.query('select signed_out_remove() as removed'),
  );
  return row?.removed ?? 0;
}
