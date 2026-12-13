/**
 * The list of known churches (docs/slices/P2-01.md; APL-22, APL-06): kept by staff under `seasons.manage` for
 * the organisation, who add a church, rename one and merge a spelling into another; the merged name stays as
 * an alias of the church it was merged into. The application form suggests the names of the list, and only
 * those (`churchNames`). The import adds the churches it does not know (`knownOrAdded`).
 *
 * A name is compared without case, accents or repeated spaces (`fold_text`): the database writes the folded
 * name and refuses one that is a church's or an alias's already (`church_guard`, 0032_people.sql).
 */
import { recordChange } from '@platform/db/records';

import type { Client } from '../application.ts';
import { LIMITS } from '../core.ts';
import { lineText, PeopleError, requireId, sqlState } from './errors.ts';

/** The fewest code points of a church's name. */
export const CHURCH_SHORTEST = 2;

export interface Alias {
  id: string;
  name: string;
}

export interface ChurchRow {
  id: string;
  name: string;
  version: number;
  aliases: Alias[];
}

/** A church's name as typed: one line of 2 to 120 code points, else `invalid` naming `name`. */
export function churchName(value: unknown): string {
  return lineText('name', value, CHURCH_SHORTEST, LIMITS.church);
}

/** A unique violation of the folded names is the refusal `taken`. */
function taken(error: unknown): boolean {
  const { code, constraint } = sqlState(error);
  return (
    code === '23505' &&
    (constraint === 'church_name_taken' ||
      constraint === 'church_folded' ||
      constraint === 'church_alias_folded')
  );
}

/**
 * The churches by their folded names, each with its aliases; with `search`, those whose name or an alias holds
 * it, whatever its case and accents.
 */
export async function listChurches(client: Client, search = ''): Promise<ChurchRow[]> {
  const { rows } = await client.query(
    `select c.id::text as id, c.name, c.version,
            coalesce(json_agg(json_build_object('id', a.id::text, 'name', a.name)
                              order by a.folded) filter (where a.id is not null), '[]') as aliases
       from church c
       left join church_alias a on a.church_id = c.id
      group by c.id
     having $1::text = ''
         or strpos(c.folded, fold_text($1)) > 0
         or bool_or(strpos(a.folded, fold_text($1)) > 0)
      order by c.folded, c.id`,
    [search],
  );
  return (rows as { id: string; name: string; version: number; aliases: Alias[] }[]).map((row) => ({
    id: row.id,
    name: row.name,
    version: row.version,
    aliases: row.aliases,
  }));
}

/** The names the application form suggests: every church of the list, none of its aliases. */
export async function churchNames(client: Client): Promise<string[]> {
  const { rows } = await client.query(`select name from church order by folded, id`);
  return (rows as { name: string }[]).map((row) => row.name);
}

/** Adds a church. Refused: `invalid`, `taken`. */
export async function addChurch(client: Client, a: { name: unknown }): Promise<string> {
  const name = churchName(a.name);
  let id: string;
  try {
    const { rows } = await client.query(
      `insert into church (name) values ($1) returning id::text as id`,
      [name],
    );
    const [row] = rows as { id: string }[];
    if (row === undefined) throw new PeopleError('not_found');
    id = row.id;
  } catch (error) {
    if (taken(error)) throw new PeopleError('taken');
    throw error;
  }
  await recordChange(client, { action: 'church.add', entity: 'church', entityId: id });
  return id;
}

/** Renames a church read at `version`. Refused: `invalid`, `not_found`, `stale`, `taken`. */
export async function renameChurch(
  client: Client,
  a: { church: string; version: number; name: unknown },
): Promise<void> {
  const church = requireId(a.church);
  const name = churchName(a.name);
  let changed: { rowCount: number | null };
  try {
    changed = await client.query(
      `update church set name = $3, version = version + 1, updated_at = now()
        where id = $1 and version = $2`,
      [church, a.version, name],
    );
  } catch (error) {
    if (taken(error)) throw new PeopleError('taken');
    throw error;
  }
  if (changed.rowCount !== 1) {
    const { rows } = await client.query(`select 1 from church where id = $1`, [church]);
    throw new PeopleError(rows.length === 0 ? 'not_found' : 'stale');
  }
  await recordChange(client, {
    action: 'church.rename',
    entity: 'church',
    entityId: church,
    fields: ['name'],
  });
}

/**
 * Merges the church `church` into `into`: its aliases become the other's, it is removed, and its name becomes
 * an alias of the other. Refused: `same`, `not_found`.
 */
export async function mergeChurch(
  client: Client,
  a: { church: string; into: string },
): Promise<void> {
  const church = requireId(a.church);
  const into = requireId(a.into);
  if (church === into) throw new PeopleError('same');
  const { rows } = await client.query(
    `select id::text as id, name from church where id = any ($1::uuid[]) for update`,
    [[church, into]],
  );
  const found = rows as { id: string; name: string }[];
  const merged = found.find((row) => row.id === church);
  if (merged === undefined || !found.some((row) => row.id === into)) {
    throw new PeopleError('not_found');
  }
  await client.query(`update church_alias set church_id = $2 where church_id = $1`, [church, into]);
  await client.query(`delete from church where id = $1`, [church]);
  await client.query(`insert into church_alias (church_id, name) values ($1, $2)`, [
    into,
    merged.name,
  ]);
  await client.query(`update church set version = version + 1, updated_at = now() where id = $1`, [
    into,
  ]);
  await recordChange(client, { action: 'church.merge', entity: 'church', entityId: church });
}

/**
 * The church a name is, by its own name or an alias, or one added for it (the import). Gives its id and
 * whether it was added.
 */
export async function knownOrAdded(
  client: Client,
  name: string,
): Promise<{ id: string; added: boolean }> {
  const { rows } = await client.query(
    `select c.id::text as id from church c where c.folded = fold_text($1)
     union all
     select a.church_id::text from church_alias a where a.folded = fold_text($1)
     limit 1`,
    [name],
  );
  const [known] = rows as { id: string }[];
  if (known !== undefined) return { id: known.id, added: false };
  const added = await client.query(
    `insert into church (name) values ($1) returning id::text as id`,
    [name],
  );
  const [row] = added.rows as { id: string }[];
  if (row === undefined) throw new PeopleError('not_found');
  return { id: row.id, added: true };
}
