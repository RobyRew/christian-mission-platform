/**
 * What a public page says beside a person. A visitor may read that somebody is of the north, and never in which
 * village they are found, so a text of the part that names a place of the season's list is refused beside its field: the
 * region, the role, the words of the portrait unless it is decoration, what stands behind the name, and the heading over
 * the people, which says the same of each of them. The database compares the words (`names_a_village` of 0090) and says
 * yes or no for each text, never which village. Until the hardening review H7 the region alone was asked about, so a
 * role, a name or a heading took a village.
 *
 * It is asked at a save and again before a page is published or given its hour (`refuseVillages`): a version of last year
 * that is taken back, and a draft that waited, may name a place that joined the list since they were written.
 */
import { type Block, type PageKey, textsOf } from '@platform/content/blocks';
import { getDraft, type Queryable } from '@platform/content/store';
import type { Actor } from '@platform/core/access/authorize';
import { LOCALES } from '@platform/i18n';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { BlockFaults, type Fault } from './refusal.ts';

/** A name as it is written: its first word and the words with a capital that follow it, parted by spaces alone. */
const NAME = /^\s*(?:\p{Lu}\.|[^\s,;:./(–—]+)(?:\s+\p{Lu}(?:\.|[\p{L}\p{M}'’-]*))*/u;

/**
 * What stands behind a name: "Ana, Example Hollow" and "Ana from Example Hollow" say where somebody is. The name itself
 * is not asked about, neither its first word, as in `testimonial_texts` of 0108, nor the family name after it, which a
 * page gives and a testimonial seldom does: somebody may be called what a village is called, and has no other name.
 */
export function behindName(name: string): string {
  return name.replace(NAME, '').trim();
}

export async function villageFaults(client: Queryable, block: Block | undefined): Promise<Fault[]> {
  if (block?.type !== 'people') return [];
  const said = [
    ...block.people.map(({ name }, index) => ({
      field: `people.${String(index)}.name`,
      text: behindName(name),
    })),
    // The heading, then the role, the region and the words of the portrait of each person.
    ...textsOf(block).flatMap(([path, text]) =>
      LOCALES.map((locale) => ({ field: `${path}.${locale}`, text: text[locale] ?? '' })),
    ),
  ].filter(({ text }) => text !== '');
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
