/**
 * A person's requests to export or erase their data (docs/slices/P2-02.md, decision 8; POR-06; 03 §2
 * `data_request`). The person asks and withdraws in their own context; staff who hold `exports.people` for
 * the organisation list every request and mark one done in a context made for that permission. The table's
 * policies hold the same whoever wrote the statements (0034_portal.sql): these functions name the refusals.
 *
 * Every change is recorded by its action and the names of its fields; every list read is recorded with its
 * count.
 */
import { isId, normalId } from '@platform/core/access/scopes';
import { recordAccess, recordChange } from '@platform/db/records';

import type { Client } from '../application.ts';
import { PortalError } from './errors.ts';

export const REQUEST_KINDS = ['export', 'erasure'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

export const REQUEST_STATES = ['open', 'done', 'withdrawn'] as const;
export type RequestState = (typeof REQUEST_STATES)[number];

export function isRequestKind(value: unknown): value is RequestKind {
  return typeof value === 'string' && (REQUEST_KINDS as readonly string[]).includes(value);
}

/** One request, as its person sees it. */
export interface OwnRequest {
  id: string;
  kind: RequestKind;
  state: RequestState;
  /** ISO 8601. */
  createdAt: string;
  closedAt: string | null;
}

/** One request, as staff see it: with the names of its person and of whoever closed it. */
export interface StaffRequest extends OwnRequest {
  person: string;
  personName: string;
  /** The name of whoever closed it; null while it is open. */
  closedByName: string | null;
}

interface Row {
  id: string;
  kind: RequestKind;
  state: RequestState;
  created_at: Date | string;
  closed_at: Date | string | null;
}

function iso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

function ownOf(row: Row): OwnRequest {
  return {
    id: row.id,
    kind: row.kind,
    state: row.state,
    createdAt: iso(row.created_at),
    closedAt: row.closed_at === null ? null : iso(row.closed_at),
  };
}

/** The id an input names, or a refusal `invalid`. */
function idOf(value: unknown): string {
  const id = typeof value === 'string' ? normalId(value) : undefined;
  if (id === undefined) throw new PortalError('invalid');
  return id;
}

// ---------------------------------------------------------------------------------------------------------
// The person
// ---------------------------------------------------------------------------------------------------------

/** The person's own requests, the open ones first, the newest first. */
export async function listOwnRequests(client: Client, person: string): Promise<OwnRequest[]> {
  if (!isId(person)) return [];
  const { rows } = await client.query(
    `select id::text as id, kind, state, created_at, closed_at
       from data_request
      where person_id = $1
      order by state = 'open' desc, created_at desc, id`,
    [person],
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'data_request',
    filter: { person_id: person },
    rowCount: rows.length,
  });
  return (rows as Row[]).map(ownOf);
}

/**
 * Makes the person's request of `input.kind`. Refused: `invalid` for a kind that is none, `exists` when one
 * of that kind is open already. Gives the request made.
 */
export async function askRequest(
  client: Client,
  person: string,
  input: { kind: unknown },
): Promise<OwnRequest> {
  const { kind } = input;
  if (!isId(person) || !isRequestKind(kind)) throw new PortalError('invalid');
  const { rows } = await client.query(
    `insert into data_request (kind) values ($1)
       on conflict (person_id, kind) where state = 'open' do nothing
     returning id::text as id, kind, state, created_at, closed_at`,
    [kind],
  );
  const [row] = rows as Row[];
  if (row === undefined) throw new PortalError('exists');
  await recordChange(client, {
    action: 'data_request.ask',
    entity: 'data_request',
    entityId: row.id,
    fields: ['kind'],
  });
  return ownOf(row);
}

/**
 * Withdraws the person's open request `input.id`. Refused: `invalid` for a text that is no id, `not_found`
 * for a request that is not the person's, `closed` for one that is closed already.
 */
export async function withdrawRequest(
  client: Client,
  person: string,
  input: { id: unknown },
): Promise<OwnRequest> {
  if (!isId(person)) throw new PortalError('invalid');
  const id = idOf(input.id);
  const { rows } = await client.query(
    `update data_request set state = 'withdrawn', closed_by = $2
      where id = $1 and person_id = $2 and state = 'open'
     returning id::text as id, kind, state, created_at, closed_at`,
    [id, person],
  );
  const [row] = rows as Row[];
  if (row === undefined) {
    const { rows: found } = await client.query(
      `select state from data_request where id = $1 and person_id = $2`,
      [id, person],
    );
    throw new PortalError(found.length === 0 ? 'not_found' : 'closed');
  }
  await recordChange(client, {
    action: 'data_request.withdraw',
    entity: 'data_request',
    entityId: row.id,
    fields: ['state', 'closed_at', 'closed_by'],
  });
  return ownOf(row);
}

// ---------------------------------------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------------------------------------

/** The most requests the staff list draws: the open ones come first, so none of those is left out. */
export const STAFF_LIST_LIMIT = 200;

/**
 * Every request the context reaches, the open ones first, the newest first, with the names of their people
 * and of whoever closed them; at most `STAFF_LIST_LIMIT`.
 */
export async function listRequests(client: Client): Promise<StaffRequest[]> {
  const { rows } = await client.query(
    `select r.id::text as id, r.kind, r.state, r.created_at, r.closed_at, r.person_id::text as person,
            p.given_name || ' ' || p.family_name as person_name,
            c.given_name || ' ' || c.family_name as closed_by_name
       from data_request r
       join person p on p.id = r.person_id
       left join person c on c.id = r.closed_by
      order by r.state = 'open' desc, r.created_at desc, r.id
      limit $1`,
    [STAFF_LIST_LIMIT],
  );
  const list = (
    rows as (Row & { person: string; person_name: string; closed_by_name: string | null })[]
  ).map((row) => ({
    ...ownOf(row),
    person: row.person,
    personName: row.person_name,
    closedByName: row.closed_by_name,
  }));
  await recordAccess(client, {
    kind: 'read',
    subject: 'data_request',
    filter: {},
    rowCount: list.length,
  });
  return list;
}

/**
 * Marks the open request `input.id` done by `actor`, the staff member who sent the export or erased the
 * data. Refused: `invalid` for a text that is no id, `not_found` for a request the context does not reach,
 * `own` for the actor's own request, `closed` for one closed already.
 */
export async function closeRequest(
  client: Client,
  actor: string,
  input: { id: unknown },
): Promise<OwnRequest> {
  if (!isId(actor)) throw new PortalError('invalid');
  const id = idOf(input.id);
  const { rows: found } = await client.query(
    `select person_id::text as person, state from data_request where id = $1`,
    [id],
  );
  const [request] = found as { person: string; state: RequestState }[];
  if (request === undefined) throw new PortalError('not_found');
  if (request.person === actor) throw new PortalError('own');
  if (request.state !== 'open') throw new PortalError('closed');
  const { rows } = await client.query(
    `update data_request set state = 'done', closed_by = $2
      where id = $1 and state = 'open'
     returning id::text as id, kind, state, created_at, closed_at`,
    [id, actor],
  );
  const [row] = rows as Row[];
  // Closed by someone else between the two statements.
  if (row === undefined) throw new PortalError('closed');
  await recordChange(client, {
    action: 'data_request.close',
    entity: 'data_request',
    entityId: row.id,
    fields: ['state', 'closed_at', 'closed_by'],
  });
  return ownOf(row);
}
