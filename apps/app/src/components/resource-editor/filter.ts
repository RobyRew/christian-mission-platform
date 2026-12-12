/**
 * The filters of the list of resources, kept in its address (docs/slices/P1-08.md, ruling 18): `season` (a
 * season's id, or `none` for the resources without a tag), `kind`, and `published` (`yes` or `no`). A value
 * out of form is read as absent here; an id that names no season is read as absent by the list's reading
 * (./load.ts), which knows the seasons.
 */
import { normalId } from '@platform/core/access/scopes';
import { isResourceKind, type ResourceKind } from '@platform/resources/input';

/** The value of `season` for the resources without a tag. */
export const UNTAGGED = 'none';

export interface ListFilter {
  /** A season's id in normal form, or `none`. */
  season?: string;
  kind?: ResourceKind;
  published?: boolean;
}

/** The filters an address names, each read by its first value. */
export function filterOf(parameters: URLSearchParams): ListFilter {
  const filter: ListFilter = {};
  const season = parameters.get('season') ?? '';
  const id = season === UNTAGGED ? UNTAGGED : normalId(season);
  if (id !== undefined) filter.season = id;
  const kind = parameters.get('kind');
  if (isResourceKind(kind)) filter.kind = kind;
  const published = parameters.get('published');
  if (published === 'yes' || published === 'no') filter.published = published === 'yes';
  return filter;
}

/** The filters as the parameters of an address, the ones that are on alone. */
export function filterParameters(filter: ListFilter): Record<string, string> {
  return {
    ...(filter.season === undefined ? {} : { season: filter.season }),
    ...(filter.kind === undefined ? {} : { kind: filter.kind }),
    ...(filter.published === undefined ? {} : { published: filter.published ? 'yes' : 'no' }),
  };
}

/**
 * Whether the list holds every resource of the kinds it shows, so that a resource's neighbours on the page
 * are its neighbours in the order: neither the season nor the published filter is on.
 */
export function showsNeighbours(filter: ListFilter): boolean {
  return filter.season === undefined && filter.published === undefined;
}
