/**
 * The state each season's dates give it, and what holds it there (docs/slices/P1-01.md, decision 8: "the
 * editor shows it; it computes the due state when it draws"): the section where a season stands says it beside the next
 * step, and Today among what holds the season back. The due state is the database's
 * `season_due_state(s, now())`, the function the worker asks. A season whose due state is past its state
 * is held when its auto-advance is off, or by the blocking items of the readiness check for the next step,
 * which the worker runs before each step; otherwise the worker moves it at its next run.
 */
import {
  isSeasonState,
  nextState,
  SEASON_STATES,
  type SeasonState,
} from '@platform/core/season/states';
import type { Queryable } from '@platform/db/context';
import { readiness, type ReadinessItem } from '@platform/season/readiness';
import type { Season } from '@platform/season/store';

/** Where a season stands against its dates. */
export type Due =
  /** At the state its dates give, or moved past it by a person. */
  | { kind: 'current' }
  /** A draft, which the worker never moves. */
  | { kind: 'draft' }
  /** In `thanks` or `archived`, which only a person leaves. */
  | { kind: 'final' }
  /** Its dates give a later state, and the worker moves it at its next run. */
  | { kind: 'pending'; due: SeasonState }
  /** Its dates give a later state, and its auto-advance is off. */
  | { kind: 'off'; due: SeasonState }
  /** Its dates give a later state, and the next step is held by these blocking items. */
  | { kind: 'held'; due: SeasonState; items: readonly ReadinessItem[] };

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

const order = (state: SeasonState): number => SEASON_STATES.indexOf(state);

/** The due state of each season, by its id, as the database gives it now. */
async function dueStates(client: Queryable): Promise<Map<string, SeasonState>> {
  const rows = rowsOf<{ id: string; due: string }>(
    await client.query(`select s.id, season_due_state(s, now()) as due from season s`),
  );
  const due = new Map<string, SeasonState>();
  for (const row of rows) if (isSeasonState(row.due)) due.set(row.id, row.due);
  return due;
}

/** Where each of `seasons` stands against its dates, by its id. */
export async function dueOf(
  client: Queryable,
  seasons: readonly Season[],
): Promise<Map<string, Due>> {
  const states = await dueStates(client);
  const result = new Map<string, Due>();
  for (const season of seasons) {
    if (season.state === 'draft') {
      result.set(season.id, { kind: 'draft' });
      continue;
    }
    if (season.state === 'thanks' || season.state === 'archived') {
      result.set(season.id, { kind: 'final' });
      continue;
    }
    const due = states.get(season.id) ?? season.state;
    const next = nextState(season.state);
    if (order(due) <= order(season.state) || next === null) {
      result.set(season.id, { kind: 'current' });
    } else if (!season.autoAdvance) {
      result.set(season.id, { kind: 'off', due });
    } else {
      const items = await readiness(client, season, next, { only: 'blocking' });
      result.set(
        season.id,
        items.length > 0 ? { kind: 'held', due, items } : { kind: 'pending', due },
      );
    }
  }
  return result;
}
