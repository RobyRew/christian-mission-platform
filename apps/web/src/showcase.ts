/**
 * What the public site reads of testimonials and the gallery (docs/slices/P2-09.md; PUB-07, PUB-08): the
 * published rows through `@platform/showcase/public` and the views the role `web_ro` may read, on the pool
 * the readers of the pages and the seasons share. Without `DATABASE_WEB_URL` there is nothing to read: the
 * pages say that nothing is published yet.
 */
import type { Logger } from '@platform/core/log';
import { normalId } from '@platform/core/access/scopes';
import type { Locale } from '@platform/i18n';
import {
  type GalleryChoice,
  type GalleryFilter,
  type PublicGalleryView,
  type PublicPage,
  type PublicSeasonName,
  type PublicTestimonial,
  readPublicGallery,
  readPublicGalleryItem,
  readPublicTestimonials,
} from '@platform/showcase/public';
import { wordsIn } from '@platform/showcase/input';

import { codeOf, failureFields, type PoolSource, webDatabase } from './database.ts';

/**
 * A reading that failed (P-185): the code of the failure and nothing else; the driver's error is not its
 * cause, since it can name the database's host, user or a statement.
 */
export class ShowcaseReadError extends Error {
  override readonly name = 'ShowcaseReadError';
  readonly code: string | null;

  constructor(code: string | null) {
    super(`testimonials or the gallery could not be read (${code ?? 'no code'})`);
    this.code = code;
  }
}

export type GalleryPage = Awaited<ReturnType<typeof readPublicGallery>>;

/** Reads what the public site shows of testimonials and the gallery. */
export interface ShowcaseReader {
  testimonials(page: number): Promise<PublicPage<PublicTestimonial>>;
  /** A page of the pictures of a source, and of a season when one is named. */
  gallery(filter: GalleryFilter, page: number, season?: string | null): Promise<GalleryPage>;
  /**
   * One published picture by the id of its address, between its neighbours of `choice`; `null` for an id out
   * of form or no such picture.
   */
  galleryItem(id: string, choice?: GalleryChoice): Promise<PublicGalleryView | null>;
}

const NONE: PublicPage<never> = { items: [], page: 1, pages: 1, total: 0 };

function readerOn(poolOf: PoolSource | undefined, log: Logger): ShowcaseReader {
  const reading = async <T>(
    empty: T,
    work: (pool: ReturnType<PoolSource>) => Promise<T>,
  ): Promise<T> => {
    if (poolOf === undefined) return empty;
    try {
      return await work(poolOf());
    } catch (error) {
      log.error('showcase read failed', failureFields(error));
      throw new ShowcaseReadError(codeOf(error));
    }
  };
  return {
    testimonials: (page) => reading(NONE, (pool) => readPublicTestimonials(pool, page)),
    gallery: (filter, page, season = null) =>
      reading(
        {
          ...NONE,
          counts: { upload: 0, instagram: 0, facebook: 0 },
          seasons: [],
          season: null,
        },
        (pool) => readPublicGallery(pool, { filter, season, page }),
      ),
    galleryItem: (id, choice) => {
      const item = normalId(id);
      if (item === undefined) return Promise.resolve(null);
      return reading(null, (pool) => readPublicGalleryItem(pool, item, choice));
    },
  };
}

let shared: ShowcaseReader | undefined;

/** The reader of this process, made from its settings on first use. */
export function showcaseReader(): ShowcaseReader {
  if (shared === undefined) {
    const database = webDatabase();
    shared = readerOn(database.pool, database.log);
  }
  return shared;
}

/** The address of the gallery, or of one of its pictures, in a choice: what is not chosen is left out. */
export function galleryHref(
  choice: GalleryChoice,
  options: { item?: string; page?: number } = {},
): string {
  const query = new URLSearchParams();
  if (choice.season !== undefined && choice.season !== null) query.set('season', choice.season);
  if (choice.filter !== 'all') query.set('source', choice.filter);
  if (options.page !== undefined && options.page > 1) query.set('page', String(options.page));
  const text = query.toString();
  const path = options.item === undefined ? '/gallery' : `/gallery/${options.item}`;
  return text === '' ? path : `${path}?${text}`;
}

const YEAR = /\b(?:19|20)\d{2}\b/;

/** What a visitor looks for of a season: its year when its name holds one ("Summer Camps 2027"), else its name. */
export function seasonYear(
  season: Pick<PublicSeasonName, 'name'>,
  locale: Locale,
): { text: string; lang: string | undefined } {
  const { text, lang } = wordsIn(season.name, locale);
  const year = YEAR.exec(text)?.[0];
  return year === undefined
    ? { text, lang: lang === locale ? undefined : lang }
    : { text: year, lang: undefined };
}

/**
 * The seasons as a filter names them, by the year, the latest first; by the whole name where two share a
 * year. A season without a year keeps its place after them.
 */
export function seasonLabels(
  seasons: readonly PublicSeasonName[],
  locale: Locale,
): { slug: string; label: string }[] {
  const named = seasons
    .map((season) => ({ season, year: seasonYear(season, locale).text }))
    .sort(
      (a, b) =>
        Number(YEAR.test(b.year)) - Number(YEAR.test(a.year)) ||
        (YEAR.test(a.year) ? b.year.localeCompare(a.year) : 0),
    );
  return named.map(({ season, year }) => ({
    slug: season.slug,
    label:
      named.filter((one) => one.year === year).length > 1
        ? wordsIn(season.name, locale).text
        : year,
  }));
}
