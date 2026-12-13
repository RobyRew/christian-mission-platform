/**
 * Cash handed to a team's leader before the mission (docs/slices/P3-01.md, FIN-03): who handed how much, in
 * which currency, to which leader, when; the leader confirms receipt. Recorded and voided in a context made
 * for `advances.record` that reaches the season; read under `money.view` (a leader's own team's) or
 * `advances.record`; confirmed by the leader in their own context. Who handed it is who records it (the
 * slice's choice 4). Every function runs in its caller's transaction and sends raw SQL with bound values
 * only.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';

import { FinanceError, refusing } from './errors.ts';
import { type Currency, type Money, rowsOf } from './money.ts';

/** The longest note of an advance, in characters. */
export const ADVANCE_NOTE_MOST = 500;

export interface Advance {
  id: string;
  team: string;
  leader: string;
  amountMinor: number;
  currency: Currency;
  /** The day the cash was handed, `YYYY-MM-DD`. */
  handedOn: string;
  note: string | null;
  handedBy: string;
  recordedAt: Date;
  confirmedAt: Date | null;
  voidedAt: Date | null;
  voidedBy: string | null;
  version: number;
}

interface AdvanceRow {
  id: string;
  team: string;
  leader: string;
  amount_minor: string;
  currency: Currency;
  handed_on: string;
  note: string | null;
  handed_by: string;
  recorded_at: Date;
  confirmed_at: Date | null;
  voided_at: Date | null;
  voided_by: string | null;
  version: number;
}

/**
 * The advances of `season` the context reaches, of one team when `team` is given, the latest handed first.
 * The reading is recorded with its season and its number of rows.
 */
export async function listAdvances(
  client: Queryable,
  season: string,
  team: string | null = null,
): Promise<Advance[]> {
  if (!isId(season) || (team !== null && !isId(team))) throw new FinanceError('not_found');
  const rows = rowsOf<AdvanceRow>(
    await client.query(
      `select id::text as id, team_id::text as team, leader_id::text as leader,
              amount_minor::text as amount_minor, currency, to_char(handed_on, 'YYYY-MM-DD') as handed_on,
              note, handed_by::text as handed_by, recorded_at, confirmed_at, voided_at,
              voided_by::text as voided_by, version
         from cash_advance
        where season_id = $1 and ($2::uuid is null or team_id = $2)
        order by handed_on desc, recorded_at desc, id`,
      [season, team],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'cash_advance',
    filter: team === null ? { season_id: season } : { season_id: season, team_id: team },
    rowCount: rows.length,
  });
  return rows.map((row) => ({
    id: row.id,
    team: row.team,
    leader: row.leader,
    amountMinor: Number(row.amount_minor),
    currency: row.currency,
    handedOn: row.handed_on,
    note: row.note,
    handedBy: row.handed_by,
    recordedAt: row.recorded_at,
    confirmedAt: row.confirmed_at,
    voidedAt: row.voided_at,
    voidedBy: row.voided_by,
    version: row.version,
  }));
}

/** The totals of advances not voided, by currency, in the order of the currencies' codes. */
export function advanceTotals(advances: readonly Advance[]): Money[] {
  const totals = new Map<Currency, number>();
  for (const advance of advances) {
    if (advance.voidedAt !== null) continue;
    totals.set(advance.currency, (totals.get(advance.currency) ?? 0) + advance.amountMinor);
  }
  return [...totals.entries()]
    .sort(([one], [other]) => one.localeCompare(other))
    .map(([currency, amountMinor]) => ({ amountMinor, currency }));
}

/** What a recording of an advance says. */
export interface AdvanceInput {
  team: string;
  leader: string;
  money: Money;
  handedOn: string;
  note: string | null;
}

/**
 * Records cash handed to a leader of a team. Refused: `not_leader` (the person does not lead the team),
 * `self` (one's own advance), `archived`, `not_found` for a team the context does not reach.
 */
export async function recordAdvance(client: Queryable, input: AdvanceInput): Promise<string> {
  if (!isId(input.team) || !isId(input.leader)) throw new FinanceError('not_found');
  if (input.money.amountMinor <= 0) throw new FinanceError('invalid', ['amount']);
  const [row] = rowsOf<{ id: string }>(
    await refusing(() =>
      client.query(
        `insert into cash_advance (season_id, team_id, leader_id, amount_minor, currency, handed_on, note)
         values (team_season($1), $1, $2, $3, $4, $5, $6)
         returning id::text as id`,
        [
          input.team,
          input.leader,
          input.money.amountMinor,
          input.money.currency,
          input.handedOn,
          input.note,
        ],
      ),
    ),
  );
  if (row === undefined) throw new FinanceError('not_found');
  await recordChange(client, {
    action: 'cash_advance.record',
    entity: 'cash_advance',
    entityId: row.id,
    fields: ['leader_id', 'amount_minor', 'currency', 'handed_on', 'note'],
  });
  return row.id;
}

/**
 * Voids an advance its leader has not confirmed, in a context made for `advances.record`. Refused: `done`,
 * `stale`, `not_found`.
 */
export async function voidAdvance(
  client: Queryable,
  change: { advance: string; expected: number },
): Promise<void> {
  if (!isId(change.advance)) throw new FinanceError('not_found');
  const written = rowsOf(
    await refusing(() =>
      client.query(
        `update cash_advance set voided_at = now(), version = version + 1
          where id = $1 and version = $2
         returning id`,
        [change.advance, change.expected],
      ),
    ),
  );
  if (written.length === 0) {
    const found = rowsOf(
      await client.query(`select 1 from cash_advance where id = $1`, [change.advance]),
    );
    throw new FinanceError(found.length > 0 ? 'stale' : 'not_found');
  }
  await recordChange(client, {
    action: 'cash_advance.void',
    entity: 'cash_advance',
    entityId: change.advance,
    fields: ['voided_at'],
  });
}

/**
 * The leader confirms they received an advance, in their own context. Refused: `done` (confirmed or voided
 * already), `not_found` for an advance that is not theirs.
 */
export async function confirmAdvance(client: Queryable, advance: string): Promise<void> {
  if (!isId(advance)) throw new FinanceError('not_found');
  const written = rowsOf(
    await refusing(() =>
      client.query(
        `update cash_advance set confirmed_at = now(), version = version + 1
          where id = $1 and leader_id = ctx_person()
         returning id`,
        [advance],
      ),
    ),
  );
  if (written.length === 0) throw new FinanceError('not_found');
  await recordChange(client, {
    action: 'cash_advance.confirm',
    entity: 'cash_advance',
    entityId: advance,
    fields: ['confirmed_at'],
  });
}
