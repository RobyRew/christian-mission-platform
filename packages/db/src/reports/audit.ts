/**
 * The audit explorer (docs/slices/P2-13.md; ADM-05, SYS-03): the changes and the reads and exports of personal
 * data, newest first, through `audit_trail`, `access_trail` and `audit_actors` of 0044_reports.sql, which give
 * nothing without `audit.read` in the context. A list names people, so each read of it is itself recorded as
 * a read, with its filter and its number of rows: the System Admin's like anyone else's.
 *
 * A filter comes from the address (ADM-07), so that a link reproduces the view. Each field is read by its own
 * rule; one that does not pass is `ReportError('invalid', [field])`.
 */
import { normalId } from '@platform/core/access/scopes';

import type { Queryable } from '../context.ts';
import { type AccessFilter, recordAccess } from '../records.ts';
import { ReportError } from './errors.ts';

/** The rows of one page of the explorer. */
export const AUDIT_PAGE = 50;

/** The periods a list may be narrowed to, in days. */
export const AUDIT_PERIODS = [1, 7, 30, 90, 365] as const;

/** The two kinds of a read record. */
export const ACCESS_KINDS = ['read', 'export'] as const;
export type AccessKind = (typeof ACCESS_KINDS)[number];

/** An action, an entity or a subject as the records write them: words joined by dots. */
const KEY = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/;
const MOST_KEY = 100;
const CURSOR = /^[1-9][0-9]{0,18}$/;

export interface AuditFilter {
  person?: string;
  /** The start of an action (`application` reaches `application.edit`), or an entity. */
  action?: string;
  days?: number;
  /** The id of the last row of the page before: the page starts after it. */
  before?: string;
}

export interface AccessTrailFilter {
  person?: string;
  kind?: AccessKind;
  subject?: string;
  days?: number;
  before?: string;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function given(params: URLSearchParams, name: string): string | undefined {
  const value = params.get(name)?.trim();
  return value === undefined || value === '' ? undefined : value;
}

function personOf(params: URLSearchParams): string | undefined {
  const value = given(params, 'person');
  if (value === undefined) return undefined;
  const id = normalId(value);
  if (id === undefined) throw new ReportError('invalid', ['person']);
  return id;
}

function keyOf(params: URLSearchParams, name: string): string | undefined {
  const value = given(params, name);
  if (value === undefined) return undefined;
  if (value.length > MOST_KEY || !KEY.test(value)) throw new ReportError('invalid', [name]);
  return value;
}

function daysOf(params: URLSearchParams): number | undefined {
  const value = given(params, 'days');
  if (value === undefined) return undefined;
  const days = AUDIT_PERIODS.find((each) => String(each) === value);
  if (days === undefined) throw new ReportError('invalid', ['days']);
  return days;
}

function beforeOf(params: URLSearchParams): string | undefined {
  const value = given(params, 'before');
  if (value === undefined) return undefined;
  if (!CURSOR.test(value)) throw new ReportError('invalid', ['before']);
  return value;
}

/** The filter of the list of changes an address names: `person`, `action`, `days`, `before`. */
export function auditFilterOf(params: URLSearchParams): AuditFilter {
  const person = personOf(params);
  const action = keyOf(params, 'action');
  const days = daysOf(params);
  const before = beforeOf(params);
  return {
    ...(person === undefined ? {} : { person }),
    ...(action === undefined ? {} : { action }),
    ...(days === undefined ? {} : { days }),
    ...(before === undefined ? {} : { before }),
  };
}

/** The filter of the list of reads an address names: `person`, `kind`, `subject`, `days`, `before`. */
export function accessFilterOf(params: URLSearchParams): AccessTrailFilter {
  const person = personOf(params);
  const kindText = given(params, 'kind');
  const kind = ACCESS_KINDS.find((each) => each === kindText);
  if (kindText !== undefined && kind === undefined) throw new ReportError('invalid', ['kind']);
  const subject = keyOf(params, 'subject');
  const days = daysOf(params);
  const before = beforeOf(params);
  return {
    ...(person === undefined ? {} : { person }),
    ...(kind === undefined ? {} : { kind }),
    ...(subject === undefined ? {} : { subject }),
    ...(days === undefined ? {} : { days }),
    ...(before === undefined ? {} : { before }),
  };
}

/** Who did something: a person by their name, or a named system context. */
export interface RecordActor {
  person: string | null;
  givenName: string | null;
  familyName: string | null;
  system: string | null;
}

export interface AuditRow extends RecordActor {
  id: string;
  at: Date;
  action: string;
  entity: string;
  entityId: string | null;
  fields: string[];
}

export interface AccessRow extends RecordActor {
  id: string;
  at: Date;
  kind: AccessKind;
  subject: string;
  filter: Record<string, unknown>;
  rowCount: number;
}

export interface TrailPage<R> {
  rows: R[];
  /** The cursor of the next page, when there is one. */
  next: string | undefined;
}

/** The moment `days` days before `now`, for the lower bound of a list; none without days. */
function sinceOf(days: number | undefined, now: Date): string | null {
  return days === undefined ? null : new Date(now.getTime() - days * 86_400_000).toISOString();
}

/**
 * What the record of a read names of a filter: its fields as given, never a name, and never the page cursor
 * `before` (docs/hardening.md, P2-13): the cursor is the id of a row of the page before, not a narrowing of
 * the list, and it went into `data_access_event.filter` on every page after the first.
 */
function recordedFilter(filter: AuditFilter | AccessTrailFilter): AccessFilter {
  return Object.fromEntries(
    Object.entries(filter).filter(
      (entry): entry is [string, string | number] =>
        entry[0] !== 'before' && entry[1] !== undefined,
    ),
  );
}

/**
 * One page of the changes under `filter`, newest first, and the read recorded as one of `audit_event`.
 * Called under the context of `audit.read`.
 */
export async function readAuditTrail(
  client: Queryable,
  filter: AuditFilter,
  now: Date,
): Promise<TrailPage<AuditRow>> {
  const rows = rowsOf<{
    id: string;
    occurred_at: Date;
    actor_person: string | null;
    actor_system: string | null;
    given_name: string | null;
    family_name: string | null;
    action: string;
    entity: string;
    entity_id: string | null;
    fields: string[];
  }>(
    await client.query(
      `select id::text as id, occurred_at, actor_person::text as actor_person, actor_system, given_name,
              family_name, action, entity, entity_id, fields
         from audit_trail($1::uuid, $2::text, $3::timestamptz, null, $4::bigint, $5::integer)`,
      [
        filter.person ?? null,
        filter.action ?? null,
        sinceOf(filter.days, now),
        filter.before ?? null,
        AUDIT_PAGE + 1,
      ],
    ),
  );
  const shown = rows.slice(0, AUDIT_PAGE);
  await recordAccess(client, {
    kind: 'read',
    subject: 'audit_event',
    filter: recordedFilter(filter),
    rowCount: shown.length,
  });
  return {
    rows: shown.map((row) => ({
      id: row.id,
      at: row.occurred_at,
      person: row.actor_person,
      givenName: row.given_name,
      familyName: row.family_name,
      system: row.actor_system,
      action: row.action,
      entity: row.entity,
      entityId: row.entity_id,
      fields: row.fields,
    })),
    next: rows.length > AUDIT_PAGE ? shown.at(-1)?.id : undefined,
  };
}

/**
 * One page of the reads and exports under `filter`, newest first, and the read recorded as one of
 * `data_access_event`. Called under the context of `audit.read`.
 */
export async function readAccessTrail(
  client: Queryable,
  filter: AccessTrailFilter,
  now: Date,
): Promise<TrailPage<AccessRow>> {
  const rows = rowsOf<{
    id: string;
    occurred_at: Date;
    actor_person: string | null;
    actor_system: string | null;
    given_name: string | null;
    family_name: string | null;
    kind: AccessKind;
    subject: string;
    filter: Record<string, unknown>;
    row_count: number;
  }>(
    await client.query(
      `select id::text as id, occurred_at, actor_person::text as actor_person, actor_system, given_name,
              family_name, kind, subject, filter, row_count
         from access_trail($1::uuid, $2::text, $3::text, $4::timestamptz, null, $5::bigint, $6::integer)`,
      [
        filter.person ?? null,
        filter.kind ?? null,
        filter.subject ?? null,
        sinceOf(filter.days, now),
        filter.before ?? null,
        AUDIT_PAGE + 1,
      ],
    ),
  );
  const shown = rows.slice(0, AUDIT_PAGE);
  await recordAccess(client, {
    kind: 'read',
    subject: 'data_access_event',
    filter: recordedFilter(filter),
    rowCount: shown.length,
  });
  return {
    rows: shown.map((row) => ({
      id: row.id,
      at: row.occurred_at,
      person: row.actor_person,
      givenName: row.given_name,
      familyName: row.family_name,
      system: row.actor_system,
      kind: row.kind,
      subject: row.subject,
      filter: row.filter,
      rowCount: row.row_count,
    })),
    next: rows.length > AUDIT_PAGE ? shown.at(-1)?.id : undefined,
  };
}

/** A person a filter may name. */
export interface AuditActor {
  id: string;
  givenName: string;
  familyName: string;
}

/** The people who hold or held a staff role, by name: the choices of the filter by person. */
export async function readAuditActors(client: Queryable): Promise<AuditActor[]> {
  return rowsOf<AuditActor>(
    await client.query(
      `select person::text as id, given_name as "givenName", family_name as "familyName"
         from audit_actors()`,
    ),
  );
}
