/**
 * The auto-advance of seasons (docs/slices/P1-01.md, decision 8, "src/advance.ts"; the lead's ruling L1):
 * each season with `auto_advance` on whose dates have reached a later state is moved one state at a time up
 * to it, each step its own transaction under the system context `season-advance`, each step checked by the
 * blocking items of the readiness check and stopped at the first that holds it.
 *
 * The worker never leaves `draft` and never enters `announced` or `archived`, so it publishes and withdraws
 * no picture. The guard of `season` compares the dates with the transaction's `now()`; the selection and
 * each step ask `season_due_state(s, now())` too, so the code and the database read one instant per
 * transaction.
 */
import type { Logger } from '@platform/core/log';
import { nextState, SEASON_STATES, type SeasonState } from '@platform/core/season/states';
import { type Context, type Queryable, withContext } from '@platform/db/context';
import { recordChange } from '@platform/db/records';

import { SeasonError } from './errors.ts';
import { readiness } from './readiness.ts';
import { getSeason, seasonRefusal } from './store.ts';

/** The context every query of the auto-advance runs under (03 §3). */
const SEASON_ADVANCE: Context = { system: 'season-advance' };

/** The states the worker moves a season out of. */
const MOVABLE_STATES: readonly SeasonState[] = [
  'announced',
  'registration_open',
  'preparation',
  'in_mission',
];

export interface AdvanceResult {
  /** Each step taken, in the order taken. */
  advanced: { season: string; from: SeasonState; to: SeasonState }[];
  /** Each season stopped by a blocking item, with the state it was held from and the items' codes. */
  held: { season: string; to: SeasonState; codes: string[] }[];
}

/** The place of `state` in the state machine's order. */
function orderOf(state: SeasonState): number {
  return SEASON_STATES.indexOf(state);
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function rowCountOf(result: unknown): number {
  return (result as { rowCount: number | null }).rowCount ?? 0;
}

/** The code an error carries, for a log line: this package's, the driver's SQLSTATE, or `unexpected`. */
function codeOf(error: unknown): string {
  if (error instanceof SeasonError) return error.code;
  const refusal = seasonRefusal(error);
  if (refusal !== null) return refusal.code;
  if (typeof error === 'object' && error !== null) {
    const { code } = error as { code?: unknown };
    if (typeof code === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(code)) return code;
  }
  return 'unexpected';
}

/** The ids of the seasons whose due state is past their state, under the system context. */
async function dueSeasons(client: Queryable): Promise<string[]> {
  return withContext(client, SEASON_ADVANCE, async (inner) => {
    const result = await inner.query(
      `select s.id from season s
        where s.auto_advance
          and s.state = any($1::text[])
          and season_state_order(season_due_state(s, now())) > season_state_order(s.state)
        order by s.id`,
      [MOVABLE_STATES],
    );
    return rowsOf<{ id: string }>(result).map((row) => row.id);
  });
}

type Step =
  | { kind: 'advanced'; from: SeasonState; to: SeasonState }
  | { kind: 'held'; to: SeasonState; codes: string[] }
  | { kind: 'done' };

/**
 * One step of `id`, in a transaction of its own under the system context: the row locked, its due state
 * read at the transaction's instant, the blocking items of the readiness check for the next state, then
 * the update and one `recordChange` (`season.change_state`, field `state`). `done` when the season is gone,
 * no longer moves on its own, or is at or past the state its dates give.
 */
async function step(client: Queryable, id: string): Promise<Step> {
  return withContext(client, SEASON_ADVANCE, async (inner): Promise<Step> => {
    const [row] = rowsOf<{ due: SeasonState; auto_advance: boolean }>(
      await inner.query(
        `select season_due_state(s, now()) as due, s.auto_advance
           from season s where s.id = $1 for update`,
        [id],
      ),
    );
    if (row?.auto_advance !== true) return { kind: 'done' };
    const season = await getSeason(inner, id);
    if (season === null || !MOVABLE_STATES.includes(season.state)) return { kind: 'done' };
    const to = nextState(season.state);
    // The order of the due state, not its equality: a season a person has moved past what its dates give
    // is left alone rather than stepped into a refusal of the guard.
    if (to === null || orderOf(row.due) <= orderOf(season.state)) return { kind: 'done' };

    const blocking = await readiness(inner, season, to, { only: 'blocking' });
    if (blocking.length > 0) {
      return { kind: 'held', to, codes: [...new Set(blocking.map((item) => item.code))] };
    }

    const result = await inner.query(
      `update season set state = $3, version = version + 1, updated_at = now()
        where id = $1 and version = $2`,
      [season.id, season.version, to],
    );
    if (rowCountOf(result) !== 1) throw new SeasonError('stale');
    await recordChange(inner, {
      action: 'season.change_state',
      entity: 'season',
      entityId: season.id,
      fields: ['state'],
    });
    return { kind: 'advanced', from: season.state, to };
  });
}

/**
 * One run of the auto-advance on `client`, a connection outside any transaction (the job's own). The due
 * seasons are selected once; each is stepped up to its due state. A held step is logged at `warn` with the
 * season's id, the state and the items' codes; an error in a season is logged at `error` with its id and
 * code, and the other seasons go on. A line names ids, states and codes, never a text.
 */
export async function advanceSeasons(options: {
  client: Queryable;
  log: Logger;
}): Promise<AdvanceResult> {
  const { client, log } = options;
  const advanced: AdvanceResult['advanced'] = [];
  const held: AdvanceResult['held'] = [];

  for (const season of await dueSeasons(client)) {
    try {
      // At most one step per state the worker moves a season out of.
      let remaining = MOVABLE_STATES.length;
      while (remaining > 0) {
        remaining -= 1;
        const outcome = await step(client, season);
        if (outcome.kind === 'done') break;
        if (outcome.kind === 'held') {
          held.push({ season, to: outcome.to, codes: outcome.codes });
          log.warn('season advance held', {
            season,
            to: outcome.to,
            codes: outcome.codes.join(','),
          });
          break;
        }
        advanced.push({ season, from: outcome.from, to: outcome.to });
        log.info('season advanced', { season, from: outcome.from, to: outcome.to });
      }
    } catch (error) {
      log.error('season advance failed', { season, code: codeOf(error) });
    }
  }
  return { advanced, held };
}
