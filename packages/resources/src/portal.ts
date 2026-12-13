/**
 * What the portal reads of the resources (docs/slices/P2-05.md; POR-02, POR-03, OFF-02): the seasons a reader
 * may open, a season's resources and set list, one resource with its song, and what a reader's device keeps
 * for offline reading.
 *
 * Every function runs inside its caller's `withContext`, made for `portal.read` (the levels `public` and
 * `missionaries`) or for `teams.read` (the level `leaders`), and asks the database's one rule,
 * `resource_readable(resource, season)` or `resource_open(resource)` of 0036_portal_resources.sql, which
 * answers by that context. A context made for anything else reads nothing. A reader who holds both runs each
 * read once under each context and joins what they give (`joinResources`).
 *
 * Raw SQL with bound values only. A PDF is listed only when it is ready; links as they are.
 */
import type { SeasonState } from '@platform/core/season/states';
import type { Queryable } from '@platform/db/context';
import type { Translated } from '@platform/forms/definition';

import type { AccessLevel, ResourceKind, ResourceLocale } from './input.ts';
import { RESOURCE_KINDS, RESOURCE_LOCALES } from './input.ts';
import { getSong, type Song } from './song.ts';
import { idOf } from './store.ts';

/** A season whose portal the reader may open. */
export interface PortalSeason {
  id: string;
  slug: string;
  name: Translated;
  state: SeasonState;
  startsOn: string | null;
}

/** One file or link of a resource in the portal. */
export type PortalItem =
  | { locale: ResourceLocale; type: 'pdf'; asset: string; bytes: number }
  | { locale: ResourceLocale; type: 'link'; href: string };

/** A resource as the portal lists it. */
export interface PortalResource {
  id: string;
  kind: ResourceKind;
  title: Translated;
  description: Translated | null;
  position: number;
  access: AccessLevel;
  offline: boolean;
  /** Raised by every write: what names the copy a device keeps. */
  version: number;
  items: PortalItem[];
  /** For a song: the languages of its lyrics, and the asset of its recording once it is ready. */
  song: { lyrics: ResourceLocale[]; audio: string | null } | null;
}

/** One place of a season's set list. */
export interface PortalSetlistEntry {
  resource: string;
  position: number;
  title: Translated;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

const KIND_ORDER = [...RESOURCE_KINDS];
const LOCALE_ORDER = [...RESOURCE_LOCALES];

/**
 * The seasons out of draft whose portal the context reaches, for either permission of a level; the newest
 * start first, a season without a start last.
 */
export async function portalSeasons(client: Queryable): Promise<PortalSeason[]> {
  const rows = rowsOf<{
    id: string;
    slug: string;
    name: Translated;
    state: SeasonState;
    starts_on: string | null;
  }>(
    await client.query(
      `select s.id, s.slug, s.name, s.state, s.starts_on::text as starts_on
         from season s
        where s.state <> 'draft'
          and (portal_reach('portal.read', s.id) or portal_reach('teams.read', s.id))
        order by s.starts_on desc nulls last, s.slug`,
    ),
  );
  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    state: row.state,
    startsOn: row.starts_on,
  }));
}

interface ResourceRow {
  id: string;
  kind: ResourceKind;
  title: Translated;
  description: Translated | null;
  position: number;
  access_level: AccessLevel;
  offline: boolean;
  version: number;
}

/** The items and the song facts of these resources, in the order of the rows. */
async function assemble(
  client: Queryable,
  rows: readonly ResourceRow[],
): Promise<PortalResource[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const items = rowsOf<{
    resource_id: string;
    locale: ResourceLocale;
    url: string | null;
    asset_id: string | null;
    byte_size: string | number | null;
  }>(
    await client.query(
      `select i.resource_id, i.locale, i.url, i.asset_id, a.byte_size
         from resource_item i
         left join media_asset a on a.id = i.asset_id
        where i.resource_id = any($1::uuid[])
          and (i.url is not null or a.state = 'ready')
        order by array_position($2::text[], i.locale)`,
      [ids, LOCALE_ORDER],
    ),
  );
  const songs = rowsOf<{
    resource_id: string;
    audio: string | null;
    lyrics: ResourceLocale[] | null;
  }>(
    await client.query(
      `select s.resource_id,
              case when a.state = 'ready' then s.audio_asset_id end as audio,
              (select array_agg(l.locale order by array_position($2::text[], l.locale))
                 from song_lyrics l where l.resource_id = s.resource_id) as lyrics
         from song s
         left join media_asset a on a.id = s.audio_asset_id
        where s.resource_id = any($1::uuid[])`,
      [ids, LOCALE_ORDER],
    ),
  );
  return rows.map((row) => {
    const song = songs.find((candidate) => candidate.resource_id === row.id);
    return {
      id: row.id,
      kind: row.kind,
      title: row.title,
      description: row.description ?? null,
      position: row.position,
      access: row.access_level,
      offline: row.offline,
      version: row.version,
      items: items
        .filter((item) => item.resource_id === row.id)
        .map((item): PortalItem =>
          item.asset_id === null
            ? { locale: item.locale, type: 'link', href: item.url ?? '' }
            : {
                locale: item.locale,
                type: 'pdf',
                asset: item.asset_id,
                // A bigint comes from the driver as text; a PDF of a few MiB is far inside a number.
                bytes: Number(item.byte_size ?? 0),
              },
        ),
      song: row.kind !== 'song' ? null : { lyrics: song?.lyrics ?? [], audio: song?.audio ?? null },
    };
  });
}

const COLUMNS = `r.id, r.kind, r.title, r.description, r.position, r.access_level, r.offline, r.version`;

/**
 * The resources of a season's portal that the context opens, by kind in the order of the kinds, then by
 * place; empty for a season id out of form.
 */
export async function portalResources(
  client: Queryable,
  season: string,
): Promise<PortalResource[]> {
  const id = idOf(season);
  if (id === null) return [];
  const rows = rowsOf<ResourceRow>(
    await client.query(
      `select ${COLUMNS} from resource r
        where resource_readable(r.id, $1)
        order by array_position($2::text[], r.kind), r.position, r.id`,
      [id, KIND_ORDER],
    ),
  );
  return assemble(client, rows);
}

/** A season's set list as the context opens it: the songs it may read, in their order. */
export async function portalSetlist(
  client: Queryable,
  season: string,
): Promise<PortalSetlistEntry[]> {
  const id = idOf(season);
  if (id === null) return [];
  const rows = rowsOf<{ resource_id: string; position: number; title: Translated }>(
    await client.query(
      `select l.resource_id, l.position, r.title
         from season_setlist l
         join resource r on r.id = l.resource_id
        where l.season_id = $1 and resource_readable(l.resource_id, l.season_id)
        order by l.position`,
      [id],
    ),
  );
  return rows.map((row) => ({
    resource: row.resource_id,
    position: row.position,
    title: row.title,
  }));
}

/**
 * One resource the context opens in the portal of some season, with its song for a song: `null` when it
 * opens none, or for an id out of form.
 */
export async function portalResource(
  client: Queryable,
  id: string,
): Promise<{ resource: PortalResource; song: Song | null } | null> {
  const resourceId = idOf(id);
  if (resourceId === null) return null;
  const rows = rowsOf<ResourceRow>(
    await client.query(
      `select ${COLUMNS} from resource r where r.id = $1 and resource_open(r.id)`,
      [resourceId],
    ),
  );
  const [resource] = await assemble(client, rows);
  if (resource === undefined) return null;
  return {
    resource,
    song: resource.kind === 'song' ? await getSong(client, resource.id) : null,
  };
}

/**
 * The resources marked "available offline" that the context opens in the portal of some season (OFF-02),
 * by kind, then by place: what a reader's device keeps.
 */
export async function offlineResources(client: Queryable): Promise<PortalResource[]> {
  const rows = rowsOf<ResourceRow>(
    await client.query(
      `select ${COLUMNS} from resource r
        where r.offline and resource_open(r.id)
        order by array_position($1::text[], r.kind), r.position, r.id`,
      [KIND_ORDER],
    ),
  );
  return assemble(client, rows);
}

/** The resources of two readings joined, each once, in the order of the kinds, then by place. */
export function joinResources(...lists: readonly (readonly PortalResource[])[]): PortalResource[] {
  const byId = new Map<string, PortalResource>();
  for (const list of lists) for (const resource of list) byId.set(resource.id, resource);
  return [...byId.values()].sort(
    (one, other) =>
      KIND_ORDER.indexOf(one.kind) - KIND_ORDER.indexOf(other.kind) ||
      one.position - other.position ||
      one.id.localeCompare(other.id),
  );
}

/** Two readings of a set list joined, each song once, by place. */
export function joinSetlists(
  ...lists: readonly (readonly PortalSetlistEntry[])[]
): PortalSetlistEntry[] {
  const byId = new Map<string, PortalSetlistEntry>();
  for (const list of lists) for (const entry of list) byId.set(entry.resource, entry);
  return [...byId.values()].sort((one, other) => one.position - other.position);
}

/** Two readings of the seasons joined, each once, the newest start first. */
export function joinSeasons(...lists: readonly (readonly PortalSeason[])[]): PortalSeason[] {
  const byId = new Map<string, PortalSeason>();
  for (const list of lists) for (const season of list) byId.set(season.id, season);
  return [...byId.values()].sort(
    (one, other) =>
      (other.startsOn ?? '').localeCompare(one.startsOn ?? '') ||
      one.slug.localeCompare(other.slug),
  );
}
