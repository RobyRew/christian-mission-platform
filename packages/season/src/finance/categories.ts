/**
 * The organisation's expense categories and the ones a season hides (docs/slices/P3-01.md, FIN-04). The
 * catalogue is changed in a context made for `budgets.set` that holds it for the organisation; a season hides
 * one in a context made for `budgets.set` that reaches the season. Every function runs in its caller's
 * transaction and sends raw SQL with bound values only.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';

import { FinanceError, refusing } from './errors.ts';
import { readText, rowsOf } from './money.ts';

/** The languages a category is named in; English always. */
export const CATEGORY_LANGUAGES = ['en', 'ro', 'es'] as const;
export type CategoryLanguage = (typeof CATEGORY_LANGUAGES)[number];

/** The longest name of a category, in characters. */
export const CATEGORY_NAME_MOST = 60;

/** A category of the catalogue, and whether the season asked about hides it. */
export interface Category {
  id: string;
  /** The key of a built-in category of 07 §1; none for one a person added. */
  key: string | null;
  name: Partial<Record<CategoryLanguage, string>> & { en: string };
  position: number;
  archived: boolean;
  /** Whether the season the list was read for hides it. */
  hidden: boolean;
  version: number;
}

/**
 * The catalogue, in its order, each marked hidden when `season` hides it; with no season none is. Read in
 * any context made for a permission of money.
 */
export async function listCategories(
  client: Queryable,
  season: string | null = null,
): Promise<Category[]> {
  if (season !== null && !isId(season)) throw new FinanceError('not_found');
  return rowsOf<Category>(
    await client.query(
      `select c.id::text as id, c.key, c.name, c.position, c.archived, c.version,
              (h.category_id is not null) as hidden
         from expense_category c
         left join expense_category_hidden h on h.category_id = c.id and h.season_id = $1
        order by c.position, fold_text(c.name ->> 'en'), c.id`,
      [season],
    ),
  );
}

/** The categories a new expense of the season may take: neither archived nor hidden. */
export function usableCategories(categories: readonly Category[]): Category[] {
  return categories.filter((category) => !category.archived && !category.hidden);
}

/** The name of a category in a language, else in English. */
export function categoryName(category: Pick<Category, 'name'>, locale: string): string {
  const name: Partial<Record<string, string>> = category.name;
  return name[locale] ?? category.name.en;
}

/**
 * A category's name from a form's fields `nameEn`, `nameRo` and `nameEs`: English required, each one line of
 * at most 60 characters; `invalid` names the fields at fault.
 */
export function readCategoryName(input: {
  nameEn: unknown;
  nameRo: unknown;
  nameEs: unknown;
}): Category['name'] {
  const faults: string[] = [];
  const read = (value: unknown, field: string): string | null => {
    try {
      return readText(value, field, CATEGORY_NAME_MOST);
    } catch {
      faults.push(field);
      return null;
    }
  };
  const en = read(input.nameEn, 'nameEn');
  const ro = read(input.nameRo, 'nameRo');
  const es = read(input.nameEs, 'nameEs');
  if (en === null && !faults.includes('nameEn')) faults.push('nameEn');
  if (faults.length > 0 || en === null) throw new FinanceError('invalid', faults);
  return { en, ...(ro === null ? {} : { ro }), ...(es === null ? {} : { es }) };
}

/** Adds a category at the end of the catalogue. Refused: `taken` for an English name already there. */
export async function addCategory(client: Queryable, name: Category['name']): Promise<string> {
  const [row] = rowsOf<{ id: string }>(
    await refusing(() =>
      client.query(
        `insert into expense_category (name, position)
         values ($1::jsonb, least(9999, coalesce((select max(position) from expense_category), 0) + 10))
         returning id::text as id`,
        [JSON.stringify(name)],
      ),
    ),
  );
  if (row === undefined) throw new FinanceError('not_found');
  await recordChange(client, {
    action: 'expense_category.add',
    entity: 'expense_category',
    entityId: row.id,
    fields: ['name'],
  });
  return row.id;
}

/** What a change of a category says. */
export interface CategoryChange {
  category: string;
  name: Category['name'];
  archived: boolean;
  /** The version read. */
  expected: number;
}

/** Renames, archives or brings back a category. Refused: `stale`, `taken`, `not_found`. */
export async function changeCategory(client: Queryable, change: CategoryChange): Promise<void> {
  if (!isId(change.category)) throw new FinanceError('not_found');
  const written = rowsOf<{ id: string }>(
    await refusing(() =>
      client.query(
        `update expense_category
            set name = $2::jsonb, archived = $3, version = version + 1, updated_at = now()
          where id = $1 and version = $4
         returning id::text as id`,
        [change.category, JSON.stringify(change.name), change.archived, change.expected],
      ),
    ),
  );
  if (written.length === 0) {
    const found = rowsOf(
      await client.query(`select 1 from expense_category where id = $1`, [change.category]),
    );
    throw new FinanceError(found.length > 0 ? 'stale' : 'not_found');
  }
  await recordChange(client, {
    action: 'expense_category.change',
    entity: 'expense_category',
    entityId: change.category,
    fields: ['name', 'archived'],
  });
}

/**
 * Puts a category away, or brings it back, and touches nothing else of it: whoever presses the button of a row whose
 * name they were changing archives it under the name it has. One that is so already is left as it is. Refused: `stale`,
 * `not_found`.
 */
export async function setCategoryArchived(
  client: Queryable,
  change: { category: string; archived: boolean; expected: number },
): Promise<void> {
  if (!isId(change.category)) throw new FinanceError('not_found');
  const [found] = rowsOf<{ archived: boolean; version: number }>(
    await client.query(`select archived, version from expense_category where id = $1 for update`, [
      change.category,
    ]),
  );
  if (found === undefined) throw new FinanceError('not_found');
  if (found.archived === change.archived) return;
  if (found.version !== change.expected) throw new FinanceError('stale');
  await refusing(() =>
    client.query(
      `update expense_category set archived = $2, version = version + 1, updated_at = now() where id = $1`,
      [change.category, change.archived],
    ),
  );
  await recordChange(client, {
    action: 'expense_category.change',
    entity: 'expense_category',
    entityId: change.category,
    fields: ['archived'],
  });
}

/** Hides a category in a season, or shows it again. Hiding twice or showing what shows changes nothing. */
export async function setCategoryHidden(
  client: Queryable,
  change: { season: string; category: string; hidden: boolean },
): Promise<void> {
  if (!isId(change.season) || !isId(change.category)) throw new FinanceError('not_found');
  if (change.hidden) {
    await refusing(() =>
      client.query(
        `insert into expense_category_hidden (season_id, category_id) values ($1, $2)
         on conflict do nothing`,
        [change.season, change.category],
      ),
    );
  } else {
    await refusing(() =>
      client.query(
        `delete from expense_category_hidden where season_id = $1 and category_id = $2`,
        [change.season, change.category],
      ),
    );
  }
  await recordChange(client, {
    action: change.hidden ? 'expense_category.hide' : 'expense_category.show',
    entity: 'expense_category',
    entityId: change.category,
    fields: ['season_id'],
  });
}

/**
 * The categories an expense's form offers: the usable ones, and `keep` (the one an expense being revised
 * has) even when the season has hidden it since or it was archived.
 */
export function offeredCategories(
  categories: readonly Category[],
  keep: string | null,
): Category[] {
  return categories.filter(
    (category) => category.id === keep || (!category.archived && !category.hidden),
  );
}
