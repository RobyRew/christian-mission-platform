/**
 * What the portal's resources read (docs/slices/P2-05.md): the seasons a reader may open, a season's
 * resources and set list, one resource, and what a device keeps for offline reading. The rules are
 * `@platform/resources/portal`; nothing here decides who reads what.
 *
 * A reader holds `portal.read` (the levels `public` and `missionaries`) and may hold `teams.read` (the level
 * `leaders`): each read runs once under the context of each permission the reader holds plainly, in a
 * transaction of its own, and what they give is joined.
 */
import { type Actor, plainContext } from '@platform/core/access/authorize';
import { type Context, withContext } from '@platform/db/context';
import {
  joinResources,
  joinSeasons,
  joinSetlists,
  offlineResources,
  type PortalResource,
  portalResource,
  portalResources,
  type PortalSeason,
  portalSeasons,
  portalSetlist,
  type PortalSetlistEntry,
} from '@platform/resources/portal';
import type { Song } from '@platform/resources/song';
import type pg from 'pg';

/** The permissions of the levels: `portal.read` first, whose levels are the wider. */
const READING = ['portal.read', 'teams.read'] as const;

/**
 * The contexts of the reader, one for each permission of a level they hold plainly somewhere; a permission
 * held nowhere gives none.
 */
export function readingContexts(actor: Actor): Context[] {
  const contexts: Context[] = [];
  for (const permission of READING) {
    const context = plainContext(actor, permission);
    const opens =
      context.permissions.length > 0 || context.seasons.length > 0 || context.teams.length > 0;
    if (opens) contexts.push({ actor: context });
  }
  return contexts;
}

/** Runs `work` once under each of the reader's contexts, each in a transaction of its own. */
async function inEach<T>(
  pool: pg.Pool,
  actor: Actor,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T[]> {
  const results: T[] = [];
  for (const context of readingContexts(actor)) {
    results.push(await withContext<T, pg.PoolClient>(pool, context, work));
  }
  return results;
}

export interface ResourcesPage {
  seasons: PortalSeason[];
  /** The season shown: the one the address names, by its slug or its id, else the first that is not archived, else the first. */
  season: PortalSeason | undefined;
  resources: PortalResource[];
  setlist: PortalSetlistEntry[];
}

/** The season a reader's page opens with: the first that is not archived, else the first. */
function standing(seasons: readonly PortalSeason[]): PortalSeason | undefined {
  return seasons.find((candidate) => candidate.state !== 'archived') ?? seasons[0];
}

/** The seasons the reader may open and, for the one shown, its resources and set list. */
export async function loadResources(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
): Promise<ResourcesPage> {
  const seasons = joinSeasons(...(await inEach(pool, actor, portalSeasons)));
  const season =
    seasons.find((candidate) => candidate.slug === asked || candidate.id === asked) ??
    standing(seasons);
  if (season === undefined) return { seasons, season, resources: [], setlist: [] };
  const resources = joinResources(
    ...(await inEach(pool, actor, (client) => portalResources(client, season.id))),
  );
  const setlist = joinSetlists(
    ...(await inEach(pool, actor, (client) => portalSetlist(client, season.id))),
  );
  return { seasons, season, resources, setlist };
}

/** One resource the reader may open, with its song: `null` when no context of theirs opens it. */
export async function loadResource(
  pool: pg.Pool,
  actor: Actor,
  id: string,
): Promise<{ resource: PortalResource; song: Song | null } | null> {
  for (const found of await inEach(pool, actor, (client) => portalResource(client, id))) {
    if (found !== null) return found;
  }
  return null;
}

/** The resources marked "available offline" that the reader may open: what their device keeps. */
export async function loadOffline(pool: pg.Pool, actor: Actor): Promise<PortalResource[]> {
  return joinResources(...(await inEach(pool, actor, offlineResources)));
}

/** The songs of the season a reader's page opens with, in their order, for the list their device keeps. */
export async function loadOfflineSetlist(
  pool: pg.Pool,
  actor: Actor,
): Promise<PortalSetlistEntry[]> {
  const season = standing(joinSeasons(...(await inEach(pool, actor, portalSeasons))));
  if (season === undefined) return [];
  return joinSetlists(...(await inEach(pool, actor, (client) => portalSetlist(client, season.id))));
}
