/**
 * The shops of earlier expenses that hold what was typed, each once and as it was written the last time, with the kind
 * of that expense (docs/slices/P1-23.md, section 9). It runs in a context made for `expenses.enter`: row security gives the
 * expenses the person reaches, so a leader completes from the shops of their own team. A shop is no person: nothing is
 * recorded, as for the places a team is made for.
 */
import type { Queryable } from '@platform/db/context';
import { beginsWords, holdsWords } from '@platform/db/search';
import type { Category } from '@platform/season/finance/categories';

export interface Shop {
  name: string;
  /** The kind of the last expense there. */
  category: Pick<Category, 'name'> | null;
}

export async function shopsLike(
  client: Queryable,
  words: readonly string[],
  most: number,
): Promise<Shop[]> {
  if (words.length === 0) return [];
  const { rows } = (await client.query(
    `select found.merchant as name, c.name as category
       from (
         select distinct on (fold_text(r.merchant)) r.merchant, r.category_id,
                ${beginsWords('r.merchant', '$1')} as begins
           from expense e
           join lateral (
             select * from expense_revision x where x.expense_id = e.id order by x.number desc limit 1
           ) r on true
          where r.merchant is not null and ${holdsWords('r.merchant', '$1')}
          order by fold_text(r.merchant), r.spent_on desc, e.created_at desc
       ) found
       left join expense_category c on c.id = found.category_id
      order by found.begins desc, fold_text(found.merchant)
      limit $2`,
    [[...words], most],
  )) as { rows: { name: string; category: Category['name'] | null }[] };
  return rows.map(({ name, category }) => ({
    name,
    category: category === null ? null : { name: category },
  }));
}
