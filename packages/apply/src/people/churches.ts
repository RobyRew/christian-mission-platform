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
import { holdsWords, searchWords } from '@platform/db/search';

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
 * The churches by their folded names, each with its aliases; with `search`, those whose name or an alias holds every
 * word of it, whichever comes first, as a name is looked for everywhere (packages/db/src/search.ts).
 */
export async function listChurches(client: Client, search = ''): Promise<ChurchRow[]> {
  const { rows } = await client.query(
    `select c.id::text as id, c.name, c.version,
            coalesce(json_agg(json_build_object('id', a.id::text, 'name', a.name)
                              order by a.folded) filter (where a.id is not null), '[]') as aliases
       from church c
       left join church_alias a on a.church_id = c.id
      where $1::boolean
         or ${holdsWords('c.name', '$2')}
         or exists (select from church_alias s
                     where s.church_id = c.id and ${holdsWords('s.name', '$2')})
      group by c.id
      order by c.folded, c.id`,
    [search === '', searchWords(search)],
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

/** What a merge made, by which it is taken back: the alias the name became, and the aliases that moved with it. */
export interface Merged {
  alias: string;
  moved: string[];
}

/**
 * Merges the church `church` into `into`: its aliases become the other's, it is removed, and its name becomes
 * an alias of the other. Refused: `same`, `not_found`.
 */
export async function mergeChurch(
  client: Client,
  a: { church: string; into: string },
): Promise<Merged> {
  const church = requireId(a.church);
  const into = requireId(a.into);
  if (church === into) throw new PeopleError('same');
  const { rows } = await client.query(
    `select id::text as id, name from church where id = any ($1::uuid[]) order by id for update`,
    [[church, into]],
  );
  const found = rows as { id: string; name: string }[];
  const merged = found.find((row) => row.id === church);
  if (merged === undefined || !found.some((row) => row.id === into)) {
    throw new PeopleError('not_found');
  }
  const moved = await client.query(
    `update church_alias set church_id = $2 where church_id = $1 returning id::text as id`,
    [church, into],
  );
  await client.query(`delete from church where id = $1`, [church]);
  const { rows: made } = await client.query(
    `insert into church_alias (church_id, name) values ($1, $2) returning id::text as id`,
    [into, merged.name],
  );
  const [alias] = made as { id: string }[];
  if (alias === undefined) throw new PeopleError('not_found');
  await client.query(`update church set version = version + 1, updated_at = now() where id = $1`, [
    into,
  ]);
  await recordChange(client, { action: 'church.merge', entity: 'church', entityId: church });
  return { alias: alias.id, moved: (moved.rows as { id: string }[]).map((row) => row.id) };
}

/**
 * Takes a merge back: the alias `a.alias` is a church of its own again, with the aliases of `a.moved`, which have to be
 * of the church it is taken from. Gives the id of the church. A name that is no alias any more is `state`: somebody took
 * it back a moment before, or merged its church on.
 */
export async function unmergeChurch(
  client: Client,
  a: { alias: string; moved: readonly string[] },
): Promise<string> {
  const alias = requireId(a.alias);
  const moved = [...new Set(a.moved)].map(requireId).filter((id) => id !== alias);
  // The church before its aliases, in the order a merge takes them: the other way round, one that merges this church on
  // at the same moment would wait for the alias held here, and this for the church held there.
  await client.query(
    `select id from church where id = (select church_id from church_alias where id = $1) for update`,
    [alias],
  );
  const { rows } = await client.query(
    `select id::text as id, church_id::text as church, name from church_alias
      where id = any ($1::uuid[]) for update`,
    [[alias, ...moved]],
  );
  const found = rows as { id: string; church: string; name: string }[];
  const taken = found.find((row) => row.id === alias);
  if (taken === undefined || found.length !== moved.length + 1) throw new PeopleError('state');
  if (found.some((row) => row.church !== taken.church)) throw new PeopleError('state');
  // The name leaves the aliases before it is a church's: the list holds each name once (`church_guard`, 0032).
  await client.query(`delete from church_alias where id = $1`, [alias]);
  const added = await client.query(
    `insert into church (name) values ($1) returning id::text as id`,
    [taken.name],
  );
  const [church] = added.rows as { id: string }[];
  if (church === undefined) throw new PeopleError('not_found');
  await client.query(`update church_alias set church_id = $2 where id = any ($1::uuid[])`, [
    moved,
    church.id,
  ]);
  await client.query(`update church set version = version + 1, updated_at = now() where id = $1`, [
    taken.church,
  ]);
  await recordChange(client, { action: 'church.unmerge', entity: 'church', entityId: church.id });
  return church.id;
}

/**
 * How many people came from each church, by its id: whoever was accepted in a season that has begun, or took part in one
 * before the platform, and wrote its name or one of its spellings (docs/slices/P1-23.md, section 5). Whoever is accepted
 * for a season ahead has not come yet. A person who wrote one church twice is counted once, and one who moved from a
 * church to another in both. The database gives the applications and the
 * participations the reader reaches, so the page reads this under `applications.read` for the organisation alone.
 */
export async function churchCounts(client: Client): Promise<ReadonlyMap<string, number>> {
  const { rows } = await client.query(
    `with came as (
       select a.person_id, fold_text(a.core ->> 'church') as folded
         from application a
         join season s on s.id = a.season_id and s.starts_on <= (now() at time zone s.time_zone)::date
        where a.status = 'accepted' and a.submitted_at is not null
       union
       select p.person_id, fold_text(p.church) from participation p
     ), names as (
       select c.id, c.folded from church c
       union all
       select a.church_id, a.folded from church_alias a
     )
     select n.id::text as id, count(distinct coalesce(m.merged_into, m.id))::integer as came
       from names n
       join came on came.folded = n.folded
       join person m on m.id = came.person_id
      group by n.id`,
  );
  return new Map((rows as { id: string; came: number }[]).map((row) => [row.id, row.came]));
}

/** The church of the list a name is, by its own name or an alias. Refused: `merge`, for a name the list does not have. */
export async function churchNamed(client: Client, name: string): Promise<string> {
  const { rows } = await client.query(
    `select c.id::text as id from church c where c.folded = fold_text($1)
     union all
     select a.church_id::text from church_alias a where a.folded = fold_text($1)
     limit 1`,
    [name],
  );
  const [known] = rows as { id: string }[];
  if (known === undefined) throw new PeopleError('merge');
  return known.id;
}

/**
 * The church a name is, by its own name or an alias, or one added for it (the import). Gives its id and
 * whether it was added.
 */
export async function knownOrAdded(
  client: Client,
  name: string,
): Promise<{ id: string; added: boolean }> {
  try {
    return { id: await churchNamed(client, name), added: false };
  } catch (error) {
    if (!(error instanceof PeopleError)) throw error;
  }
  const added = await client.query(
    `insert into church (name) values ($1) returning id::text as id`,
    [name],
  );
  const [row] = added.rows as { id: string }[];
  if (row === undefined) throw new PeopleError('not_found');
  return { id: row.id, added: true };
}
