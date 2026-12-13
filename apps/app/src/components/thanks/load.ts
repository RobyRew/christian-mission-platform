/**
 * What the pages of the thanks and the past seasons read (docs/slices/P4-01.md), each in one transaction: the
 * staff tab under the context of `seasons.manage`, the route's permission (`asStaff`); the portal's pages in the
 * person's own context (`asOwn`), with the person's actor for the layout's navigation. The rules are
 * `@platform/season/thanks/*`; nothing here decides who reads what.
 */
import type { Actor } from '@platform/core/access/authorize';
import {
  type PastSeason,
  type PastSeasonPage,
  readPastSeason,
  readPastSeasons,
} from '@platform/season/thanks/past';
import { readThanksTab, type ThanksTab } from '@platform/season/thanks/thanks';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';
import { loadMore } from '../portal/load.ts';

/** The thank-you tab of `season`. */
export function loadThanksTab(pool: pg.Pool, actor: Actor, season: string): Promise<ThanksTab> {
  return asStaff(pool, actor, 'seasons.manage', (client) => readThanksTab(client, season));
}

/** The person's past seasons, and their actor. */
export interface PastSeasonsPage {
  seasons: PastSeason[];
  actor: Actor | undefined;
}

export function loadPastSeasons(pool: pg.Pool, person: string): Promise<PastSeasonsPage> {
  return asOwn(pool, person, async (client) => {
    const seasons = await readPastSeasons(client, person);
    const { actor } = await loadMore(client, person);
    return { seasons, actor };
  });
}

/** One past season of the person, null when they did not take part in it, and their actor. */
export interface PastSeasonView {
  season: PastSeasonPage | null;
  actor: Actor | undefined;
}

export function loadPastSeason(
  pool: pg.Pool,
  person: string,
  season: string,
): Promise<PastSeasonView> {
  return asOwn(pool, person, async (client) => {
    const found = await readPastSeason(client, person, season);
    const { actor } = await loadMore(client, person);
    return { season: found, actor };
  });
}
