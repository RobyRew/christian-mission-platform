/**
 * The contexts the tests of the season's store act under (docs/slices/P1-01.md, decision 18): a person's
 * context made for `seasons.manage`, for the organisation or for some seasons, and the worker's.
 */
import type { Context } from '@platform/db/context';

/** A context made for `seasons.manage` held for the whole organisation (a Director, a System Admin). */
export function organisationManager(person: string): Context {
  return {
    actor: {
      person,
      purpose: 'seasons.manage',
      permissions: ['seasons.manage'],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

/** A context made for `seasons.manage` in `seasons` only (a Coordinator of those seasons). */
export function seasonManager(person: string, seasons: readonly string[]): Context {
  return {
    actor: {
      person,
      purpose: 'seasons.manage',
      permissions: [],
      regions: [],
      seasons,
      teams: [],
    },
  };
}

/** The worker's context for the auto-advance (decision 8). */
export const SEASON_ADVANCE: Context = { system: 'season-advance' };
