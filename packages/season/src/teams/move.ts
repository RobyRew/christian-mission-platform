/**
 * Moving one or several people between the teams of a season in one act (docs/slices/P1-23.md, section 8): into a team,
 * to a place of its leaders, or out of it. The database decides who goes and says of everybody what became of them
 * (`team_act_move` of 0093_team_places.sql): whoever cannot go stays with the reason, and the others are moved. One Undo
 * takes back the whole act within thirty seconds.
 *
 * Every function runs in its caller's transaction, in a context made for `teams.manage` that reaches the season; raw SQL
 * with bound values only. The changes are recorded by the database, each on its membership.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';

import { refusing, TeamError } from './errors.ts';
import type { TeamFunction } from './input.ts';

/** The most one act names. */
export const MOST_MOVED = 100;

/**
 * Whom to move: a person, or the application a list of people has. `seen` is the team the page showed them in, null for
 * none; left out by a page that does not show it.
 */
export type MoveItem = ({ person: string } | { application: string }) & {
  seen?: string | null | undefined;
};

/**
 * What became of a person: moved, there already (`same`), or why they stayed. `self` is whoever pressed, `candidate`
 * somebody who is not accepted, `consent` somebody under 18 without a parent's agreement that stands, `changed` somebody
 * who was moved by another since the page was drawn.
 */
export const OUTCOMES = ['moved', 'same', 'self', 'candidate', 'consent', 'changed'] as const;
export type MoveOutcome = (typeof OUTCOMES)[number];

export interface MovedPerson {
  person: string;
  application: string | null;
  /** Null for somebody who is not accepted: the page of the teams does not know them. */
  givenName: string | null;
  familyName: string | null;
  outcome: MoveOutcome;
  /** The platform tells them, once the seconds of the Undo are over: their team is open to them. */
  told: boolean;
  /** They knew the team they left. */
  knew: boolean;
  /** They led the team they left, and an advance of its money is in their name. */
  cash: boolean;
  /** The team they left, or for `changed` the one they are in now. */
  from: { id: string; name: string } | null;
  function: TeamFunction | null;
}

export interface TeamMove {
  act: string;
  season: string;
  /** Null for a move out of the teams. */
  team: string | null;
  /** Until when an Undo takes it back, by the clock of the database, and how many seconds that leaves. */
  until: Date;
  left: number;
  undone: boolean;
  people: MovedPerson[];
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/**
 * Moves `items` into `team` with `function`, or out of their teams when `team` is null, and gives the id of the act.
 * Without a function whoever has a team keeps theirs, and whoever has none is a helper. `not_found` for a team or a season
 * out of reach and for nobody of the season, `archived` for one that is over, `invalid` on `person` for none and on
 * `most` for too many.
 */
export async function movePeople(
  client: Queryable,
  move: {
    season: string;
    team: string | null;
    function?: TeamFunction | undefined;
    items: readonly MoveItem[];
  },
): Promise<string> {
  const { season, team, items } = move;
  if (items.length === 0) throw new TeamError('invalid', ['person']);
  if (items.length > MOST_MOVED) throw new TeamError('invalid', ['most']);
  const [row] = rowsOf<{ act: string }>(
    await refusing(() =>
      client.query(`select team_act_move($1, $2, $3, $4::jsonb)::text as act`, [
        season,
        team,
        move.function ?? null,
        JSON.stringify(items),
      ]),
    ),
  );
  if (row === undefined) throw new TeamError('not_found');
  return row.act;
}

/** What became of a move of the caller's own; null for one that is no longer kept, or is somebody else's. */
export async function readMove(client: Queryable, act: string): Promise<TeamMove | null> {
  if (!isId(act)) return null;
  const rows = rowsOf<{
    person: string;
    application: string | null;
    given_name: string | null;
    family_name: string | null;
    outcome: MoveOutcome;
    told: boolean;
    knew: boolean;
    cash: boolean;
    from_team: string | null;
    from_name: string | null;
    to_team: string | null;
    function: TeamFunction | null;
    season: string;
    until: Date;
    left: number;
    undone: boolean;
  }>(
    await client.query(
      `select person::text as person, application::text as application, given_name, family_name, outcome, told, knew,
              cash, from_team::text as from_team, from_name, to_team::text as to_team, function,
              season::text as season, until,
              greatest(0, extract(epoch from until - clock_timestamp()))::float8 as left, undone
         from team_act_read($1)`,
      [act],
    ),
  );
  const [first] = rows;
  if (first === undefined) return null;
  await recordAccess(client, {
    kind: 'read',
    subject: 'team_member',
    filter: { team_act: act },
    rowCount: rows.length,
  });
  return {
    act,
    season: first.season,
    team: first.to_team,
    until: first.until,
    left: first.left,
    undone: first.undone,
    people: rows.map((row) => ({
      person: row.person,
      application: row.application,
      givenName: row.given_name,
      familyName: row.family_name,
      outcome: row.outcome,
      told: row.told,
      knew: row.knew,
      cash: row.cash,
      from:
        row.from_team === null || row.from_name === null
          ? null
          : { id: row.from_team, name: row.from_name },
      function: row.function,
    })),
  };
}

export type UndoOutcome = 'undone' | 'late' | 'changed' | 'none';

/**
 * Puts everybody of a move back as they stood: their team, their function, their tasks, and that they had opened it.
 * `late` once the seconds are over, `changed` when anybody moved one of them since, `none` for no move of the caller's.
 */
export async function undoPeople(client: Queryable, act: string): Promise<UndoOutcome> {
  if (!isId(act)) return 'none';
  const [row] = rowsOf<{ outcome: UndoOutcome }>(
    await refusing(() => client.query(`select team_act_undo($1) as outcome`, [act])),
  );
  return row?.outcome ?? 'none';
}
