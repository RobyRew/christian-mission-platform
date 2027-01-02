/**
 * The region beside a person of a public page. A visitor may read that somebody is of the north, and never in which
 * village they are found, so a region that names a place of the season's list is refused beside its field. The
 * database compares the words (`names_a_village` of 0090) and says yes or no for each text, never which village.
 *
 * It is asked at a save and again before a page is published or given its hour (`refuseVillages`): a version of last year
 * that is taken back, and a draft that waited, may name a place that joined the list since they were written.
 */
import type { Block, PageKey } from '@platform/content/blocks';
import { getDraft, type Queryable } from '@platform/content/store';
import type { Actor } from '@platform/core/access/authorize';
import { LOCALES } from '@platform/i18n';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { BlockFaults, type Fault } from './refusal.ts';

export async function villageFaults(client: Queryable, block: Block | undefined): Promise<Fault[]> {
  if (block?.type !== 'people') return [];
  const said = block.people.flatMap((person, index) =>
    LOCALES.flatMap((locale) => {
      const text = person.region?.[locale] ?? '';
      return text === '' ? [] : [{ field: `people.${String(index)}.region.${locale}`, text }];
    }),
  );
  if (said.length === 0) return [];
  const { rows } = (await client.query('select names_a_village($1::text[]) as named', [
    said.map(({ text }) => text),
  ])) as { rows: { named: readonly boolean[] }[] };
  const named = rows[0]?.named ?? [];
  return said
    .filter((_, index) => named[index] !== false)
    .map(({ field }) => ({ block: block.key, field, code: 'village' }));
}

/**
 * Refuses the draft of `key` that is about to be public when it names a village beside a person. The draft is the one of
 * `expected`: another is refused by the publication itself, which reads it again.
 */
export async function refuseVillages(
  pool: pg.Pool,
  actor: Actor,
  { key, expected }: { key: PageKey; expected: number },
): Promise<void> {
  const faults = await asStaff(pool, actor, 'content.manage', async (client) => {
    const draft = await getDraft(client, key);
    if (draft?.version !== expected) return [];
    const found: Fault[] = [];
    for (const block of draft.blocks) found.push(...(await villageFaults(client, block)));
    return found;
  });
  if (faults.length > 0) throw new BlockFaults(faults);
}
