/**
 * What the pages of the resources read, each inside the page's transaction (docs/slices/P1-08.md, rulings 18
 * and 20): the list under its filters, grouped by kind, and one resource with the seasons it may be tagged
 * with.
 */
import type { Queryable } from '@platform/db/context';
import { RESOURCE_KINDS, type ResourceKind } from '@platform/resources/input';
import {
  getResource,
  hasLyrics,
  listResources,
  type Resource,
  taggableSeasons,
} from '@platform/resources/store';

import { type ListFilter, UNTAGGED } from './filter.ts';

/** A season a resource may be tagged with, as the store gives it. */
export type TaggableSeason = Awaited<ReturnType<typeof taggableSeasons>>[number];

export interface ListPage {
  /** The kinds with a resource under the filters, in the order of `RESOURCE_KINDS`, each by position. */
  groups: { kind: ResourceKind; resources: Resource[] }[];
  seasons: TaggableSeason[];
  /** The filters in use: an id that names no season is left out. */
  filter: ListFilter;
}

/** The list of the resources under `asked`, with every season for the filter's select. */
export async function loadList(client: Queryable, asked: ListFilter): Promise<ListPage> {
  const seasons = await taggableSeasons(client);
  const { season, ...filter }: ListFilter = asked;
  const known = season === UNTAGGED || seasons.some((candidate) => candidate.id === season);
  const used: ListFilter = known && season !== undefined ? { ...filter, season } : filter;
  const resources = await listResources(client, used);
  return {
    groups: RESOURCE_KINDS.flatMap((kind) => {
      const ofKind = resources.filter((resource) => resource.kind === kind);
      return ofKind.length === 0 ? [] : [{ kind, resources: ofKind }];
    }),
    seasons,
    filter: used,
  };
}

export interface ResourcePage {
  resource: Resource;
  seasons: TaggableSeason[];
  /** Whether a song has lyrics, with which it is published without a file or link (docs/slices/P2-05.md). */
  lyrics: boolean;
}

/** The resource `id` with the seasons it may be tagged with, or `null` when there is none. */
export async function loadResource(client: Queryable, id: string): Promise<ResourcePage | null> {
  const resource = await getResource(client, id);
  if (resource === null) return null;
  return {
    resource,
    seasons: await taggableSeasons(client),
    lyrics: await hasLyrics(client, resource.id),
  };
}
