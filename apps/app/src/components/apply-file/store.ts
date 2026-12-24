/**
 * The file of a question as its person reads it back (docs/slices/P1-12.md, decision 28; docs/slices/P1-19.md,
 * rule 10): read in the person's own context (`asOwn`), under the policies of `document`. A file travels with
 * the post of the form, which writes its row (`packages/apply/src/one.ts`).
 */
import type { Client } from '@platform/apply/application';
import { recordAccess } from '@platform/db/records';
import { getAsset, type MediaAsset } from '@platform/media/assets';

/** The file a question holds, as the applicant is shown it. */
export interface HeldFile {
  asset: string;
  /** The name it was uploaded under, cleaned by the upload; null when nothing of it was left. */
  name: string | null;
  bytes: number;
  /** Whether the file is a picture that could not be opened once it was stored. */
  unreadable: boolean;
}

/**
 * The file the question holds: the asset of its `document` row, when the application's answer names the same
 * one. An id in the answers that no row names is no file of the person's, and is not shown as one.
 */
export async function heldFile(
  client: Client,
  a: { application: string; question: string; answer: unknown },
): Promise<HeldFile | null> {
  if (typeof a.answer !== 'string') return null;
  const { rows } = await client.query(
    `select d.asset_id::text as asset, d.name, m.byte_size, m.state
       from document d join media_asset m on m.id = d.asset_id
      where d.application_id = $1 and d.question_key = $2`,
    [a.application, a.question],
  );
  const [row] = rows as {
    asset: string;
    name: string | null;
    byte_size: string | number;
    state: string;
  }[];
  if (row?.asset !== a.answer.toLowerCase()) return null;
  return {
    asset: row.asset,
    name: row.name,
    bytes: Number(row.byte_size),
    unreadable: row.state === 'failed',
  };
}

/**
 * The asset, when a `document` row of the person's application in the season names it, under the name that
 * row holds: the asset's own table has no row security and keeps none (ruling 57). Null for any other. The
 * reading is recorded (03 §5, note 6), by ids alone.
 */
export async function ownFile(
  client: Client & Parameters<typeof getAsset>[0],
  a: { person: string; season: string; asset: string },
): Promise<MediaAsset | null> {
  const { rows } = await client.query(
    `select d.id::text as id, d.name
       from document d join application a on a.id = d.application_id
      where a.person_id = $1 and a.season_id = $2 and d.asset_id = $3`,
    [a.person, a.season, a.asset],
  );
  const [row] = rows as { id: string; name: string | null }[];
  if (row === undefined) return null;
  await recordAccess(client, {
    kind: 'read',
    subject: 'document',
    filter: { id: row.id },
    rowCount: 1,
  });
  const asset = await getAsset(client, a.asset);
  return asset === null ? null : { ...asset, name: row.name };
}
