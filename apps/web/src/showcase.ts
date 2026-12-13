/**
 * What the public site reads of testimonials and the gallery (docs/slices/P2-09.md; PUB-07, PUB-08): the
 * published rows through `@platform/showcase/public` and the views the role `web_ro` may read, on the pool
 * the readers of the pages and the seasons share. Without `DATABASE_WEB_URL` there is nothing to read: the
 * pages say that nothing is published yet.
 */
import type { Logger } from '@platform/core/log';
import { normalId } from '@platform/core/access/scopes';
import {
  type GalleryFilter,
  type PublicGalleryItem,
  type PublicGalleryView,
  type PublicPage,
  type PublicTestimonial,
  readPublicGallery,
  readPublicGalleryItem,
  readPublicTestimonials,
} from '@platform/showcase/public';
import type { Source } from '@platform/showcase/input';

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

export type GalleryPage = PublicPage<PublicGalleryItem> & { counts: Record<Source, number> };

/** Reads what the public site shows of testimonials and the gallery. */
export interface ShowcaseReader {
  testimonials(page: number): Promise<PublicPage<PublicTestimonial>>;
  gallery(filter: GalleryFilter, page: number): Promise<GalleryPage>;
  /** One published picture by the id of its address; `null` for an id out of form or no such picture. */
  galleryItem(id: string): Promise<PublicGalleryView | null>;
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
    gallery: (filter, page) =>
      reading({ ...NONE, counts: { upload: 0, instagram: 0, facebook: 0 } }, (pool) =>
        readPublicGallery(pool, { filter, page }),
      ),
    galleryItem: (id) => {
      const item = normalId(id);
      if (item === undefined) return Promise.resolve(null);
      return reading(null, (pool) => readPublicGalleryItem(pool, item));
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
