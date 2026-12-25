/**
 * What the public page of resources reads and how it writes a few of its parts (docs/slices/P1-08.md,
 * decisions 12 and 13, "apps/web — part 1"): the published resources through `@platform/resources/public`
 * and the views the role `web_ro` may read, on the pool of `database.ts` that the readers of the pages and
 * the seasons share, and on no pool of its own (after the review, ruling 16). Without `DATABASE_WEB_URL`
 * there is no resource, and the page says so.
 *
 * Beside the reader: the address of a view of the filter, the paragraphs of a description and the page's
 * `h1`, pure functions the page and its components call; and the support letter Get involved draws from the
 * same reading (docs/slices/P1-07.md, ruling 20).
 */
import type { Block } from '@platform/content/blocks';
import { resolvedText, type Values } from '@platform/content/values';
import type { Logger } from '@platform/core/log';
import type { Locale } from '@platform/i18n';
import type { ResourceKind } from '@platform/resources/input';
import type { PublicResource } from '@platform/resources/listing';
import { readPublicResources } from '@platform/resources/public';

import { codeOf, failureFields, type PoolSource, webDatabase } from './database.ts';

/** The address of the page: the filter's links and the canonical address (P-43) start from it. */
export const RESOURCES_PATH = '/resources';

/**
 * A reading of the resources that failed (P-185): the code of the failure, and nothing else. The driver's
 * error is not its `cause`: the framework logs a thrown error with its stack, message and cause, and the
 * driver's can name the database's host, port, user or a statement.
 */
export class ResourceReadError extends Error {
  override readonly name = 'ResourceReadError';
  /** A SQLSTATE from the server, a code of the system such as `ECONNREFUSED`, or `null`. */
  readonly code: string | null;

  constructor(code: string | null) {
    super(`resources could not be read (${code ?? 'no code'})`);
    this.code = code;
  }
}

/** Reads what the public site shows of the resources. */
export interface ResourceReader {
  /** The published resources, by kind and position; none without a database. */
  publicResources(): Promise<PublicResource[]>;
}

/** A reader on the pool `poolOf` hands out, or one that finds nothing without it. */
function readerOn(poolOf: PoolSource | undefined, log: Logger): ResourceReader {
  return {
    async publicResources() {
      if (poolOf === undefined) return [];
      try {
        return await readPublicResources(poolOf());
      } catch (error) {
        log.error('resource read failed', failureFields(error));
        throw new ResourceReadError(codeOf(error));
      }
    },
  };
}

let shared: ResourceReader | undefined;

/**
 * The published resources, read with the settings of this process on the pool the readers of the pages and
 * the seasons share; none without `DATABASE_WEB_URL`. A failure is logged by its name and code and thrown as
 * a `ResourceReadError`.
 */
export function publicResources(): Promise<PublicResource[]> {
  if (shared === undefined) {
    const database = webDatabase();
    shared = readerOn(database.pool, database.log);
  }
  return shared.publicResources();
}

/** Where the resources are listed, for the links of their filter. */
export interface ResourcePlace {
  /** The address of the page. */
  path: string;
  /** The anchor of their part, on a page that holds more than them (Get ready, docs/slices/P1-22.md, 3.14). */
  anchor?: string | undefined;
  /** What else the address says that a link of the filter leaves as it is: the month of the dates. */
  keep?: Readonly<Record<string, string>> | undefined;
}

/** The page of the resources alone. */
const RESOURCES_PLACE: ResourcePlace = { path: RESOURCES_PATH };

/**
 * The address of a view of the filter (decision 13): `?season=<slug>` or `?season=all`, then `&kind=<kind>`
 * when a kind is chosen and `&q=<words>` when a title is searched for. It carries no `lang`: the language is
 * the visitor's, never the address's (D-08).
 *
 * On a page that holds more than the resources `&kind=all` is written too: that page shows the first few of
 * them, and whoever chose "All" asked for the rest.
 */
export function filterHref(
  season: string,
  kind: ResourceKind | 'all' = 'all',
  search = '',
  place: ResourcePlace = RESOURCES_PLACE,
): string {
  const query = new URLSearchParams({ ...place.keep, season });
  if (kind !== 'all' || place.anchor !== undefined) query.set('kind', kind);
  if (search !== '') query.set('q', search);
  const anchor = place.anchor === undefined ? '' : `#${place.anchor}`;
  return `${place.path}?${query.toString()}${anchor}`;
}

/**
 * The support letter of the season `season` (docs/slices/P1-07.md, rulings 19, 20 and 23): the first
 * resource, by position, of kind `support_letter` tagged with that season, whatever else it is tagged with,
 * that has an item to open; null without a season or without such a resource.
 */
export function supportLetter(
  resources: readonly PublicResource[],
  season: string | null,
): PublicResource | null {
  if (season === null) return null;
  const letters = resources.filter(
    (resource) =>
      resource.kind === 'support_letter' &&
      resource.items.length > 0 &&
      resource.seasons.some((tag) => tag.slug === season),
  );
  return letters.sort((a, b) => a.position - b.position)[0] ?? null;
}

/**
 * A description as plain text (decision 13): a blank line, or one holding only spaces, ends a paragraph and
 * a single line break is a break within it. Nothing else is read: a `{…}` stays as typed. Each paragraph is
 * its lines, without the spaces at their ends; a paragraph left with no text is dropped.
 */
export function descriptionParagraphs(text: string): string[][] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n[^\S\n]*\n/)
    .map((paragraph) =>
      paragraph
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== ''),
    )
    .filter((lines) => lines.length > 0);
}

/**
 * The page's `h1`: its name from the messages, or null when the first block is a hero whose headline
 * resolves to a text, since `Hero.astro` writes that headline as the `h1`; the same rule as the content pages
 * (docs/slices/P1-07.md, decision 4).
 */
export function resourcesHeading(
  blocks: readonly Block[],
  locale: Locale,
  values: Values,
  name: string,
): string | null {
  const first = blocks[0];
  if (first?.type !== 'hero') return name;
  const headline = resolvedText(first.headline, locale, values);
  return headline === null || headline === '' ? name : null;
}
