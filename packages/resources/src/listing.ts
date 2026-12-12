/**
 * The public list of resources as pure functions (docs/slices/P1-08.md, decision 13): which seasons and
 * kinds the filter offers, how a query is read, what is listed under a filter, the order of a resource's
 * items, the name a PDF is downloaded under and the label of its size. No database: `web` gives it what
 * `readPublicResources` read.
 *
 * `cleanName` is P1-03's, the one rule for the name a download is offered under (decision 13).
 */
import { textIn, type Translated } from '@platform/forms/definition';
import { cleanName } from '@platform/media/upload';

import {
  isResourceKind,
  RESOURCE_KINDS,
  RESOURCE_LOCALES,
  type ResourceKind,
  type ResourceLocale,
} from './input.ts';

/** A published resource as the public site sees it. */
export interface PublicResource {
  id: string;
  kind: ResourceKind;
  title: Translated;
  description: Translated | null;
  position: number;
  /** Its tags of seasons out of `draft`; `startsOn` is `YYYY-MM-DD`. */
  seasons: { slug: string; name: Translated; startsOn: string | null; archived: boolean }[];
  /** Its items: a PDF at `/files/<public_name>` with its size in bytes, or a link to its address. */
  items: (
    | { locale: ResourceLocale; type: 'pdf'; href: string; bytes: number }
    | { locale: ResourceLocale; type: 'link'; href: string }
  )[];
}

/** What the page lists: a season's slug or `all`, and a kind or `all`. */
export interface ResourceFilter {
  season: string;
  kind: ResourceKind | 'all';
}

/** A season the filter offers. */
export interface SeasonChoice {
  slug: string;
  name: Translated;
  startsOn: string | null;
  archived: boolean;
}

/** A slug as the season table checks it; anything else in `?season=` is read as absent. */
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SLUG_MAX = 60;

/** The value of `?season=` that lists every published resource. */
const ALL = 'all';

/**
 * Not archived before archived; then the newest start first, a season without a start after those with one;
 * then by slug (P-69).
 */
function compareSeasons(a: SeasonChoice, b: SeasonChoice): number {
  if (a.archived !== b.archived) return a.archived ? 1 : -1;
  if (a.startsOn !== b.startsOn) {
    if (a.startsOn === null) return 1;
    if (b.startsOn === null) return -1;
    // Days written YYYY-MM-DD compare as texts in the order of the calendar.
    return a.startsOn < b.startsOn ? 1 : -1;
  }
  if (a.slug === b.slug) return 0;
  return a.slug < b.slug ? -1 : 1;
}

/** The seasons the listed resources carry, each once, in the order of decision 13. */
export function seasonChoices(resources: readonly PublicResource[]): SeasonChoice[] {
  const bySlug = new Map<string, SeasonChoice>();
  for (const resource of resources) {
    for (const season of resource.seasons) {
      if (bySlug.has(season.slug)) continue;
      bySlug.set(season.slug, {
        slug: season.slug,
        name: season.name,
        startsOn: season.startsOn,
        archived: season.archived,
      });
    }
  }
  return [...bySlug.values()].sort(compareSeasons);
}

/** Whether `resource` is listed under the season filter `season` (a slug or `all`). */
function underSeason(resource: PublicResource, season: string): boolean {
  return season === ALL || resource.seasons.some((tag) => tag.slug === season);
}

/** Whether a resource carries the season `slug`. */
function carried(resources: readonly PublicResource[], slug: string): boolean {
  return resources.some((resource) => resource.seasons.some((tag) => tag.slug === slug));
}

/** The kinds, in the order of `RESOURCE_KINDS`, that the season filter leaves something in. */
export function kindsOffered(resources: readonly PublicResource[], season: string): ResourceKind[] {
  const kinds = new Set<ResourceKind>();
  for (const resource of resources) {
    if (underSeason(resource, season)) kinds.add(resource.kind);
  }
  return RESOURCE_KINDS.filter((kind) => kinds.has(kind));
}

/**
 * The filter a query asks for. `season`: `all`, or the slug of a season a resource carries; without it, or
 * with a slug out of form or that no resource carries, the featured season when a resource carries it and
 * `all` otherwise. `kind`: one of `RESOURCE_KINDS` that the season leaves something in; anything else is
 * `all`. The page never answers 404 for a filter.
 */
export function readFilter(
  query: URLSearchParams,
  resources: readonly PublicResource[],
  featured: string | null,
): ResourceFilter {
  const asked = query.get('season');
  let season: string;
  if (asked === ALL) season = ALL;
  else if (
    asked !== null &&
    asked.length <= SLUG_MAX &&
    SLUG.test(asked) &&
    carried(resources, asked)
  ) {
    season = asked;
  } else if (featured !== null && carried(resources, featured)) season = featured;
  else season = ALL;

  const kind = query.get('kind');
  return {
    season,
    kind: isResourceKind(kind) && kindsOffered(resources, season).includes(kind) ? kind : 'all',
  };
}

/** By position within a kind; the id settles a tie, so that two readings agree. */
function comparePositions(a: PublicResource, b: PublicResource): number {
  if (a.position !== b.position) return a.position - b.position;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/**
 * What the page lists under `filter`: one group per kind, in the order of `RESOURCE_KINDS`, each by
 * position; a kind with nothing is left out. Under a season, the resources tagged with it (a resource with two
 * tags under each); under `all`, every resource, those without a tag included.
 */
export function listed(
  resources: readonly PublicResource[],
  filter: ResourceFilter,
): { kind: ResourceKind; resources: PublicResource[] }[] {
  const kept = resources.filter(
    (resource) =>
      underSeason(resource, filter.season) &&
      (filter.kind === 'all' || resource.kind === filter.kind),
  );
  return RESOURCE_KINDS.flatMap((kind) => {
    const ofKind = kept.filter((resource) => resource.kind === kind).sort(comparePositions);
    return ofKind.length === 0 ? [] : [{ kind, resources: ofKind }];
  });
}

/** The items with the visitor's language first, then English, Romanian, Spanish. */
export function itemsInOrder(
  items: PublicResource['items'],
  locale: ResourceLocale,
): PublicResource['items'] {
  const order: readonly ResourceLocale[] = [
    locale,
    ...RESOURCE_LOCALES.filter((other) => other !== locale),
  ];
  return [...items].sort((a, b) => order.indexOf(a.locale) - order.indexOf(b.locale));
}

/** The name a download falls back to when nothing of the title is left once cleaned. */
const FALLBACK_NAME = 'resource';

/**
 * The name a PDF of the language `locale` is downloaded under: the title in that language, or English,
 * cleaned by `cleanName` (no control character, slash, backslash or direction control), then the language
 * in capitals and `.pdf`, as `Title (RO).pdf`. The suffix is added after the cleaning, so the cut to the
 * longest name never removes it.
 */
export function downloadName(title: Translated, locale: ResourceLocale): string {
  const name = cleanName(textIn(title, locale)) ?? cleanName(title.en) ?? FALLBACK_NAME;
  return `${name} (${locale.toUpperCase()}).pdf`;
}

const KILOBYTE = 1_000;
const MEGABYTE = 1_000_000;

/**
 * The size of a file as the page writes it, in the format of `locale` (I18N-03): whole kilobytes below a
 * megabyte, at least 1 kB, otherwise megabytes with one decimal at most. Decimal units, as `Intl` names
 * them (kB, MB).
 */
export function sizeLabel(bytes: number, locale: ResourceLocale): string {
  const size = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  const kilobytes = Math.max(1, Math.round(size / KILOBYTE));
  if (kilobytes < KILOBYTE) {
    return new Intl.NumberFormat(locale, {
      style: 'unit',
      unit: 'kilobyte',
      unitDisplay: 'short',
      maximumFractionDigits: 0,
    }).format(kilobytes);
  }
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'megabyte',
    unitDisplay: 'short',
    maximumFractionDigits: 1,
  }).format(size / MEGABYTE);
}
