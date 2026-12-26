/**
 * What the page of an application is drawn from beside the application itself (docs/slices/P1-23.md, step B, parcel B7):
 * the look of its season, and, for somebody accepted, their travel and their contribution. A part that cannot be read is
 * left out of the page and logged by its name and code, for the page tells the state of an application first.
 *
 * `loadOwnStatus` reads the whole of it for a session, for the page of who waits at `/` (section 7): what
 * `StatusView.astro` is given on `/apply/[season]` by `handleApply`.
 */
import { type OwnTrip, readOwnTrip } from '@platform/apply/trip/travel';
import { createLogger } from '@platform/core/log';

import { applicantVisit, applyServices, asOwn } from '../../applicant.ts';
import { failureFields } from '../../database.ts';
import { keepBrowser } from '../../pass.ts';
import { accountPart } from '../apply/account.ts';
import type { ApplyContext, OwnPage } from '../apply/contract.ts';
import type { ApplyAstro } from '../apply/handle.ts';
import { loadOwn } from '../apply/load.ts';
import type { AccountPart } from '../apply/one.ts';
import { seasonBySlug } from '../apply/season.ts';

import { type After, loadAfter } from './after.ts';
import { type SeasonLook, seasonLook } from './look.ts';
import { isOver } from './state.ts';

export interface StatusParts {
  look: SeasonLook;
  /** The travel and the contribution of somebody accepted; none of any other, and none that could not be read. */
  trip: OwnTrip | undefined;
  /** What the season leaves behind, for somebody who was accepted to one that is over. */
  after: After | undefined;
}

export async function statusParts(
  context: ApplyContext,
  page: OwnPage,
  now: Date = new Date(),
): Promise<StatusParts> {
  const { pool, season, request, log } = context;
  const look = await seasonLook(pool, season, now);
  const { person } = request;
  if (page.own.status !== 'accepted' || person === undefined) {
    return { look, trip: undefined, after: undefined };
  }
  if (isOver(season)) {
    // Whoever is read here has the code of their email and no role: they write no words for the site.
    const after = await loadAfter(pool, { person, actor: undefined }, season.id, log);
    return { look, trip: undefined, after };
  }
  try {
    const trip = await asOwn(pool, person, (client) => readOwnTrip(client, person, season.slug));
    return { look, trip, after: undefined };
  } catch (error) {
    log.error('application trip failed', failureFields(error));
    return { look, trip: undefined, after: undefined };
  }
}

/** What the page of one application is drawn with. */
export interface OwnStatus {
  context: ApplyContext;
  page: OwnPage;
  account: AccountPart;
}

/** The person's own application to the season of `slug`, or nothing when they have none. Nothing sealed is opened. */
export async function loadOwnStatus(
  astro: ApplyAstro,
  slug: string,
): Promise<OwnStatus | undefined> {
  const { locals, url, cookies } = astro;
  const { requestId, settings } = locals;
  const request = await applicantVisit(astro);
  const { person, session } = request;
  if (person === undefined) return undefined;
  const services = applyServices(settings, session?.sub ?? '', keepBrowser(cookies, settings));
  if (services === undefined) return undefined;
  const { pool } = locals.services();
  const season = await seasonBySlug(pool, slug);
  if (season === null) return undefined;
  const log = createLogger({ service: 'app' }).child({ route: url.pathname, requestId });
  const context: ApplyContext = { request, services, pool, season, url, requestId, log };
  const page = await loadOwn(context, person, { edits: false });
  if (page === undefined) return undefined;
  return { context, page, account: await accountPart(pool, request, url) };
}
