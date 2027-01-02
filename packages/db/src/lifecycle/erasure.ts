/**
 * The erasure of one person's personal data (docs/slices/P4-02.md, part 2 and choices 1 to 4; ADM-04
 * "individual erasure on request"; 04 §4.7). Decided in a context made for `seasons.delete_data` held for the
 * organisation, never of oneself, after the page has named what goes and what stays and the route has asked
 * for a recent sign-in; carried out by the worker's `retention` lane through `erasure_carry_out` of
 * 0055_data_lifecycle.sql, which audits what it removed under the job's name.
 */
import type { Queryable } from '../context.ts';
import { recordAccess, recordChange } from '../records.ts';
import { LifecycleError } from './errors.ts';
import { idOf, iso, optionalIdOf, rowsOf } from './shared.ts';
import type { ErasureState } from './subject.ts';

export interface ErasureRow {
  id: string;
  person: string;
  personName: string;
  request: string | null;
  decidedByName: string;
  state: ErasureState;
  /** ISO 8601. */
  decidedAt: string;
  doneAt: string | null;
  /** Rows removed by table, once done. */
  removed: Readonly<Record<string, number>>;
}

interface ErasureDbRow {
  id: string;
  person: string;
  person_name: string;
  request: string | null;
  decided_by_name: string;
  state: ErasureState;
  decided_at: Date | string;
  done_at: Date | string | null;
  removed: Record<string, number>;
}

const ERASURE_COLUMNS = `e.id::text as id, e.person_id::text as person,
       p.given_name || ' ' || p.family_name as person_name, e.request_id::text as request,
       d.given_name || ' ' || d.family_name as decided_by_name, e.state, e.decided_at, e.done_at,
       e.removed`;

function erasureOf(row: ErasureDbRow): ErasureRow {
  return {
    id: row.id,
    person: row.person,
    personName: row.person_name,
    request: row.request,
    decidedByName: row.decided_by_name,
    state: row.state,
    decidedAt: iso(row.decided_at),
    doneAt: row.done_at === null ? null : iso(row.done_at),
    removed: row.removed,
  };
}

/** An erasure decided, with the account that signed in as its person, whose sessions the caller drops. */
export interface Decided {
  erasure: ErasureRow;
  account: string | null;
}

/**
 * Decides the erasure of `input.person`, answering `input.request` when one is named; the `retention` lane
 * carries it out. Refused: `invalid` for an id that is none, `own` for the actor themself, `not_found` for a
 * person or a request the context does not reach, `mismatch` for a request that is not this person's
 * request to erase, `exists` when the person's erasure is decided already.
 */
export async function decideErasure(
  client: Queryable,
  actor: string,
  input: { person: unknown; request?: unknown },
): Promise<Decided> {
  const person = idOf(input.person);
  const request = optionalIdOf(input.request);
  if (person === actor) throw new LifecycleError('own');
  const [found] = rowsOf<{ account: string | null }>(
    await client.query(`select account_sub as account from person where id = $1`, [person]),
  );
  if (found === undefined) throw new LifecycleError('not_found');
  if (request !== undefined) {
    const [asked] = rowsOf<{ person: string; kind: string }>(
      await client.query(
        `select r.person_id::text as person, r.kind
           from data_request r where r.id = $1`,
        [request],
      ),
    );
    if (asked === undefined) throw new LifecycleError('not_found');
    if (asked.person !== person || asked.kind !== 'erasure') throw new LifecycleError('mismatch');
  }
  const [made] = rowsOf<{ id: string }>(
    await client.query(
      `insert into erasure (person_id, request_id) values ($1, $2)
         on conflict (person_id) do nothing
       returning id::text as id`,
      [person, request ?? null],
    ),
  );
  if (made === undefined) throw new LifecycleError('exists');
  await recordChange(client, {
    action: 'erasure.decide',
    entity: 'erasure',
    entityId: made.id,
    fields: request === undefined ? ['person_id'] : ['person_id', 'request_id'],
  });
  const [row] = rowsOf<ErasureDbRow>(
    await client.query(
      `select ${ERASURE_COLUMNS}
         from erasure e join person p on p.id = e.person_id join person d on d.id = e.decided_by
        where e.id = $1`,
      [made.id],
    ),
  );
  if (row === undefined) throw new LifecycleError('not_found');
  return { erasure: erasureOf(row), account: found.account };
}

/** The most erasures the page lists. */
export const ERASURES_LISTED = 50;

/** The erasures the context reaches, newest first. Recorded as a read. */
export async function listErasures(client: Queryable): Promise<ErasureRow[]> {
  const rows = rowsOf<ErasureDbRow>(
    await client.query(
      `select ${ERASURE_COLUMNS}
         from erasure e join person p on p.id = e.person_id join person d on d.id = e.decided_by
        order by e.decided_at desc, e.id
        limit $1`,
      [ERASURES_LISTED],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'erasure',
    filter: {},
    rowCount: rows.length,
  });
  return rows.map(erasureOf);
}

/** One erasure carried out: its id, its person, and the keys of the files it freed in the private store. */
export interface CarriedOut {
  erasure: string;
  person: string;
  files: string[];
}

/**
 * Carries out every scheduled erasure, in a transaction of the system context `retention` (the function
 * does nothing in any other), and writes their number beside the daily rules.
 */
export async function carryOutErasures(client: Queryable): Promise<CarriedOut[]> {
  const rows = rowsOf<{ erasure: string; person: string; files: string[] | null }>(
    await client.query(
      `select erasure::text as erasure, person::text as person, files from erasure_carry_out()`,
    ),
  );
  await client.query(`select erasure_record_run($1)`, [rows.length]);
  return rows.map((row) => ({ erasure: row.erasure, person: row.person, files: row.files ?? [] }));
}

/** One public copy of a deleted asset still to be deleted, and whether a published asset names the same file. */
export interface ErasedCopy {
  id: string;
  /** Its name in the public store. */
  name: string;
  used: boolean;
}

/**
 * The public copies that the erasures of people and seasons left to be deleted (0109_erased_public_files.sql), the
 * oldest first; none outside the system context `retention`. Whether a file is used is asked under the lock of the
 * public store, so that the answer holds until the transaction ends.
 */
export async function listErasedCopies(client: Queryable): Promise<ErasedCopy[]> {
  return rowsOf<ErasedCopy>(
    await client.query('select id::text as id, name, used from erased_public_files()'),
  );
}

/** Forgets copies whose files were deleted, or stay for a published asset that names them. */
export async function forgetErasedCopies(client: Queryable, ids: readonly string[]): Promise<void> {
  await client.query('select erased_public_files_done($1::uuid[])', [ids]);
}
