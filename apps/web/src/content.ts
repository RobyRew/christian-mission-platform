/**
 * What the public site reads of its pages (docs/slices/P1-04.md, decisions 16 and 18): the current
 * published revision of a page, through the views the role `web_ro` may read, on a pool of its own made
 * from `DATABASE_WEB_URL`. Without that setting every page reads as having no content, and the page files
 * decide what that shows.
 */
import { type PageKey } from '@platform/content/blocks';
import { type PublishedPage, readPublishedPage } from '@platform/content/public';
import { createLogger, type LogFields, type Logger } from '@platform/core/log';
import { createPool } from '@platform/db/client';

import { loadSettings } from './settings.ts';

/**
 * The most connections the pool holds open. A page makes two short reads, each on a connection it takes
 * from the pool and gives back, and the database is shared with every other service of the server
 * (docs/plan/02-architecture.md §12).
 */
export const CONTENT_POOL_SIZE = 4;

/**
 * The most left-out blocks the reader remembers having named in the log: more than the pages of the site
 * hold at once (nine pages of thirty blocks), so the pages as they stand are each named once. Reached, as
 * revisions follow each other, the memory is emptied and a block still left out is named once more: the
 * memory stays small, and the log does not grow with the visits to a page.
 */
export const NAMED_BLOCKS_MAX = 500;

/** Reads the published pages of the site. */
export interface ContentReader {
  /**
   * The current published revision of the page `key`, or `null` when it has none or the site reads no
   * database. A database error is logged and a `ContentReadError` is thrown, for the page to answer with
   * the error page.
   */
  pageContent(key: PageKey): Promise<PublishedPage | null>;
}

/**
 * A page that could not be read (docs/slices/P1-04.md, ruling 15): the page and the code of the failure, and
 * nothing else. The driver's error is not its `cause`: the framework logs a thrown error with its stack,
 * message and cause, and the driver's can name the database's host, port, user or a statement.
 */
export class ContentReadError extends Error {
  override readonly name = 'ContentReadError';
  readonly page: PageKey;
  /** A SQLSTATE from the server, a code of the system such as `ECONNREFUSED`, or `null`. */
  readonly code: string | null;

  constructor(page: PageKey, code: string | null) {
    super(`content of page ${page} could not be read (${code ?? 'no code'})`);
    this.page = page;
    this.code = code;
  }
}

/** The code of a failure: a SQLSTATE from the server or a code of the system, or `null`. */
function codeOf(error: unknown): string | null {
  return typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : null;
}

/**
 * The fields a failure is logged by: its name and its code (a SQLSTATE from the server, or a code of the
 * system such as `ECONNREFUSED`). Never its message, which can quote a statement or a value.
 */
function failureFields(error: unknown): LogFields {
  const name = error instanceof Error ? error.name : typeof error;
  return { error: name, code: codeOf(error) };
}

/**
 * A reader on the database at `database`, or one that finds no page when it is `undefined`. The pool is
 * made at the first read, not before, and kept for the life of the process. Its `error` event (an idle
 * connection the server closed, or one out of the pool, which `createPool` passes on) is logged rather than
 * left to end the process.
 */
export function contentReader(database: string | undefined, log: Logger): ContentReader {
  let pool: ReturnType<typeof createPool> | undefined;
  /** The left-out blocks already named in the log, each as its page, key and type. */
  const named = new Set<string>();

  function poolOf(address: string): ReturnType<typeof createPool> {
    if (pool === undefined) {
      pool = createPool(address, CONTENT_POOL_SIZE);
      pool.on('error', (error: unknown) => {
        log.error('content pool error', failureFields(error));
      });
    }
    return pool;
  }

  return {
    async pageContent(key) {
      if (database === undefined) return null;
      let page: PublishedPage | null;
      try {
        page = await readPublishedPage(poolOf(database), key);
      } catch (error) {
        log.error('content read failed', { page: key, ...failureFields(error) });
        throw new ContentReadError(key, codeOf(error));
      }
      // A stored block that no longer passes is left out of the page (decision 18) and named here by its
      // key and type, never by a text: once, not at every reading of its page.
      for (const block of page?.skipped ?? []) {
        const name = `${key}/${block.key}/${block.type}`;
        if (named.has(name)) continue;
        if (named.size >= NAMED_BLOCKS_MAX) named.clear();
        named.add(name);
        log.warn('content block skipped', { page: key, block: block.key, type: block.type });
      }
      return page;
    },
  };
}

let shared: ContentReader | undefined;

/**
 * The current published revision of the page `key`, read with the settings of this process; `null` when
 * the page has none or `DATABASE_WEB_URL` is not set.
 */
export function pageContent(key: PageKey): Promise<PublishedPage | null> {
  // Made at the first call: the settings are read as the middleware reads them, which fails every request
  // before a page is reached when one is at fault.
  shared ??= contentReader(loadSettings(process.env).database, createLogger({ service: 'web' }));
  return shared.pageContent(key);
}
