/**
 * A guardian's details and the evidence of their consent.
 *
 * The one source file, beside its migration, that names the table `application_guardian`
 * (docs/slices/P0-10.md, decision 12). An application has at most one `details` row (the guardian's name,
 * relationship, phone, email and language, as the applicant typed them) and any number of `evidence` rows,
 * each the evidence of one consent, kept as written (docs/slices/P1-12.md, decisions 7 and 22).
 *
 * The applicant writes the details and never reads them back (03 §5 row 9; P1-12, decision 7): no policy
 * shows their own context a row, so the two readers below find none there and record nothing. Staff read the
 * details and the evidence in a context made for `applications.read_guardian` (docs/slices/P1-13.md,
 * decision 14). `openGuardianForRequest` opens the details for the guardian's email, through the definer
 * function `guardian_request_details`, under the context `guardian-consent`; `openGuardianForInvitation` does so for
 * the invitation of somebody under 18 to a season (0102_everyone.sql).
 */
import { randomUUID } from 'node:crypto';

import type { Queryable } from '../context.ts';
import { C3Error, type JsonValue, type KeyRing } from './core.ts';
import { c3Helper } from './helper.ts';

export const guardian = c3Helper('guardian', 'application_guardian');

/** The context under which the details are opened for a request (03 §3). */
const REQUEST_CONTEXT = 'guardian-consent';

/**
 * The guardian's details as they were sealed: an object under the names the applicant's form gives them.
 * The caller reads each field and checks its form.
 */
export type GuardianDetails = Readonly<Record<string, JsonValue>>;

/** A request for the details made outside the context `guardian-consent`. Holds no value. */
export class GuardianRequestError extends Error {
  constructor() {
    super("The guardian's details are opened only under the context guardian-consent");
    this.name = 'GuardianRequestError';
  }
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function isDetails(value: JsonValue): value is GuardianDetails {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Saves the details typed again whole: a new `details` row under a new id, sealed under the kind's active
 * key. The applicant cannot see the row it replaces, so the database's trigger `c3_part_replace` removes
 * it as the new one arrives; an insert the policy refuses takes that removal back with it.
 */
export async function writeGuardianDetails(
  client: Queryable,
  ring: KeyRing,
  applicationId: string,
  value: JsonValue,
  complete: boolean,
): Promise<void> {
  const id = randomUUID();
  const { keyId, sealed } = guardian.seal(ring, id, value);
  await client.query(
    `insert into application_guardian (id, application_id, part, key_id, sealed, complete)
     values ($1, $2, 'details', $3, $4, $5)`,
    [id, applicationId, keyId, sealed, complete],
  );
}

/**
 * The details of a request (decision 22), opened: of an application of `person`, a minor's, sent and not
 * yet decided; null when there is none. Refused before anything is read outside the context
 * `guardian-consent`. The opening is recorded first, under that system context (P-161). The values are for
 * the guardian's email alone, never for a page or a log.
 *
 * `ready`, when given, runs after the details row is found and before the opening is recorded, while the
 * request's lock that `guardian_request_details` takes is held for the rest of the transaction: the caller
 * checks there what decides whether the details are needed at all (P1-12, ruling 20), and what it throws
 * ends the call with nothing opened and nothing recorded.
 */
export async function openGuardianForRequest(
  client: Queryable,
  ring: KeyRing,
  applicationId: string,
  person: string,
  ready?: () => Promise<void>,
): Promise<GuardianDetails | null> {
  const [context] = rowsOf<{ system: string | null }>(
    await client.query(`select public.ctx_system() as system`),
  );
  if (context?.system !== REQUEST_CONTEXT) throw new GuardianRequestError();
  const [row] = rowsOf<{ id: string; key_id: string; sealed: Uint8Array }>(
    await client.query(
      `select id::text as id, key_id::text as key_id, sealed
         from guardian_request_details($1, $2)`,
      [applicationId, person],
    ),
  );
  if (row === undefined) return null;
  if (ready !== undefined) await ready();
  const value = await guardian.open(client, ring, {
    id: row.id,
    keyId: row.key_id,
    sealed: row.sealed,
  });
  if (!isDetails(value)) throw new C3Error('value');
  return value;
}

/**
 * The details of the parent an invitation to a season was just taken for (`invitation_guardian`, 0102_everyone.sql),
 * opened; null when the invitation is no parent's or is older than a sending takes. Refused before anything is read
 * outside the context `guardian-consent`, and recorded under it. The values are for the parent's email alone.
 */
export async function openGuardianForInvitation(
  client: Queryable,
  ring: KeyRing,
  invitation: string,
): Promise<GuardianDetails | null> {
  const [context] = rowsOf<{ system: string | null }>(
    await client.query(`select public.ctx_system() as system`),
  );
  if (context?.system !== REQUEST_CONTEXT) throw new GuardianRequestError();
  const [row] = rowsOf<{ id: string; key_id: string; sealed: Uint8Array }>(
    await client.query(
      `select id::text as id, key_id::text as key_id, sealed from invitation_guardian($1)`,
      [invitation],
    ),
  );
  if (row === undefined) return null;
  const value = await guardian.open(client, ring, {
    id: row.id,
    keyId: row.key_id,
    sealed: row.sealed,
  });
  if (!isDetails(value)) throw new C3Error('value');
  return value;
}

/**
 * Seals the evidence of a consent for the row of this id, for the caller of the definer function that
 * writes it (`guardian_request_confirm`), which makes the id first since the seal is bound to it.
 */
export function sealGuardianEvidence(
  ring: KeyRing,
  rowId: string,
  value: JsonValue,
): { keyId: string; sealed: Uint8Array } {
  return guardian.seal(ring, rowId, value);
}

/**
 * Writes the evidence of a consent staff record by phone or on paper (decision 22), sealed under the
 * kind's active key, and gives the new row's id. The table's policy admits it only under a context made
 * for `applications.record_consent` that reaches the application's season.
 */
export async function insertGuardianEvidence(
  client: Queryable,
  ring: KeyRing,
  evidence: { applicationId: string; value: JsonValue },
): Promise<string> {
  const id = randomUUID();
  const { keyId, sealed } = guardian.seal(ring, id, evidence.value);
  await client.query(
    `insert into application_guardian (id, application_id, part, key_id, sealed, complete)
     values ($1, $2, 'evidence', $3, $4, true)`,
    [id, evidence.applicationId, keyId, sealed],
  );
  return id;
}

/**
 * The guardian's details of an application, opened; null when none were given or the context sees none. The
 * opening is recorded first, in the caller's transaction (P-161). Nothing opened, nothing recorded.
 */
export async function readGuardianDetails(
  client: Queryable,
  ring: KeyRing,
  applicationId: string,
): Promise<GuardianDetails | null> {
  const [row] = rowsOf<{ id: string; key_id: string; sealed: Uint8Array }>(
    await client.query(
      `select id::text as id, key_id::text as key_id, sealed
         from application_guardian
        where application_id = $1 and part = 'details'`,
      [applicationId],
    ),
  );
  if (row === undefined) return null;
  const value = await guardian.open(client, ring, {
    id: row.id,
    keyId: row.key_id,
    sealed: row.sealed,
  });
  if (!isDetails(value)) throw new C3Error('value');
  return value;
}

/** The evidence of one consent, opened: how it was given, and for one staff recorded their note. */
export interface GuardianEvidence {
  id: string;
  value: GuardianDetails;
  createdAt: Date;
}

/**
 * Every evidence of a guardian's consent for an application, opened, the newest first; none when none was
 * recorded or the context sees none. All are opened under one record, which names the application; with no
 * row nothing is opened and nothing recorded.
 */
export async function readGuardianEvidence(
  client: Queryable,
  ring: KeyRing,
  applicationId: string,
): Promise<GuardianEvidence[]> {
  const rows = rowsOf<{ id: string; key_id: string; sealed: Uint8Array; created_at: Date }>(
    await client.query(
      `select id::text as id, key_id::text as key_id, sealed, created_at
         from application_guardian
        where application_id = $1 and part = 'evidence'
        order by created_at desc, id desc`,
      [applicationId],
    ),
  );
  if (rows.length === 0) return [];
  const values = await guardian.openMany(
    client,
    ring,
    rows.map((row) => ({ id: row.id, keyId: row.key_id, sealed: row.sealed })),
    'read',
    { application_id: applicationId },
  );
  return rows.map((row, index) => {
    const value = values[index];
    if (value === undefined || !isDetails(value)) throw new C3Error('value');
    return { id: row.id, value, createdAt: row.created_at };
  });
}
