/**
 * What the public site reads of the resources (docs/slices/P1-08.md, decision 12; migration
 * 0017_resources.sql): the published resources, their tags of seasons out of `draft` and their items,
 * through the views `resource_public`, `resource_season_public` and `resource_item_public`. It reads nothing
 * else: no table, no unpublished resource, no draft season, no `media_asset`. `web` calls it on a connection
 * of the role `web_ro`, which may read those three views and nothing of the tables.
 *
 * Raw SQL with bound values only; three queries, assembled here. A calendar day is read as the text
 * `YYYY-MM-DD`; a size in bytes (a `bigint`) as text, turned into a number.
 */
import type { Queryable } from '@platform/db/context';
import type { Translated } from '@platform/forms/definition';

import { isResourceKind, isResourceLocale, RESOURCE_KINDS, RESOURCE_LOCALES } from './input.ts';
import type { PublicResource } from './listing.ts';

interface ResourceRow {
  id: string;
  kind: string;
  title: Translated;
  description: Translated | null;
  position: number;
}

interface SeasonRow {
  resource_id: string;
  slug: string;
  name: Translated;
  starts_on: string | null;
  archived: boolean;
}

interface ItemRow {
  resource_id: string;
  locale: string;
  url: string | null;
  public_name: string | null;
  byte_size: string | null;
}

function rowsOf<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

/** A stored size of a file: a whole number of bytes, more than zero; anything else is `null`. */
function bytesOf(value: string | null): number | null {
  if (value === null) return null;
  const bytes = Number(value);
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : null;
}

/** An item of the view, or `null` for a row that is neither a link nor a public PDF with its size. */
function itemOf(row: ItemRow): PublicResource['items'][number] | null {
  if (!isResourceLocale(row.locale)) return null;
  if (row.url !== null) return { locale: row.locale, type: 'link', href: row.url };
  const bytes = bytesOf(row.byte_size);
  if (row.public_name === null || bytes === null) return null;
  return { locale: row.locale, type: 'pdf', href: `/files/${row.public_name}`, bytes };
}

/**
 * The published resources, by kind in the order of decision 2 and then by position, each with its tags of
 * seasons out of `draft` (not archived first, then the newest start first, then by slug) and its items
 * (English, Romanian, Spanish). An item whose PDF is not public and ready is not in the view, so not here.
 */
export async function readPublicResources(client: Queryable): Promise<PublicResource[]> {
  const resourceResult = await client.query(
    `select id, kind, title, description, position
       from resource_public
      order by array_position($1::text[], kind), position, id`,
    [[...RESOURCE_KINDS]],
  );
  const resources: PublicResource[] = [];
  const byId = new Map<string, PublicResource>();
  for (const row of rowsOf<ResourceRow>(resourceResult)) {
    const { kind } = row;
    if (!isResourceKind(kind)) continue;
    const resource: PublicResource = {
      id: row.id,
      kind,
      title: row.title,
      description: row.description ?? null,
      position: row.position,
      seasons: [],
      items: [],
    };
    resources.push(resource);
    byId.set(resource.id, resource);
  }
  if (resources.length === 0) return resources;

  const seasonResult = await client.query(
    `select resource_id, slug, name, starts_on::text as starts_on, archived
       from resource_season_public
      order by archived, starts_on desc nulls last, slug`,
  );
  for (const row of rowsOf<SeasonRow>(seasonResult)) {
    byId.get(row.resource_id)?.seasons.push({
      slug: row.slug,
      name: row.name,
      startsOn: row.starts_on,
      archived: row.archived,
    });
  }

  const itemResult = await client.query(
    `select resource_id, locale, url, public_name, byte_size::text as byte_size
       from resource_item_public
      order by array_position($1::text[], locale), resource_id`,
    [[...RESOURCE_LOCALES]],
  );
  for (const row of rowsOf<ItemRow>(itemResult)) {
    const item = itemOf(row);
    if (item !== null) byId.get(row.resource_id)?.items.push(item);
  }

  return resources;
}
