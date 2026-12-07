/**
 * The content tool's ledger (docs/slices/P1-15.md, decision 9, "src/ledger.ts"; migration
 * 0025_content_load.sql): for each item of a bundle that a run wrote, `<section>:<key>`, the row it made and
 * the digest of the item and of the bytes of every file it names. A later run leaves an item whose digest
 * has not changed alone, and writes again through the same store functions an item whose digest has.
 *
 * Both functions run inside their caller's `withContext`, on the connection of that transaction, with
 * bound values only. The table has no row security: it names no person.
 */
import type { Queryable } from '@platform/db/context';

import { SECTIONS, type BundleSection } from './bundle.ts';

/** The kinds of row an item makes, as the table's check lists them. */
export type LedgerEntity = 'region' | 'season' | 'page' | 'resource' | 'contact_route' | 'redirect';

export interface LedgerEntry {
  item: string;
  section: BundleSection;
  key: string;
  entity: LedgerEntity;
  /** A UUID, a page key, a route's key or a redirect's source. */
  entityId: string;
  /** The SHA-256 of the item and its files, in hexadecimal (`digestOf` of `bundle.ts`). */
  digest: string;
  loadedAt: Date;
}

/**
 * The digest written for an item whose row a run made and whose other writes have not all been made: it is
 * no item's digest, so the next run takes the item as changed and finishes it through the row it names,
 * instead of making a second row.
 */
export const INCOMPLETE_DIGEST = '0'.repeat(64);

const ENTITIES: readonly LedgerEntity[] = [
  'region',
  'season',
  'page',
  'resource',
  'contact_route',
  'redirect',
];

function isEntity(value: string): value is LedgerEntity {
  return (ENTITIES as readonly string[]).includes(value);
}

function isSection(value: string): value is BundleSection {
  return (SECTIONS as readonly string[]).includes(value);
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The name of an item in the ledger: its section and its key. */
export function itemName(section: BundleSection, key: string): string {
  return `${section}:${key}`;
}

/** Every entry of the ledger, by its item's name. A row the table's checks would refuse is not given. */
export async function readLedger(client: Queryable): Promise<Map<string, LedgerEntry>> {
  const rows = rowsOf<{
    item: string;
    entity: string;
    entity_id: string;
    digest: string;
    loaded_at: Date | string;
  }>(
    await client.query(
      `select item, entity, entity_id, digest, loaded_at from content_load order by item`,
    ),
  );
  const entries = new Map<string, LedgerEntry>();
  for (const row of rows) {
    const split = row.item.indexOf(':');
    const section = row.item.slice(0, split);
    const key = row.item.slice(split + 1);
    if (split < 1 || !isSection(section) || !isEntity(row.entity)) continue;
    entries.set(row.item, {
      item: row.item,
      section,
      key,
      entity: row.entity,
      entityId: row.entity_id,
      digest: row.digest,
      loadedAt: row.loaded_at instanceof Date ? row.loaded_at : new Date(row.loaded_at),
    });
  }
  return entries;
}

/**
 * Records an item: the row it made and its digest, with the time of the transaction. An item the ledger
 * holds already has its row, digest and time written over.
 */
export async function recordItem(
  client: Queryable,
  entry: { item: string; entity: LedgerEntity; entityId: string; digest: string },
): Promise<void> {
  await client.query(
    `insert into content_load (item, entity, entity_id, digest) values ($1, $2, $3, $4)
     on conflict (item) do update
       set entity_id = excluded.entity_id, digest = excluded.digest, loaded_at = now()`,
    [entry.item, entry.entity, entry.entityId, entry.digest],
  );
}
