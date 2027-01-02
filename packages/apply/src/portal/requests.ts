/**
 * A person's requests to export, erase or correct their data (docs/slices/P2-02.md, decision 8; docs/slices/P1-22.md,
 * section 3.9; POR-06; 03 §2 `data_request`). The person asks and withdraws in their own context; staff who hold
 * `exports.people` for the organisation list every request and mark one done in a context made for that permission, once
 * what it asks for was done (docs/slices/P1-22.md, repair 5): an export closes its request as it is made, an erasure as it
 * is carried out (0105_history.sql), and a correction, which somebody makes in the person's record, waits for the button.
 * The table's policies hold who may, whoever wrote the statements (0034_portal.sql): these functions name the refusals.
 *
 * A correction says what is wrong in the person's own words, which are personal data (0106_correction.sql): they are read
 * by the person and by the staff above, and go as the request is closed.
 *
 * Every change is recorded by its action and the names of its fields; every list read is recorded with its
 * count.
 */
import { isId, normalId } from '@platform/core/access/scopes';
import { recordAccess, recordChange } from '@platform/db/records';
import { charCount, normaliseText } from '@platform/forms/text';

import type { Client } from '../application.ts';
import { PortalError, RequestUndone, type RequestWork, WordsRefused } from './errors.ts';

export const REQUEST_KINDS = ['export', 'erasure', 'correction'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

export const REQUEST_STATES = ['open', 'done', 'withdrawn'] as const;
export type RequestState = (typeof REQUEST_STATES)[number];

export function isRequestKind(value: unknown): value is RequestKind {
  return typeof value === 'string' && (REQUEST_KINDS as readonly string[]).includes(value);
}

/** The most characters a person says with what is wrong, as `data_request_words` counts them. */
export const CORRECTION_LONGEST = 1000;

/** One request, as its person sees it. */
export interface OwnRequest {
  id: string;
  kind: RequestKind;
  /** What is wrong, of a correction that is open. */
  words: string | null;
  state: RequestState;
  /** ISO 8601. */
  createdAt: string;
  closedAt: string | null;
}

/** One request, as staff see it: with the names of its person and of whoever closed it. */
export interface StaffRequest extends OwnRequest {
  person: string;
  personName: string;
  /** When it is due, one month after it came (docs/plan/04-security-privacy.md): ISO 8601. */
  dueAt: string;
  /** The name of whoever closed it; null while it is open. */
  closedByName: string | null;
  /** What is still to do before it can be marked done; null when nothing is, and for a closed request. */
  work: RequestWork | null;
  /** Whether the person's data was erased: then nothing is left to copy, whatever they asked for. */
  erased: boolean;
}

interface Row {
  id: string;
  kind: RequestKind;
  words: string | null;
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
    words: row.words,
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

/** What is wrong, as it is kept, or `WordsRefused` without the words in it. */
function wordsOf(value: unknown): string {
  const read = normaliseText(typeof value === 'string' ? value : '', true);
  if ('error' in read) throw new WordsRefused(read.error);
  if (read.text === '') throw new WordsRefused('missing');
  if (charCount(read.text) > CORRECTION_LONGEST) throw new WordsRefused('long');
  return read.text;
}

// ---------------------------------------------------------------------------------------------------------
// The person
// ---------------------------------------------------------------------------------------------------------

/** The person's own requests, the open ones first, the newest first. */
export async function listOwnRequests(client: Client, person: string): Promise<OwnRequest[]> {
  if (!isId(person)) return [];
  const { rows } = await client.query(
    `select id::text as id, kind, words, state, created_at, closed_at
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
 * Makes the person's request of `input.kind`, a correction with `input.words`. Refused: `invalid` for a kind that is
 * none, `WordsRefused` for a correction that does not say what is wrong, `exists` when one of that kind is open already.
 * Gives the request made.
 */
export async function askRequest(
  client: Client,
  person: string,
  input: { kind: unknown; words?: unknown },
): Promise<OwnRequest> {
  const { kind } = input;
  if (!isId(person) || !isRequestKind(kind)) throw new PortalError('invalid');
  const words = kind === 'correction' ? wordsOf(input.words) : null;
  const { rows } = await client.query(
    `insert into data_request (kind, words) values ($1, $2)
       on conflict (person_id, kind) where state = 'open' do nothing
     returning id::text as id, kind, words, state, created_at, closed_at`,
    [kind, words],
  );
  const [row] = rows as Row[];
  if (row === undefined) throw new PortalError('exists');
  await recordChange(client, {
    action: 'data_request.ask',
    entity: 'data_request',
    entityId: row.id,
    fields: words === null ? ['kind'] : ['kind', 'words'],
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
     returning id::text as id, kind, words, state, created_at, closed_at`,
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
 * What is still to do of the request `r` of a statement, for a context made for `exports.people`: a request to export
 * waits for a file that is still kept, a request to erase for the erasure to be carried out. Of a person already
 * erased there is nothing left to copy. Whether a correction is made only whoever makes it can say.
 */
const WORK = `case
         when exists (select from erasure x where x.person_id = r.person_id and x.state = 'done') then null
         when r.kind = 'correction' then null
         when r.kind = 'export' then
           case when exists (
             select from data_export e where e.request_id = r.id and e.expires_at > now()
           ) then null else 'copy' end
         when exists (select from erasure x where x.person_id = r.person_id) then 'erasing'
         else 'erase'
       end`;

/** What is still to do of the request `id` before it can be marked done; null when nothing is. */
export async function requestWork(client: Client, id: string): Promise<RequestWork | null> {
  const { rows } = await client.query(
    `select ${WORK} as work from data_request r where r.id = $1`,
    [id],
  );
  const [row] = rows as { work: RequestWork | null }[];
  return row?.work ?? null;
}

/**
 * Every request the context reaches: the open ones first, by the day they are due, so that a late one stands first, then
 * the closed ones, the newest first; with the names of their people and of whoever closed them; at most
 * `STAFF_LIST_LIMIT`. The month of each is counted by the days of `zone`, the organisation's, whatever the zone of the
 * database: a request that came in the first hours of 31 January is due on the last day of February there.
 */
export async function listRequests(client: Client, zone = 'UTC'): Promise<StaffRequest[]> {
  const { rows } = await client.query(
    `select r.id::text as id, r.kind, r.words, r.state, r.created_at, r.closed_at, r.person_id::text as person,
            p.given_name || ' ' || p.family_name as person_name,
            (r.created_at at time zone $2 + interval '1 month') at time zone $2 as due_at,
            c.given_name || ' ' || c.family_name as closed_by_name,
            case when r.state = 'open' then ${WORK} end as work,
            exists (select from erasure x where x.person_id = r.person_id and x.state = 'done') as erased
       from data_request r
       join person p on p.id = r.person_id
       left join person c on c.id = r.closed_by
      order by r.state = 'open' desc, case when r.state = 'open' then r.created_at end, r.created_at desc, r.id
      limit $1`,
    [STAFF_LIST_LIMIT, zone],
  );
  const list = (
    rows as (Row & {
      person: string;
      person_name: string;
      due_at: Date | string;
      closed_by_name: string | null;
      work: RequestWork | null;
      erased: boolean;
    })[]
  ).map((row) => ({
    ...ownOf(row),
    person: row.person,
    personName: row.person_name,
    dueAt: iso(row.due_at),
    closedByName: row.closed_by_name,
    work: row.work,
    erased: row.erased,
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
 * Marks the open request `input.id` done by `actor`. Refused: `invalid` for a text that is no id, `not_found` for a
 * request the context does not reach, `own` for the actor's own request, `closed` for one closed already, and
 * `RequestUndone`, which says what is still to do, while the copy is not made or the data not erased: the person is
 * told that a closed request was answered.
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
  const work = await requestWork(client, id);
  if (work !== null) throw new RequestUndone(work);
  const { rows } = await client.query(
    `update data_request set state = 'done', closed_by = $2
      where id = $1 and state = 'open'
     returning id::text as id, kind, words, state, created_at, closed_at`,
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
