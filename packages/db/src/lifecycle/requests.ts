/**
 * One request about a person's data as staff handle it (docs/slices/P4-02.md, part 4): read in a context
 * made for `exports.people` held for the organisation, with the names of its person and of whoever closed
 * it. The list and the closing are P2-02's (`packages/apply/src/portal/requests.ts`). Reading one is
 * recorded as a read.
 */
import type { Queryable } from '../context.ts';
import { recordAccess } from '../records.ts';
import { LifecycleError } from './errors.ts';
import { idOf, iso, rowsOf } from './shared.ts';

export interface RequestDetail {
  id: string;
  person: string;
  personName: string;
  kind: 'export' | 'erasure' | 'correction';
  state: 'open' | 'done' | 'withdrawn';
  /** ISO 8601. */
  createdAt: string;
  closedAt: string | null;
  closedByName: string | null;
}

/** The request `input.id`. Refused: `invalid` for a text that is no id, `not_found` for one out of reach. */
export async function readRequest(
  client: Queryable,
  input: { id: unknown },
): Promise<RequestDetail> {
  const id = idOf(input.id);
  const [row] = rowsOf<{
    id: string;
    person: string;
    person_name: string;
    kind: 'export' | 'erasure' | 'correction';
    state: 'open' | 'done' | 'withdrawn';
    created_at: Date | string;
    closed_at: Date | string | null;
    closed_by_name: string | null;
  }>(
    await client.query(
      `select r.id::text as id, r.person_id::text as person,
              p.given_name || ' ' || p.family_name as person_name, r.kind, r.state, r.created_at,
              r.closed_at, c.given_name || ' ' || c.family_name as closed_by_name
         from data_request r
         join person p on p.id = r.person_id
         left join person c on c.id = r.closed_by
        where r.id = $1`,
      [id],
    ),
  );
  if (row === undefined) throw new LifecycleError('not_found');
  await recordAccess(client, {
    kind: 'read',
    subject: 'data_request',
    filter: { id },
    rowCount: 1,
  });
  return {
    id: row.id,
    person: row.person,
    personName: row.person_name,
    kind: row.kind,
    state: row.state,
    createdAt: iso(row.created_at),
    closedAt: row.closed_at === null ? null : iso(row.closed_at),
    closedByName: row.closed_by_name,
  };
}
