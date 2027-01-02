/**
 * The history (docs/slices/P2-13.md; docs/slices/P1-22.md, 3.9; ADM-05, SYS-03): the changes and the reads and exports
 * of personal data as one list, the newest first, through `history_trail` and `audit_actors` (0105_history.sql,
 * 0044_reports.sql), which give nothing without `audit.read` in the context. A list names people, so each reading of it
 * is itself recorded, with its filter and its number of rows: the System Admin's like anyone else's.
 *
 * A filter comes from the address (ADM-07), so that a link reproduces the view. Each field is read by its own rule; one
 * that does not pass is `ReportError('invalid', [field])`. What a thing is recorded by (`Reach.starts`, `subjects`)
 * and which identifiers belong to a person (`Reach.things`) the caller says: the words of the first are the page's, and
 * the second are found under the permission that opens each.
 */
import { normalId } from '@platform/core/access/scopes';

import type { Queryable } from '../context.ts';
import { type AccessFilter, recordAccess } from '../records.ts';
import { ReportError } from './errors.ts';

/** The rows of one piece of the history on its page, and the most the database gives at once. */
export const HISTORY_PAGE = 50;
export const HISTORY_MOST = 200;

/** What a list may show, in the order of its chips. */
export const HISTORY_SHOWS = ['everything', 'changes', 'opened', 'exported', 'reasons'] as const;
export type HistoryShow = (typeof HISTORY_SHOWS)[number];

/** The two kinds of a read record. */
export type AccessKind = 'read' | 'export';

/** A thing the list may be narrowed to, by its key. */
const KEY = /^[a-z][a-z0-9_]{0,59}$/;
const DATE = /^[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])$/;
/** The last row of the piece before: its list and its number. */
const CURSOR = /^[cr][1-9][0-9]{0,17}$/;

export interface HistoryFilter {
  show: HistoryShow;
  /** Who did it, and whom it is about. */
  who?: string;
  about?: string;
  /** What it was done to, by the key the page gives a thing. */
  what?: string;
  /** The first day and the last one, `YYYY-MM-DD`. */
  from?: string;
  to?: string;
  /** The last row of the piece before: the piece begins after it. */
  before?: string;
}

function given(params: URLSearchParams, name: string): string | undefined {
  const value = params.get(name)?.trim();
  return value === undefined || value === '' ? undefined : value;
}

function personOf(params: URLSearchParams, name: string): string | undefined {
  const value = given(params, name);
  if (value === undefined) return undefined;
  const id = normalId(value);
  if (id === undefined) throw new ReportError('invalid', [name]);
  return id;
}

function formOf(params: URLSearchParams, name: string, form: RegExp): string | undefined {
  const value = given(params, name);
  if (value !== undefined && !form.test(value)) throw new ReportError('invalid', [name]);
  return value;
}

function dayOf(params: URLSearchParams, name: string): string | undefined {
  const value = formOf(params, name, DATE);
  // The 31st of a month that has none is no day.
  if (value !== undefined && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    throw new ReportError('invalid', [name]);
  }
  return value;
}

/** The filter an address names. A span is read either way round. */
export function historyFilterOf(params: URLSearchParams): HistoryFilter {
  const shown = given(params, 'show') ?? 'everything';
  const show = HISTORY_SHOWS.find((each) => each === shown);
  if (show === undefined) throw new ReportError('invalid', ['show']);
  const who = personOf(params, 'who');
  const about = personOf(params, 'about');
  const what = formOf(params, 'what', KEY);
  const days = [dayOf(params, 'from'), dayOf(params, 'to')] as const;
  const [from, to] =
    days[0] !== undefined && days[1] !== undefined && days[0] > days[1] ? [days[1], days[0]] : days;
  const before = formOf(params, 'before', CURSOR);
  return {
    show,
    ...(who === undefined ? {} : { who }),
    ...(about === undefined ? {} : { about }),
    ...(what === undefined ? {} : { what }),
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
    ...(before === undefined ? {} : { before }),
  };
}

/** What the caller finds for a filter: what a thing is recorded by, and what belongs to a person. */
export interface Reach {
  /** How the actions begin, and the subjects of the reads, the list is narrowed to. */
  starts?: readonly string[] | undefined;
  subjects?: readonly string[] | undefined;
  /** The identifiers of whom it is about. */
  things?: readonly string[] | undefined;
  /** Subjects left out. */
  without?: readonly string[] | undefined;
  /** The subjects of the private answers, which a reason may open. */
  sealed: readonly string[];
  /** The zone a day of the filter is one of. */
  zone: string;
}

/** Who did something: a person by their name, or a named system context. */
export interface RecordActor {
  person: string | null;
  givenName: string | null;
  familyName: string | null;
  system: string | null;
}

/** The record of a change. */
export interface ChangeRow extends RecordActor {
  source: 'change';
  id: string;
  at: Date;
  action: string;
  entity: string;
  entityId: string | null;
  fields: string[];
}

/** The record of a read or of an export. */
export interface AccessRow extends RecordActor {
  source: 'read';
  id: string;
  at: Date;
  kind: AccessKind;
  subject: string;
  filter: Record<string, unknown>;
  rowCount: number;
}

export type HistoryRow = ChangeRow | AccessRow;

export interface TrailPage {
  rows: HistoryRow[];
  /** The place the next piece begins at, when there is one. */
  next: string | undefined;
}

interface TrailDbRow {
  source: 'change' | 'read';
  id: string;
  occurred_at: Date;
  actor_person: string | null;
  actor_system: string | null;
  given_name: string | null;
  family_name: string | null;
  act: string;
  thing: string;
  entity_id: string | null;
  fields: string[];
  filter: Record<string, unknown> | null;
  row_count: number | null;
}

function rowOf(row: TrailDbRow): HistoryRow {
  const actor = {
    at: row.occurred_at,
    person: row.actor_person,
    givenName: row.given_name,
    familyName: row.family_name,
    system: row.actor_system,
  };
  return row.source === 'change'
    ? {
        ...actor,
        source: 'change',
        id: `c${row.id}`,
        action: row.act,
        entity: row.thing,
        entityId: row.entity_id,
        fields: row.fields,
      }
    : {
        ...actor,
        source: 'read',
        id: `r${row.id}`,
        kind: row.act as AccessKind,
        subject: row.thing,
        filter: row.filter ?? {},
        rowCount: row.row_count ?? 0,
      };
}

/**
 * What the record of a reading names of a filter: its fields as given, never a name, and neither `everything`, which
 * narrows nothing, nor the place `before` (docs/hardening.md, P2-13), which is a row of the piece before.
 */
function recordedFilter(filter: HistoryFilter): AccessFilter {
  const { show, who, about, what, from, to } = filter;
  return Object.fromEntries(
    Object.entries({
      show: show === 'everything' ? undefined : show,
      who,
      about,
      what,
      from,
      to,
    }).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}

/** One piece of the history under `filter`. Called under the context of `audit.read`; it records nothing. */
async function pieceOf(
  client: Queryable,
  filter: HistoryFilter,
  reach: Reach,
  most: number,
): Promise<TrailPage> {
  const { rows } = (await client.query(
    `select source, id::text as id, occurred_at, actor_person::text as actor_person, actor_system, given_name,
            family_name, act, thing, entity_id, fields, filter, row_count
       from history_trail(
         $1, $2::uuid, $3::text[], $4::text[], $5::uuid, $6::text[], $7::text[], $8::text[],
         $9::date::timestamp at time zone $11, ($10::date + 1)::timestamp at time zone $11, $12, $13::integer
       )`,
    [
      filter.show,
      filter.who ?? null,
      reach.starts ?? null,
      reach.subjects ?? null,
      filter.about ?? null,
      reach.things ?? null,
      reach.without ?? null,
      reach.sealed,
      filter.from ?? null,
      filter.to ?? null,
      reach.zone,
      filter.before ?? null,
      most,
    ],
  )) as { rows: TrailDbRow[] };
  const piece = rows.map(rowOf);
  return { rows: piece, next: piece.length < most ? undefined : piece.at(-1)?.id };
}

/** Records that the history was read or exported: of each of its two records, what the list may hold. */
async function recordReading(
  client: Queryable,
  kind: AccessKind,
  filter: HistoryFilter,
  rows: readonly HistoryRow[],
): Promise<void> {
  const changes = rows.filter((row) => row.source === 'change').length;
  if (filter.show !== 'opened' && filter.show !== 'exported') {
    await recordAccess(client, {
      kind,
      subject: 'audit_event',
      filter: recordedFilter(filter),
      rowCount: changes,
    });
  }
  if (filter.show !== 'changes') {
    await recordAccess(client, {
      kind,
      subject: 'data_access_event',
      filter: recordedFilter(filter),
      rowCount: rows.length - changes,
    });
  }
}

/** One page of the history under `filter`, and the reading recorded. Called under the context of `audit.read`. */
export async function readHistory(
  client: Queryable,
  filter: HistoryFilter,
  reach: Reach,
): Promise<TrailPage> {
  const page = await pieceOf(client, filter, reach, HISTORY_PAGE + 1);
  const rows = page.rows.slice(0, HISTORY_PAGE);
  await recordReading(client, 'read', filter, rows);
  return { rows, next: page.rows.length > HISTORY_PAGE ? rows.at(-1)?.id : undefined };
}

/**
 * The history under `filter` for a file, from its newest record on, piece by piece: `most` records and no more. The
 * export is recorded once, with what it held. Called under the context of `audit.read`.
 */
export async function exportHistory(
  client: Queryable,
  filter: HistoryFilter,
  reach: Reach,
  most: number,
): Promise<{ rows: HistoryRow[]; more: boolean }> {
  const rows: HistoryRow[] = [];
  let { before } = filter;
  for (;;) {
    const piece = await pieceOf(
      client,
      { ...filter, ...(before === undefined ? {} : { before }) },
      reach,
      HISTORY_MOST,
    );
    rows.push(...piece.rows);
    before = piece.next;
    if (before === undefined || rows.length > most) break;
  }
  const given = rows.slice(0, most);
  await recordReading(client, 'export', filter, given);
  return { rows: given, more: rows.length > most || before !== undefined };
}

/** A person a filter may name. */
export interface AuditActor {
  id: string;
  givenName: string;
  familyName: string;
}

/** The people who hold or held a staff role, by name: the choices of the filter by who did it. */
export async function readAuditActors(client: Queryable): Promise<AuditActor[]> {
  const { rows } = (await client.query(
    `select person::text as id, given_name as "givenName", family_name as "familyName" from audit_actors()`,
  )) as { rows: AuditActor[] };
  return rows;
}
