/**
 * What the public site reads of the seasons (docs/slices/P1-01.md, decision 14 and "apps/web — part 1"):
 * the public seasons, the featured one and the regions, through `@platform/season/public` and the views the
 * role `web_ro` may read, on the pool of `database.ts` that the reader of the pages shares. Without
 * `DATABASE_WEB_URL` there is no season and no region, and the page files decide what that shows.
 */
import type { Logger } from '@platform/core/log';
import {
  type PublicRegion,
  type PublicSeason,
  readFeaturedSeason,
  readPublicSeasons,
  readRegions,
} from '@platform/season/public';

import { codeOf, failureFields, lazyPool, type PoolSource, webDatabase } from './database.ts';

/** Reads what the public site shows of the seasons. */
export interface SeasonReader {
  /** The seasons from `announced` to `thanks`, the featured one first; none without a database. */
  publicSeasons(): Promise<PublicSeason[]>;
  /** The featured season, or `null` when none is featured or the site reads no database. */
  featuredSeason(): Promise<PublicSeason | null>;
  /** The regions in the order of their positions; none without a database. */
  regions(): Promise<PublicRegion[]>;
}

/** The readings of a `SeasonReader`, as a failure names them. */
export type SeasonReading = 'public_seasons' | 'featured_season' | 'regions';

/**
 * A reading of the seasons that failed (docs/slices/P1-01.md, "apps/web — part 1"; P-185): the reading and
 * the code of the failure, and nothing else. The driver's error is not its `cause`: the framework logs a
 * thrown error with its stack, message and cause, and the driver's can name the database's host, port, user
 * or a statement.
 */
export class SeasonReadError extends Error {
  override readonly name = 'SeasonReadError';
  readonly reading: SeasonReading;
  /** A SQLSTATE from the server, a code of the system such as `ECONNREFUSED`, or `null`. */
  readonly code: string | null;

  constructor(reading: SeasonReading, code: string | null) {
    super(`seasons reading ${reading} failed (${code ?? 'no code'})`);
    this.reading = reading;
    this.code = code;
  }
}

/** A reader on the pool `poolOf` hands out, or one that finds nothing without it. */
function readerOn(poolOf: PoolSource | undefined, log: Logger): SeasonReader {
  /** Runs `read` on the pool; a failure is logged by its name and code and thrown as a `SeasonReadError`. */
  async function run<T>(
    reading: SeasonReading,
    none: T,
    read: (pool: ReturnType<PoolSource>) => Promise<T>,
  ): Promise<T> {
    if (poolOf === undefined) return none;
    try {
      return await read(poolOf());
    } catch (error) {
      log.error('season read failed', { reading, ...failureFields(error) });
      throw new SeasonReadError(reading, codeOf(error));
    }
  }

  return {
    publicSeasons: () => run('public_seasons', [], readPublicSeasons),
    featuredSeason: () => run('featured_season', null, readFeaturedSeason),
    regions: () => run('regions', [], readRegions),
  };
}

/**
 * A reader on the database at `database`, or one that finds nothing when it is `undefined`, as
 * `contentReader` is made. The pool is the reader's own, made at the first read, not before, and kept for
 * the life of the process; its `error` event is logged as `season pool error` (`lazyPool`).
 */
export function seasonReader(database: string | undefined, log: Logger): SeasonReader {
  return readerOn(database === undefined ? undefined : lazyPool(database, log, 'season'), log);
}

let shared: SeasonReader | undefined;

/** The reader of this process, made at the first call on the pool the reader of the pages shares. */
function sharedReader(): SeasonReader {
  if (shared === undefined) {
    const database = webDatabase();
    shared = readerOn(database.pool, database.log);
  }
  return shared;
}

/** The public seasons, read with the settings of this process; none without `DATABASE_WEB_URL`. */
export function publicSeasons(): Promise<PublicSeason[]> {
  return sharedReader().publicSeasons();
}

/** The featured season, read with the settings of this process; `null` without `DATABASE_WEB_URL`. */
export function featuredSeason(): Promise<PublicSeason | null> {
  return sharedReader().featuredSeason();
}

/** The regions, read with the settings of this process; none without `DATABASE_WEB_URL`. */
export function regions(): Promise<PublicRegion[]> {
  return sharedReader().regions();
}
