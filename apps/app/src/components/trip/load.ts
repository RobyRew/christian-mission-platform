/**
 * What the pages of travel, contributions and the T-shirt order read (docs/slices/P2-04.md), each in one
 * transaction under the context of the permission its route was guarded by: `applications.read` for the
 * travel of a season, `applications.read_contribution` for its contributions, `teams.read` for its T-shirt
 * order, the person's own context for their trips. The rules are `@platform/apply/trip/*`; nothing here
 * decides access beyond saying whether the reader may also set what they read, which only decides whether a
 * form is drawn: the post is guarded on its own.
 */
import {
  type ContributionFigures,
  type ContributionFilter,
  type ContributionRow,
  type ContributionState,
  figuresOf,
  filterContributions,
  readSeasonContributions,
} from '@platform/apply/trip/contributions';
import { TripError } from '@platform/apply/trip/errors';
import { readOwnFetchers } from '@platform/apply/trip/fetch';
import {
  chosenSeason,
  listOwnTrips,
  listTripSeasons,
  type OwnTrip,
  readOwnTrip,
  readSeasonTravel,
  type SeasonTravel,
  type TripSeason,
} from '@platform/apply/trip/travel';
import type { TshirtFit, TshirtSize } from '@platform/apply/options';
import { readTshirtOrder, type TshirtOrder } from '@platform/apply/trip/tshirts';
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import type { Queryable } from '@platform/db/context';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';

/** A region of the organisation, by id, with its name in each language. */
export interface Region {
  id: string;
  name: Record<string, string>;
}

/** The organisation's regions in their order: C1 facts, read by any context. */
async function listRegions(client: Queryable): Promise<Region[]> {
  const { rows } = (await client.query(
    `select id::text as id, name from region order by position, key`,
  )) as { rows: Region[] };
  return rows;
}

export interface TravelPage {
  seasons: TripSeason[];
  /** The season shown: the one the address names, else the featured one, else the latest. */
  season: TripSeason | undefined;
  travel: SeasonTravel | undefined;
}

/** The travel of the season `asked` names, under `applications.read`. */
export async function loadTravelPage(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
): Promise<TravelPage> {
  return asStaff(pool, actor, 'applications.read', async (client) => {
    const seasons = await listTripSeasons(client);
    const season = chosenSeason(seasons, asked);
    return {
      seasons,
      season,
      travel: season === undefined ? undefined : await readSeasonTravel(client, season.id),
    };
  });
}

export interface ContributionsPage {
  seasons: TripSeason[];
  season: TripSeason | undefined;
  /** Every row of the season the reader reaches, and the rows the filter keeps. */
  all: ContributionRow[];
  rows: ContributionRow[];
  /** The figures of the filter's region, whatever its state; of the whole season without one. */
  figures: ContributionFigures;
  /** The state the rows are narrowed to: the one asked, or `pending` as the page opens (`pendingFirst`). */
  state: ContributionState | undefined;
  regions: Region[];
  /** Whether the reader holds `contributions.set` plainly for the season: a form is drawn a row. */
  canSet: boolean;
}

/**
 * The contributions of the season `asked` names, under `applications.read_contribution`. With `pendingFirst`, for
 * an address that says nothing of the state, the rows are those still to pay when there are any.
 */
export async function loadContributionsPage(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
  filter: ContributionFilter,
  pendingFirst = false,
): Promise<ContributionsPage> {
  return asStaff(pool, actor, 'applications.read_contribution', async (client) => {
    const seasons = await listTripSeasons(client);
    const season = chosenSeason(seasons, asked);
    const all = season === undefined ? [] : await readSeasonContributions(client, season.id);
    const figures = figuresOf(filterContributions(all, { region: filter.region }));
    const state =
      filter.state ?? (pendingFirst && figures.counts.pending > 0 ? 'pending' : undefined);
    return {
      seasons,
      season,
      all,
      rows: filterContributions(all, { ...filter, state }),
      figures,
      state,
      regions: await listRegions(client),
      canSet:
        season !== undefined &&
        season.state !== 'archived' &&
        isPlain(authorize(actor, 'contributions.set', { season: season.id })),
    };
  });
}

export interface TshirtsPage {
  season: { id: string; slug: string; name: Record<string, string> };
  order: TshirtOrder;
}

/** The T-shirt order of a season, under `teams.read`; `not_found` for a season that is not there. */
export async function loadTshirtsPage(
  pool: pg.Pool,
  actor: Actor,
  season: string,
): Promise<TshirtsPage> {
  return asStaff(pool, actor, 'teams.read', async (client) => {
    const { rows } = (await client.query(
      `select id::text as id, slug, name from season where id = $1`,
      [season],
    )) as { rows: TshirtsPage['season'][] };
    const [found] = rows;
    if (found === undefined) throw new TripError('not_found');
    return { season: found, order: await readTshirtOrder(client, found.id) };
  });
}

/** The person's own trips, in their own context. */
export async function loadOwnTrips(pool: pg.Pool, person: string): Promise<OwnTrip[]> {
  return asOwn(pool, person, (client) => listOwnTrips(client, person));
}

/** The T-shirt a person asked for in their application; a part not given is null. */
export interface OwnShirt {
  size: TshirtSize | null;
  fit: TshirtFit | null;
}

/** The person's own T-shirt, in their own context. */
async function readOwnShirt(client: Queryable, person: string): Promise<OwnShirt | undefined> {
  const { rows } = (await client.query(
    'select tshirt_size as size, tshirt_fit as fit from person where id = $1',
    [person],
  )) as { rows: OwnShirt[] };
  return rows[0];
}

export function loadOwnShirt(pool: pg.Pool, person: string): Promise<OwnShirt | undefined> {
  return asOwn(pool, person, (client) => readOwnShirt(client, person));
}

/** The person's own trips, the name of whoever fetches them by application, and their T-shirt, in their own context. */
export async function loadTravelHome(
  pool: pg.Pool,
  person: string,
): Promise<{
  trips: OwnTrip[];
  fetchers: ReadonlyMap<string, string | null>;
  shirt: OwnShirt | undefined;
}> {
  return asOwn(pool, person, async (client) => {
    const trips = await listOwnTrips(client, person);
    const shirt = await readOwnShirt(client, person);
    return { trips, fetchers: await readOwnFetchers(client), shirt };
  });
}

/** The person's trip of the season whose slug is `slug`, in their own context. */
export async function loadOwnTrip(pool: pg.Pool, person: string, slug: string): Promise<OwnTrip> {
  return asOwn(pool, person, (client) => readOwnTrip(client, person, slug));
}
