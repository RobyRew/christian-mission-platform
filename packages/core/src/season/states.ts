/**
 * The states of a season and the changes between them (docs/slices/P1-01.md, decisions 7 and 19, and "The
 * state machine"). The database holds the same rules in `season_guard` (0016_season.sql); this module is
 * what the code asks before it writes, and what a screen shows.
 */
import type { Condition } from '../access/catalogue.ts';

export const SEASON_STATES = [
  'draft',
  'announced',
  'registration_open',
  'preparation',
  'in_mission',
  'thanks',
  'archived',
] as const;

export type SeasonState = (typeof SEASON_STATES)[number];

/** The states the public site shows a season in (SEA-07, SEA-08, SEA-10). */
export const PUBLIC_STATES: readonly SeasonState[] = [
  'announced',
  'registration_open',
  'preparation',
  'in_mission',
  'thanks',
];

/** The states the worker may move a season into when its dates arrive (decision 8). */
export const AUTO_STATES: readonly SeasonState[] = [
  'registration_open',
  'preparation',
  'in_mission',
  'thanks',
];

export function isSeasonState(value: unknown): value is SeasonState {
  return typeof value === 'string' && (SEASON_STATES as readonly string[]).includes(value);
}

/** The state after `state` in the order of SEA-02, or nothing after `archived`. */
export function nextState(state: SeasonState): SeasonState | null {
  return SEASON_STATES[SEASON_STATES.indexOf(state) + 1] ?? null;
}

/** Whether a person may move a season from `from` to `to`: one state forward, or from draft to archived. */
export function personMay(from: SeasonState, to: SeasonState): boolean {
  return to === nextState(from) || (from === 'draft' && to === 'archived');
}

/** Whether a change into `to` runs the readiness check first (decision 12): every public state. */
export function needsReadiness(to: SeasonState): boolean {
  return PUBLIC_STATES.includes(to);
}

/** The conditions of P-100 that a season in `state` holds (decision 19). */
export function conditionsOf(state: SeasonState): Condition[] {
  if (state === 'archived') return [];
  if (state === 'preparation' || state === 'in_mission') {
    return ['season_not_archived', 'season_in_preparation_or_mission'];
  }
  return ['season_not_archived'];
}
