/**
 * The region beside a person of a public page. A visitor may read that somebody is of the north, and never in which
 * village they are found, so a region that names a place of the season's list is refused beside its field. The
 * database compares the words (`names_a_village` of 0090) and says yes or no for each text, never which village.
 */
import type { Block } from '@platform/content/blocks';
import type { Queryable } from '@platform/content/store';
import { LOCALES } from '@platform/i18n';

import type { Fault } from './refusal.ts';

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
