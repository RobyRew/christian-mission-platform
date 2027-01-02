/**
 * The versions of a page (docs/slices/P1-22.md, 3.8): each with the parts that are another than in the version before it,
 * its hour and who published it. Who it was is a name for whoever may see who has which role, and "You" or "A colleague"
 * for everybody else: an Editor sees no personal data, so no name is read for one.
 */
import { type Block, type PageKey, parseStoredBlock } from '@platform/content/blocks';
import type pg from 'pg';

import { markOf } from './base.ts';

/** The most versions the sheet holds: the last ones. */
export const VERSIONS_MAX = 30;

export interface Version {
  number: number;
  /** The draft, which nobody published yet. */
  draft: boolean;
  /** The version visitors read now. */
  current: boolean;
  at: Date;
  /** Who published it, by their id; nothing for a draft. */
  by: string | undefined;
  /** What is another than in the version before. */
  what: Changes;
}

export type Changes =
  | { kind: 'first' }
  | { kind: 'parts'; changed: readonly Block[]; removed: readonly Block[] }
  | { kind: 'order' }
  | { kind: 'same' };

/** What changed from one list of parts to the next: the parts written or added, the ones taken out, or their order. */
export function changesBetween(before: readonly Block[], after: readonly Block[]): Changes {
  const marks = new Map(before.map((block) => [block.key, markOf(block)]));
  const changed = after.filter((block) => marks.get(block.key) !== markOf(block));
  const removed = before.filter((block) => !after.some((each) => each.key === block.key));
  if (changed.length + removed.length > 0) return { kind: 'parts', changed, removed };
  const keys = (blocks: readonly Block[]): string => blocks.map((block) => block.key).join(' ');
  return { kind: keys(before) === keys(after) ? 'same' : 'order' };
}

interface Row {
  number: number;
  status: string;
  blocks: unknown;
  updated_at: Date;
  published_at: Date | null;
  published_by: string | null;
}

/** The parts a stored version has, as the page reads them. */
function blocksOf(value: unknown): Block[] {
  return (Array.isArray(value) ? value : []).flatMap((each: unknown) => {
    const block = parseStoredBlock(each);
    return block === null ? [] : [block];
  });
}

/** The last versions of `key`, the newest first. */
export async function loadVersions(client: pg.PoolClient, key: PageKey): Promise<Version[]> {
  const { rows } = await client.query<Row>(
    `select r.number, r.status, r.blocks, r.updated_at, r.published_at, r.published_by::text as published_by
       from page_revision r join page p on p.id = r.page_id
      where p.key = $1
      order by r.number desc
      limit $2`,
    [key, VERSIONS_MAX + 1],
  );
  const read = rows.map((row) => ({ ...row, parts: blocksOf(row.blocks) }));
  const current = read.find((row) => row.status === 'published')?.number;
  return read.slice(0, VERSIONS_MAX).map((row, index) => {
    const before = read[index + 1];
    return {
      number: row.number,
      draft: row.status === 'draft',
      current: row.number === current,
      at: new Date(row.published_at ?? row.updated_at),
      by: row.published_by ?? undefined,
      what: before === undefined ? { kind: 'first' } : changesBetween(before.parts, row.parts),
    };
  });
}

/** The names of those who published, by their id. Called under `roles.assign` alone (./load.ts). */
export async function publisherNames(
  client: pg.PoolClient,
  versions: readonly Version[],
): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(versions.flatMap((version) => version.by ?? []))];
  if (ids.length === 0) return new Map();
  const { rows } = await client.query<{ id: string; name: string }>(
    `select id::text as id, given_name || ' ' || family_name as name
       from person where id = any ($1::uuid[])`,
    [ids],
  );
  return new Map(rows.map((row) => [row.id, row.name]));
}
