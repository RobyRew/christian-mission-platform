/**
 * What the home page reads beside its blocks (docs/slices/P1-06.md, decisions 7, 16 and 20): the featured
 * season once per request, shared with the frame; the published images of the season's hero, on the pool of
 * `database.ts` that the readers of the pages and the seasons share; and what a search engine and a link
 * preview read of the season.
 */
import { giveHref } from '@platform/content/components/give.ts';
import { type PublicImage, readPublicImages } from '@platform/content/public';
import { urlAt } from '@platform/core/identity';
import { homeState, type MainAction, mainAction } from '@platform/home/compose';
import type { Locale } from '@platform/i18n';
import { type Logger } from '@platform/core/log';
import type { PublicSeason } from '@platform/season/public';

import { codeOf, failureFields, type PoolSource, webDatabase } from './database.ts';
import { NEWSLETTER_PATH } from './forms/newsletter.ts';
import { featuredSeason } from './season.ts';
import type { WebSettings } from './settings.ts';
import { siteActions } from './site-actions.ts';

/** The readings of this module, as a failure names them. */
export type HomeReading = 'season_images';

/**
 * A reading of the home page that failed (P-185): the reading and the code of the failure, and nothing
 * else. The driver's error is not its `cause`: the framework logs a thrown error with its stack, message and
 * cause, and the driver's can name the database's host, port, user or a statement.
 */
export class HomeReadError extends Error {
  override readonly name = 'HomeReadError';
  readonly reading: HomeReading;
  /** A SQLSTATE from the server, a code of the system such as `ECONNREFUSED`, or `null`. */
  readonly code: string | null;

  constructor(reading: HomeReading, code: string | null) {
    super(`home reading ${reading} failed (${code ?? 'no code'})`);
    this.reading = reading;
    this.code = code;
  }
}

/**
 * The featured season of this request: read at the first call, and the same promise at every later one,
 * so the page and the frame read it once (decision 7). `read` is the process's reading (`featuredSeason` of
 * season.ts) unless a test gives its own.
 *
 * A failed reading is logged by the reader, by its name and code, and the promise rejects with its
 * `SeasonReadError`: a page that awaits it answers with the error page, and the frame, which catches it,
 * shows no apply action. A handler is attached here so a rejection that only one of them awaits later is
 * never reported by the process as unhandled.
 */
export function featuredFor(
  locals: Pick<App.Locals, 'featured'>,
  read: () => Promise<PublicSeason | null> = featuredSeason,
): Promise<PublicSeason | null> {
  if (locals.featured === undefined) {
    const reading = read();
    void reading.catch(() => undefined);
    locals.featured = reading;
  }
  return locals.featured;
}

/** The app's one address, where its sign-in stands (docs/slices/P1-23.md, section 2), as the head of every page leads to it. */
export const DOOR_PATH = '/';

/**
 * The one action of the site for the featured season's state, on every page alike: apply while registration
 * is open, the giving section during the mission, "Get notified" in every other state; null when the state's action
 * has no address in this deployment. `from` is the host of the other site the visitor came from, for the count of the
 * donate action. `look` is where a season that is over can be seen, which the home page alone knows.
 */
export function mainActionOf(
  season: PublicSeason | null,
  settings: Pick<WebSettings, 'appOrigin' | 'donate' | 'forms'>,
  from?: string,
  look?: string,
): MainAction | null {
  return mainAction(homeState(season), {
    apply: siteActions(season, settings).apply,
    signIn: urlAt(settings.appOrigin, DOOR_PATH),
    notify: settings.forms === undefined ? undefined : NEWSLETTER_PATH,
    give: settings.donate === undefined ? undefined : giveHref(from),
    look,
  });
}

/** The page a season that is over is seen on, while it has enough pictures. */
export const GALLERY_PATH = '/gallery';

/**
 * The season's button of the frame (docs/slices/P1-22.md, 3.14), in the bar and in the menu of every page: the main
 * action of the season's state, so that it says what the page's own says. None for the two whose way stands in the bar
 * already, Donate and the sign-in, and none on the page it leads to.
 */
export function frameActionOf(
  season: PublicSeason | null,
  settings: Pick<WebSettings, 'appOrigin' | 'donate' | 'forms'>,
  here: string,
  look?: string,
): MainAction | undefined {
  const action = mainActionOf(season, settings, undefined, look);
  if (action === null || action.kind === 'donate' || action.kind === 'sign_in') return undefined;
  return action.href === here ? undefined : action;
}

/** Reads the images of the home page that no block names. */
export interface HomeReader {
  /**
   * The published images of the season's hero, by asset id; none without a season, without a hero picture
   * or without a database. A database error is logged and a `HomeReadError` is thrown, for the page to
   * answer with the error page.
   */
  seasonImages(season: PublicSeason | null): Promise<Map<string, PublicImage>>;
}

/**
 * A reader on the pool `poolOf` hands out, or one that finds no image without it. The page's reader is made
 * on the process's shared pool (`seasonImages`), never on a pool of its own (ruling 13).
 */
function readerOn(poolOf: PoolSource | undefined, log: Logger): HomeReader {
  return {
    async seasonImages(season) {
      const hero = season?.hero ?? null;
      if (poolOf === undefined || hero === null) return new Map();
      try {
        return await readPublicImages(poolOf(), [hero.asset]);
      } catch (error) {
        log.error('home read failed', { reading: 'season_images', ...failureFields(error) });
        throw new HomeReadError('season_images', codeOf(error));
      }
    },
  };
}

let shared: HomeReader | undefined;

/**
 * The published images of the featured season's hero, read with the settings of this process on the pool
 * the other readers share; none without `DATABASE_WEB_URL`.
 */
export function seasonImages(season: PublicSeason | null): Promise<Map<string, PublicImage>> {
  if (shared === undefined) {
    const database = webDatabase();
    shared = readerOn(database.pool, database.log);
  }
  return shared.seasonImages(season);
}

/** The organisation that holds an event, as schema.org writes one. */
interface Organizer {
  '@type': 'Organization';
  name: string;
  url: string;
}

/** A season as schema.org describes an event (decision 20). */
export interface EventData {
  '@context': 'https://schema.org';
  '@type': 'Event';
  name: string;
  /** The start instant, as ISO 8601 with its offset. */
  startDate: string;
  /** The end day, `YYYY-MM-DD`. */
  endDate?: string;
  eventStatus: 'https://schema.org/EventScheduled';
  eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode';
  organizer: Organizer;
  /** The town or region, as the season's public place says it (docs/slices/P1-21.md). */
  location?: { '@type': 'Place'; name: string; address: string };
  image?: string;
  url: string;
}

/**
 * The featured season as an event for the home page's structured data, or `undefined` when there is no
 * season or it has no start day (`startsAt` null). Its name and its place in `locale`, else in English; no
 * location without a place (the training venue is the training's). `image` is the address of the link
 * preview's picture (src/link-preview.ts), when there is one.
 */
export function seasonEvent(
  season: PublicSeason | null,
  context: { locale: Locale; organisation: string; origin: string; image?: string | undefined },
): EventData | undefined {
  if (!season?.startsAt) return undefined;
  const home = `${context.origin}/`;
  const place = (season.place?.[context.locale] ?? season.place?.en ?? '').trim();
  return {
    '@context': 'https://schema.org',
    '@type': 'Event',
    name: season.name[context.locale] ?? season.name.en,
    startDate: season.startsAt.toISOString(),
    ...(season.endsOn === null ? {} : { endDate: season.endsOn }),
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    organizer: { '@type': 'Organization', name: context.organisation, url: home },
    ...(place === '' ? {} : { location: { '@type': 'Place', name: place, address: place } }),
    ...(context.image === undefined ? {} : { image: context.image }),
    url: home,
  };
}
