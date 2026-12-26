/**
 * The helper of one kind of sensitive data (docs/slices/P0-10.md, part C): it seals a value for a row of
 * the kind's table and opens one, and every opening is recorded before a value is given
 * (docs/plan/03-data-and-permissions.md §5, note 6). C3 data is read and written through its kind's helper
 * and nothing else (docs/plan/04-security-privacy.md §7, point 4).
 */
import type { Queryable } from '../context.ts';
import { type AccessFilter, recordAccess } from '../records.ts';
import { type C3Kind, type JsonValue, type KeyRing, openSealed, seal } from './sealing.ts';

/** A sealed value as its row holds it. */
export interface SealedRow {
  id: string;
  keyId: string;
  sealed: Uint8Array;
}

export interface C3Helper {
  readonly kind: C3Kind;
  readonly table: string;
  /** Seals a value for the row of this id. The action that writes the row records its own change. */
  seal(ring: KeyRing, rowId: string, value: JsonValue): { keyId: string; sealed: Uint8Array };
  /**
   * Opens one row's value on the connection of a live context, and records the reading in the same
   * transaction first: with no context the record is refused and no value is given.
   */
  open(
    client: Queryable,
    ring: KeyRing,
    row: SealedRow,
    as?: 'read' | 'export',
  ): Promise<JsonValue>;
  /** Opens several rows' values under one record, which carries `filter` or, without one, their ids. */
  openMany(
    client: Queryable,
    ring: KeyRing,
    rows: readonly SealedRow[],
    as?: 'read' | 'export',
    filter?: AccessFilter,
  ): Promise<JsonValue[]>;
  /**
   * The applications the rows of these ids belong to, by the row's id: what a record of a read, which names a row,
   * is told by (docs/slices/P1-22.md, repair 11). The table's policy asks for the kind's own permission, as it does of a
   * reading. No sealed value is read, so nothing is opened and nothing recorded here.
   */
  applicationsOf(client: Queryable, ids: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /**
   * The ids of the rows of one application, on the same terms: what the readings of that application's part are looked
   * for by in the record (docs/slices/P1-22.md, 3.4, "History").
   */
  rowsOf(client: Queryable, application: string): Promise<string[]>;
}

/** The most ids a record's filter lists. */
const MOST_IDS = 100;

export function c3Helper(kind: C3Kind, table: string): C3Helper {
  const of = { kind, table };
  return {
    kind,
    table,
    seal: (ring, rowId, value) => seal(ring, of, rowId, value),
    async open(client, ring, row, as = 'read') {
      await recordAccess(client, { kind: as, subject: table, filter: { id: row.id }, rowCount: 1 });
      return openSealed(ring, of, row.id, row.keyId, row.sealed);
    },
    async openMany(client, ring, rows, as = 'read', filter) {
      const ids = rows.map((row) => row.id);
      await recordAccess(client, {
        kind: as,
        subject: table,
        filter: filter ?? (ids.length <= MOST_IDS ? { id: ids } : {}),
        rowCount: rows.length,
      });
      return rows.map((row) => openSealed(ring, of, row.id, row.keyId, row.sealed));
    },
    async applicationsOf(client, ids) {
      const { rows } = (await client.query(
        `select id::text as id, application_id::text as application from ${table} where id = any ($1::uuid[])`,
        [ids],
      )) as { rows: { id: string; application: string }[] };
      return new Map(rows.map((row) => [row.id, row.application]));
    },
    async rowsOf(client, application) {
      const { rows } = (await client.query(
        `select id::text as id from ${table} where application_id = $1`,
        [application],
      )) as { rows: { id: string }[] };
      return rows.map((row) => row.id);
    },
  };
}
