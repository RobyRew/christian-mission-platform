/**
 * The two records (docs/slices/P0-10.md, part B; docs/plan/04-security-privacy.md §4.6 and §7): who changed
 * what, by the names of the fields and never their values, and who read or exported which personal data,
 * by its filter and the number of rows.
 *
 * A record is written on the connection of the transaction it describes, inside that transaction's
 * context: the database takes the actor from the context, and the record commits or rolls back with what
 * it describes. Both functions refuse, before any statement, what could carry a value instead of a name;
 * the database adds its own refusals (no context, no actor).
 *
 * What is written is what was checked. Each part of what a caller gives is read once, into a copy of
 * plain values, and the record is made from the copy alone: an object may answer differently each time
 * it is read, or carry a `toJSON` of its own, and a check of one reading says nothing of the next.
 *
 * The forms keep free text out. They cannot tell a key, a number or a date that is a person's datum from
 * one that is not: a caller records a filter by a telephone number, a date of birth or a name as `true`,
 * as it records a search.
 */
import { isId } from '@platform/core/access/scopes';

import type { Queryable } from './context.ts';

export type RecordErrorReason =
  'action' | 'entity' | 'entity-id' | 'fields' | 'kind' | 'subject' | 'filter' | 'row-count';

const MESSAGES: Readonly<Record<RecordErrorReason, string>> = {
  action: 'The action of a record is not a key of a hundred characters at most',
  entity: 'The entity of a record is not a key of a hundred characters at most',
  'entity-id': 'The entity id of a record is neither an id, a whole number nor a key',
  fields: 'The fields of a record are not a hundred names at most, each in form and none twice',
  kind: 'The kind of a record of a read is neither read nor export',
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
 * The names of the fields as a list of its own: each read once and checked, none twice. `undefined` when
 * what was given is not such a list.
 */
function fieldNames(given: unknown): string[] | undefined {
  if (given === undefined) return [];
  if (!Array.isArray(given)) return undefined;
  const count: unknown = given.length;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > MOST_FIELDS) {
    return undefined;
  }
  const names: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const name: unknown = given[index];
    if (typeof name !== 'string' || !FIELD.test(name) || names.includes(name)) return undefined;
    names.push(name);
  }
  return names.join(',').length > MOST_TEXT ? undefined : names;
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
  const action: unknown = change.action;
  const entity: unknown = change.entity;
  const entityId: unknown = change.entityId;
  if (!isKey(action, MOST_KEY)) throw new RecordError('action');
  if (!isKey(entity, MOST_KEY)) throw new RecordError('entity');
  if (entityId !== undefined && !isEntityId(entityId)) throw new RecordError('entity-id');
  const fields = fieldNames(change.fields);
  if (fields === undefined) throw new RecordError('fields');
  await client.query(
    `insert into audit_event (action, entity, entity_id, fields) values ($1, $2, $3, $4::text[])`,
    [action, entity, entityId ?? null, fields],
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

/** A filter as a copy of plain values: its names in the order given, each with a value or a list. */
type FilterCopy = readonly (readonly [string, AccessValue | readonly AccessValue[]])[];

/** A value as JSON writes it. Every string that reaches this is an id, a date, digits or a key. */
function valueText(value: AccessValue): string {
  return typeof value === 'string' ? `"${value}"` : String(value);
}

/**
 * The copy as JSON text, written here and not by `JSON.stringify`, which asks an object for a `toJSON`.
 * Every name and every string in the copy is plain ASCII with no quote and no backslash.
 */
function filterText(copy: FilterCopy): string {
  const parts = copy.map(([name, value]) =>
    typeof value === 'object'
      ? `"${name}":[${value.map(valueText).join(',')}]`
      : `"${name}":${valueText(value)}`,
  );
  return `{${parts.join(',')}}`;
}

/**
 * The length of a filter as the database writes it as text: the text above, with a space after each colon
 * and each comma.
 */
function lengthAsText(copy: FilterCopy): number {
  let separators = copy.length + Math.max(0, copy.length - 1);
  for (const [, value] of copy) {
    if (typeof value === 'object') separators += Math.max(0, value.length - 1);
  }
  return filterText(copy).length + separators;
}

/**
 * The filter as a copy: each name and each value read once and checked. `undefined` when what was given
 * is not a filter.
 */
function filterCopy(given: unknown): FilterCopy | undefined {
  if (given === undefined) return [];
  if (typeof given !== 'object' || given === null || Array.isArray(given)) return undefined;
  const entries = Object.entries(given);
  if (entries.length > MOST_ENTRIES) return undefined;
  const copy: [string, AccessValue | readonly AccessValue[]][] = [];
  for (const [name, value] of entries as [string, unknown][]) {
    if (!FIELD.test(name)) return undefined;
    if (Array.isArray(value)) {
      const count: unknown = value.length;
      if (
        typeof count !== 'number' ||
        !Number.isInteger(count) ||
        count < 0 ||
        count > MOST_ITEMS
      ) {
        return undefined;
      }
      const items: AccessValue[] = [];
      for (let index = 0; index < count; index += 1) {
        const item: unknown = value[index];
        if (!isAccessValue(item)) return undefined;
        items.push(item);
      }
      copy.push([name, items]);
    } else if (isAccessValue(value)) {
      copy.push([name, value]);
    } else {
      return undefined;
    }
  }
  return lengthAsText(copy) <= MOST_TEXT ? copy : undefined;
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
  const kind: unknown = access.kind;
  const subject: unknown = access.subject;
  const rowCount: unknown = access.rowCount;
  if (kind !== 'read' && kind !== 'export') throw new RecordError('kind');
  if (!isKey(subject, MOST_KEY)) throw new RecordError('subject');
  const filter = filterCopy(access.filter);
  if (filter === undefined) throw new RecordError('filter');
  if (
    typeof rowCount !== 'number' ||
    !Number.isInteger(rowCount) ||
    rowCount < 0 ||
    rowCount > MOST_ROWS
  ) {
    throw new RecordError('row-count');
  }
  await client.query(
    `insert into data_access_event (kind, subject, filter, row_count) values ($1, $2, $3::jsonb, $4)`,
    [kind, subject, filterText(filter), rowCount],
  );
}
