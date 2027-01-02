/**
 * What the section Churches and regions of Settings is drawn from (docs/slices/P1-23.md, section 5), at its own address
 * and at the two that take its posts, `/admin/regions` and `/admin/churches`: the regions with what each is asked for in
 * the season in hand, and the churches with how many came from each. Each is read under the permission of its own guard.
 */
import type { ChurchRow } from '@platform/apply/people/churches';
import type { Actor } from '@platform/core/access/authorize';
import { SEARCH_LONGEST } from '@platform/db/search';
import { listCosts, listRegions, type Region, type SeasonCost } from '@platform/season/store';

import { placeOf } from '../../panel/nav.ts';
import { type FrameSeason, panelFrame } from '../../panel/season.ts';
import { asStaff } from '../../staff.ts';
import { loadChurchCounts, loadChurchList } from '../people/load.ts';
import { CHURCHES_PATH } from '../people/paths.ts';
import { failure } from '../staff/refusal.ts';

/** The parameter of the search among the churches; a church's name is no person's. */
export const SEARCH_PARAMETER = 'q';
/** The parameter that asks for every church, where the list is longer than one piece. */
export const ALL_PARAMETER = 'all';
/** The parameters that name what was just changed. */
export const REGION_PARAMETER = 'region';
export const CHURCH_PARAMETER = 'church';
/** The row of the region that was just changed stands open again. */
export const OPEN_PARAMETER = 'open';
/** The spelling a merge made, and those that moved along with it, by their ids: what takes the merge back. */
export const ALIAS_PARAMETER = 'alias';
export const MOVED_PARAMETER = 'moved';

/** How many churches the page draws at first. */
export const CHURCHES_SHOWN = 60;

export interface ScreenRead {
  regions: Region[];
  /** What each region is asked for in the season in hand, by its key. */
  costs: ReadonlyMap<string, SeasonCost>;
  season: FrameSeason | undefined;
  /** What was searched for among the churches. */
  search: string;
  churches: ChurchRow[];
  /** How many churches the list has, whatever was searched for. */
  all: number;
  /** How many came from each church, by its id, for whoever may count them. */
  came: ReadonlyMap<string, number> | undefined;
}

/** The whole of the section, or nothing when it could not be read, which is logged. */
export async function readScreen(
  locals: App.Locals,
  actor: Actor,
  url: URL,
): Promise<ScreenRead | undefined> {
  const { pool } = locals.services();
  const search = (url.searchParams.get(SEARCH_PARAMETER) ?? '').trim().slice(0, SEARCH_LONGEST);
  try {
    const { season } = await panelFrame(
      locals,
      actor,
      placeOf(CHURCHES_PATH, CHURCHES_PATH, {}),
      url,
    );
    const { regions, costs } = await asStaff(pool, actor, 'seasons.manage', async (client) => ({
      regions: await listRegions(client),
      costs: season === undefined ? [] : await listCosts(client, season.id),
    }));
    const every = await loadChurchList(pool, actor, '');
    const churches = search === '' ? every : await loadChurchList(pool, actor, search);
    return {
      regions,
      costs: new Map(costs.map((cost) => [cost.region, cost])),
      season,
      search,
      churches,
      all: every.length,
      came: await loadChurchCounts(pool, actor),
    };
  } catch (error) {
    failure(error, 'churches and regions not read', {
      requestId: locals.requestId,
      page: 'churches',
    });
    return undefined;
  }
}
