/**
 * What the office's list is drawn from (docs/slices/P1-23.md, section 4 and picture 34), read inside one transaction
 * under `content.manage`: the materials of the season shown with those of no season, which every season reads
 * (`resource_readable`, migration 0036), or all of them; the languages and the recording of each song; and the songs of
 * the season in their order.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { Queryable } from '@platform/db/context';
import type { ResourceLocale } from '@platform/resources/input';
import { getSetlist, type SetlistEntry } from '@platform/resources/setlist';
import { songFacts, type SongFacts } from '@platform/resources/song';
import { listResources, type Resource, taggableSeasons } from '@platform/resources/store';
import type { AstroGlobal } from 'astro';

import { panelFrame } from '../../panel/season.ts';
import { asStaff } from '../../staff.ts';
import { PERMISSION } from './change.ts';
import { type Refusal, refusalOf } from './refusal.ts';

/** A season a material may belong to, as the store gives it. */
export type TaggableSeason = Awaited<ReturnType<typeof taggableSeasons>>[number];

/** A material with the languages it is there in: a file, a link, or for a song its words. */
export interface Material extends Resource {
  languages: ResourceLocale[];
  /** What a phone keeps of it, in bytes. */
  bytes: number;
}

export interface OfficeMaterials {
  seasons: TaggableSeason[];
  /** The season shown; none while the organisation has none. */
  season: TaggableSeason | undefined;
  /** Every material, in the order of the kinds and of their places. */
  everything: Material[];
  /** The songs of the season in their order. */
  setlist: SetlistEntry[];
}

const ORDER: readonly ResourceLocale[] = ['en', 'ro', 'es'];

function materialOf(resource: Resource, song: SongFacts | undefined): Material {
  const there = new Set([...resource.items.map((item) => item.locale), ...(song?.words ?? [])]);
  const files = resource.items.reduce((sum, item) => sum + (item.file?.byteSize ?? 0), 0);
  return {
    ...resource,
    languages: ORDER.filter((locale) => there.has(locale)),
    bytes: files + (song?.audioBytes ?? 0),
  };
}

/** `asked` is a season by its id or its slug; a season not archived stands in for one that is not there. */
export async function loadOffice(
  client: Queryable,
  asked: string | undefined,
): Promise<OfficeMaterials> {
  const seasons = await taggableSeasons(client);
  const season =
    seasons.find((each) => each.id === asked || each.slug === asked) ??
    seasons.find((each) => each.state !== 'archived') ??
    seasons[0];
  const resources = await listResources(client);
  const songs = await songFacts(client);
  return {
    seasons,
    season,
    everything: resources.map((resource) => materialOf(resource, songs.get(resource.id))),
    setlist: season === undefined ? [] : await getSetlist(client, season.id),
  };
}

/** Whether a season reads a material: one tagged with it, or one of no season. */
export function ofThatSeason(
  material: Pick<Resource, 'seasons'>,
  season: string | undefined,
): boolean {
  return material.seasons.length === 0 || material.seasons.some((tag) => tag.id === season);
}

/** The materials the season shown reads. */
export function ofSeason(office: OfficeMaterials): Material[] {
  return office.everything.filter((each) => ofThatSeason(each, office.season?.id));
}

type Asked = Pick<AstroGlobal, 'locals' | 'url'>;

/**
 * The list for the season the address names, or else the season in the frame. A failure is logged and drawn as the
 * refusal it is.
 */
export async function readOffice(
  astro: Asked,
  actor: Actor,
  season: string | null = astro.url.searchParams.get('season'),
): Promise<{ office: OfficeMaterials } | { refusal: Refusal }> {
  try {
    const asked =
      season === null || season === ''
        ? (await panelFrame(astro.locals, actor, { pattern: '/materials', params: {} }, astro.url))
            .season?.id
        : season;
    const office = await asStaff(astro.locals.services().pool, actor, PERMISSION, (client) =>
      loadOffice(client, asked),
    );
    return { office };
  } catch (error) {
    return {
      refusal: refusalOf(error, { requestId: astro.locals.requestId, page: 'resource.list' }),
    };
  }
}

/** Whether a material may be published now: it has something to open, and a season that is no draft or none. */
export function publishable(
  material: Pick<Material, 'publishedAt' | 'languages' | 'seasons'>,
): boolean {
  return material.publishedAt === null && material.languages.length > 0 && !draftsOnly(material);
}

/** Tags of draft seasons only, which a publication refuses (docs/slices/P1-08.md, decision 7). */
export function draftsOnly(material: Pick<Material, 'seasons'>): boolean {
  return (
    material.seasons.length > 0 && material.seasons.every((season) => season.state === 'draft')
  );
}
