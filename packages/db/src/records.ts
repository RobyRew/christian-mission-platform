/**
 * The two records (docs/slices/P0-10.md, part B; docs/plan/04-security-privacy.md §4.6 and §7): who changed
 * what, by the names of the fields and never their values, and who read or exported which personal data,
 * by its filter and the number of rows.
 *
 * A record is written on the connection of the transaction it describes, inside that transaction's
 * context: the database takes the actor from the context, and the record commits or rolls back with what
 * it describes. Both functions refuse, before any statement, what could carry a value instead of a name;
 * the database adds its own refusals (no context, no actor).
 */
import { isId } from '@platform/core/access/scopes';

import type { Queryable } from './context.ts';

export type RecordErrorReason =
  'action' | 'entity' | 'entity-id' | 'fields' | 'subject' | 'filter' | 'row-count';

const MESSAGES: Readonly<Record<RecordErrorReason, string>> = {
  action: 'The action of a record is not a key of a hundred characters at most',
  entity: 'The entity of a record is not a key of a hundred characters at most',
  'entity-id': 'The entity id of a record is neither an id, a whole number nor a key',
  fields: 'The fields of a record are not a hundred names at most, each in form and none twice',
  subject: 'The subject of a record is not a key of a hundred characters at most',
  filter:
    'The filter of a record holds something other than names with ids, numbers, dates and keys',
  'row-count': 'The row count of a record is not a whole number from 0',
};

/** What a record refuses. The message names which part was at fault and never holds what was given. */
export class RecordError extends Error {
  readonly reason: RecordErrorReason;

  constructor(reason: RecordErrorReason) {
    super(MESSAGES[reason]);
    this.name = 'RecordError';
    this.reason = reason;
  }
}

/** A key: words of lower-case letters, digits and underscores, joined by dots. `role_assignment.grant`. */
const KEY = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/;
/** The name of a field, as a column is named. */
const FIELD = /^[a-z][a-z0-9_]{0,62}$/;
const WHOLE = /^[0-9]{1,19}$/;
const DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

const MOST_KEY = 100;
const MOST_FIELDS = 100;
/** What the table's checks allow a row's field names to come to when joined, and a filter as text. */
const MOST_TEXT = 4000;
const MOST_ENTRIES = 20;
const MOST_ITEMS = 100;
const MOST_FILTER_KEY = 60;
/** The largest number the row count's column holds. */
const MOST_ROWS = 2_147_483_647;

function isKey(value: unknown, most: number): value is string {
  return typeof value === 'string' && value.length <= most && KEY.test(value);
}

/** An entity is named by an id, a whole number, or a key: never by a name, an address or a text. */
function isEntityId(value: unknown): boolean {
  return typeof value === 'string' && (isId(value) || WHOLE.test(value) || isKey(value, MOST_KEY));
}

/**
 * Records that something was changed: the action, the entity, its id, and the names of the fields that
 * changed. It takes no value of a field: the audit trail never holds one.
 */
export async function recordChange(
  client: Queryable,
  change: {
    action: string;
    entity: string;
    entityId?: string | undefined;
    fields?: readonly string[] | undefined;
  },
): Promise<void> {
  if (!isKey(change.action, MOST_KEY)) throw new RecordError('action');
  if (!isKey(change.entity, MOST_KEY)) throw new RecordError('entity');
  if (change.entityId !== undefined && !isEntityId(change.entityId)) {
    throw new RecordError('entity-id');
  }
  const fields: unknown = change.fields ?? [];
  if (
    !Array.isArray(fields) ||
    fields.length > MOST_FIELDS ||
    !fields.every((name) => typeof name === 'string' && FIELD.test(name)) ||
    new Set(fields).size !== fields.length ||
    fields.join(',').length > MOST_TEXT
  ) {
    throw new RecordError('fields');
  }
  await client.query(
    `insert into audit_event (action, entity, entity_id, fields) values ($1, $2, $3, $4::text[])`,
    [change.action, change.entity, change.entityId ?? null, fields],
  );
}

/**
 * A value a filter may hold: an id, a whole number (as a number or as its digits), a boolean, a date or a
 * key. Never free text.
 */
export type AccessValue = string | number | boolean;

/**
 * What a read was narrowed by: field names with an id, a whole number, a boolean, a date (`YYYY-MM-DD`), a
 * key, or a list of those. A search in free text is recorded as `{ search: true }`, never by its words.
 */
export type AccessFilter = Readonly<Record<string, AccessValue | readonly AccessValue[]>>;

function isAccessValue(value: unknown): value is AccessValue {
  if (typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isSafeInteger(value);
  // A whole number may come as its digits: the id of a row numbered beyond what a number holds exactly.
  return (
    typeof value === 'string' &&
    (isId(value) || DATE.test(value) || WHOLE.test(value) || isKey(value, MOST_FILTER_KEY))
  );
}

/**
 * The length of a filter as the database writes it as text: as `JSON.stringify` writes it, with a space
 * after each colon and each comma. Every name and value is plain ASCII by the time this is asked.
 */
function lengthAsText(filter: Readonly<Record<string, unknown>>): number {
  const entries = Object.values(filter);
  let separators = entries.length + Math.max(0, entries.length - 1);
  for (const value of entries) {
    if (Array.isArray(value)) separators += Math.max(0, value.length - 1);
  }
  return JSON.stringify(filter).length + separators;
}

function isAccessFilter(filter: unknown): filter is AccessFilter {
  if (typeof filter !== 'object' || filter === null || Array.isArray(filter)) return false;
  const entries = Object.entries(filter);
  if (entries.length > MOST_ENTRIES) return false;
  for (const [name, value] of entries) {
    if (!FIELD.test(name)) return false;
    if (Array.isArray(value)) {
      if (value.length > MOST_ITEMS || !value.every(isAccessValue)) return false;
    } else if (!isAccessValue(value)) {
      return false;
    }
  }
  return lengthAsText(filter as Readonly<Record<string, unknown>>) <= MOST_TEXT;
}

/**
 * Records that personal data was read or exported: what (a key, as the table or the view is named), by
 * which filter, and how many rows. Every detail read of C2 or C3 data, by anyone, is one
 * (docs/plan/03-data-and-permissions.md §5, note 6).
 */
export async function recordAccess(
  client: Queryable,
  access: {
    kind: 'read' | 'export';
    subject: string;
    filter?: AccessFilter | undefined;
    rowCount: number;
  },
): Promise<void> {
  if (!isKey(access.subject, MOST_KEY)) throw new RecordError('subject');
  const filter: unknown = access.filter ?? {};
  if (!isAccessFilter(filter)) throw new RecordError('filter');
  if (!Number.isInteger(access.rowCount) || access.rowCount < 0 || access.rowCount > MOST_ROWS) {
    throw new RecordError('row-count');
  }
  await client.query(
    `insert into data_access_event (kind, subject, filter, row_count) values ($1, $2, $3::jsonb, $4)`,
    [access.kind, access.subject, JSON.stringify(filter), access.rowCount],
  );
}
