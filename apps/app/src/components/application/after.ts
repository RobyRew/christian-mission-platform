/**
 * What the app shows of a season that is over (docs/slices/P1-23.md, section 7, "Just back"; docs/slices/P1-22.md, 3.12):
 * the thank-you, the person's own words of it, its pictures on the site and the day everybody looks back together.
 * `AfterCamp.astro` draws it on Today, in My trip and on the page of the application of somebody who has no account.
 *
 * The words of the person are read under `testimonials.submit` of the season and the thank-you in the person's own
 * context, as their pages read them. A part that cannot be read is left out and logged by its name and code.
 */
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import type { Logger } from '@platform/core/log';
import type { Locale } from '@platform/i18n';
import { type PastSeason, readPastSeasons } from '@platform/season/thanks/past';
import { ShowcaseError } from '@platform/showcase/errors';
import type { OwnPage } from '@platform/showcase/own';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { failureFields } from '../../database.ts';
import { webAddress } from '../../layouts/frame.ts';
import type { AppSettings } from '../../settings.ts';
import { loadOwn, SUBMIT } from '../showcase/load.ts';

/** What is shown of a season that is over. */
export interface After {
  /** What the team wrote to everybody who took part; none when it wrote nothing. */
  thanks: PastSeason['thanks'];
  /** The person's words of the season; none for whoever may not write of it, such as somebody without an account. */
  voice: OwnPage | undefined;
}

type Log = Pick<Logger, 'error'>;

/** The thank-you of the season of `id`, as the person who took part in it reads it. */
async function thanksOf(
  pool: pg.Pool,
  person: string,
  id: string,
  log: Log,
): Promise<PastSeason['thanks']> {
  try {
    const seasons = await asOwn(pool, person, (client) => readPastSeasons(client, person));
    return seasons.find((season) => season.id === id)?.thanks ?? null;
  } catch (error) {
    log.error('season thanks failed', failureFields(error));
    return null;
  }
}

/** The person's words of the season of `id`; nothing for whoever may not write of it. */
async function voiceOf(
  pool: pg.Pool,
  actor: Actor | undefined,
  id: string,
  log: Log,
): Promise<OwnPage | undefined> {
  if (actor === undefined || !isPlain(authorize(actor, SUBMIT, { season: id }))) return undefined;
  try {
    return await loadOwn(pool, actor, id);
  } catch (error) {
    if (error instanceof ShowcaseError && error.code === 'not_found') return undefined;
    log.error('own words failed', failureFields(error));
    return undefined;
  }
}

/** What is shown of the season of `id`, over by now, to `person`, whose actor is `actor` when they have an account. */
export async function loadAfter(
  pool: pg.Pool,
  who: { person: string; actor: Actor | undefined },
  id: string,
  log: Log,
): Promise<After> {
  return {
    thanks: await thanksOf(pool, who.person, id, log),
    voice: await voiceOf(pool, who.actor, id, log),
  };
}

/** The pictures of a season on the public site, which shows those of every season while this one has none. */
export function sitePictures(
  settings: Pick<AppSettings, 'webOrigin'>,
  slug: string,
  locale: Locale,
): string {
  return webAddress(settings.webOrigin, `/gallery?season=${encodeURIComponent(slug)}`, locale);
}
