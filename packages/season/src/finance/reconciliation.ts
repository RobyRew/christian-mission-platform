/**
 * The reconciliation of a team's cash and the close of a season's money (docs/slices/P3-04.md; FIN-11). A
 * leader of the team confirms in their own context; a reviewer (`expenses.review` held plainly) reviews; a
 * person who holds `reconciliation.close` closes; either of the last two sends it back with a note. The figures
 * are the database's (`team_ledger` of 0053): per currency, the cash handed and confirmed less the accepted
 * expenses paid from it and from the leader's own money (the slice's choice 2). Who may make which move, and
 * that the ledger is held from the confirmation, are the database's guards; nothing here decides access.
 * Every function runs in its caller's transaction and sends raw SQL with bound values only.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';

import { FinanceError, refusing } from './errors.ts';
import { type Currency, readText, rowsOf } from './money.ts';

/** The states of a reconciliation; a team without one is open. */
export const RECONCILIATION_STATES = ['confirmed', 'reviewed', 'returned', 'closed'] as const;
export type ReconciliationState = (typeof RECONCILIATION_STATES)[number];

/** The longest note of a review or a return. */
export const RECONCILIATION_NOTE_MOST = 1000;

/** One currency of a team's ledger, in minor units. */
export interface LedgerLine {
  currency: Currency;
  /** The cash handed to the team's leaders and confirmed by them. */
  handed: number;
  /** Accepted expenses paid from the advance. */
  advance: number;
  /** Accepted expenses paid from the leader's own money. */
  own: number;
  /** Accepted expenses paid otherwise: not the leader's cash, not in the balance. */
  other: number;
  /** Positive: cash to return. Negative: owed to the leader. */
  balance: number;
}

/** A team's reconciliation as it stands. */
export interface Reconciliation {
  team: string;
  season: string;
  state: ReconciliationState;
  /** What the leader confirmed. */
  figures: LedgerLine[];
  confirmedBy: string;
  confirmedAt: Date;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  returnedBy: string | null;
  returnedAt: Date | null;
  closedBy: string | null;
  closedAt: Date | null;
  /** Who received the cash the team gave back, and on which day; a team closed before 0097 has neither. */
  cashReceivedBy: string | null;
  cashReceivedOn: string | null;
  note: string | null;
  version: number;
}

/** What waits in one currency of a team's ledger and is in none of its figures, in minor units. */
export interface WaitingLine {
  currency: Currency;
  /** Cash handed to the team's leaders that they have not confirmed. */
  cash: number;
  /** Expenses not decided, a draft included, paid from the advance or from the leader's own money. */
  expenses: number;
}

/** The ledger of a team now, what still waits in it, and its reconciliation when there is one. */
export interface TeamLedger {
  team: string;
  /** The figures counted now from the rows the reader reaches. */
  live: LedgerLine[];
  /** Expenses not decided and advances neither confirmed nor voided. */
  pending: number;
  /** What those come to, by currency; empty when nothing waits. */
  waiting: WaitingLine[];
  reconciliation: Reconciliation | null;
}

/** The figures a reader is shown: the ones confirmed while the ledger is held, else the ones counted now. */
export function shownFigures(ledger: TeamLedger): LedgerLine[] {
  const held = ledger.reconciliation;
  return held !== null && held.state !== 'returned' ? held.figures : ledger.live;
}

/** Whether the team's money is held: confirmed, reviewed or closed. */
export function isHeld(reconciliation: Reconciliation | null): boolean {
  return reconciliation !== null && reconciliation.state !== 'returned';
}

/** What may be said of a team's balance in one currency. */
export interface TeamBalance {
  currency: Currency;
  /** The figures shown; all zero in a currency in which something only waits. */
  line: LedgerLine;
  /** What waits in this currency while anything of the team does; null once nothing does. */
  waiting: Omit<WaitingLine, 'currency'> | null;
  /**
   * With nothing waiting, what is returned or owed. Until then, what it would be with everything that waits
   * confirmed and accepted: a condition to be said with the figure, never a verdict.
   */
  balance: number;
}

/**
 * The balance of a team in each currency of its ledger. The figures leave out the cash its leader has not
 * confirmed and the expenses nobody has decided, so while one of them waits their balance says the opposite of
 * what is true: a leader who holds the cash reads as somebody the organisation owes. A page says who returns
 * what only for a balance with nothing `waiting`.
 */
export function balancesOf(ledger: TeamLedger): TeamBalance[] {
  const lines = shownFigures(ledger);
  if (isHeld(ledger.reconciliation) || ledger.pending === 0) {
    return lines.map((line) => ({
      currency: line.currency,
      line,
      waiting: null,
      balance: line.balance,
    }));
  }
  const currencies = new Set([...lines, ...ledger.waiting].map((each) => each.currency));
  return [...currencies].sort().map((currency) => {
    const line = lines.find((each) => each.currency === currency) ?? {
      currency,
      handed: 0,
      advance: 0,
      own: 0,
      other: 0,
      balance: 0,
    };
    const { cash, expenses } = ledger.waiting.find((each) => each.currency === currency) ?? {
      cash: 0,
      expenses: 0,
    };
    return {
      currency,
      line,
      waiting: { cash, expenses },
      balance: line.balance + cash - expenses,
    };
  });
}

function lineOf(value: unknown): LedgerLine | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const row = value as Record<string, unknown>;
  const number = (name: string): number => {
    const found = row[name];
    return typeof found === 'number' ? found : Number(found ?? 0);
  };
  const currency = row['currency'];
  if (typeof currency !== 'string') return undefined;
  return {
    currency: currency as Currency,
    handed: number('handed'),
    advance: number('advance'),
    own: number('own'),
    other: number('other'),
    balance: number('balance'),
  };
}

/** The lines of a ledger as the database writes them (`team_ledger`). */
export function linesOf(value: unknown): LedgerLine[] {
  if (!Array.isArray(value)) return [];
  return value.map(lineOf).filter((line): line is LedgerLine => line !== undefined);
}

interface ReconciliationSqlRow {
  team: string;
  season: string;
  state: ReconciliationState;
  figures: unknown;
  confirmed_by: string;
  confirmed_at: Date;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  returned_by: string | null;
  returned_at: Date | null;
  closed_by: string | null;
  closed_at: Date | null;
  cash_received_by: string | null;
  cash_received_on: string | null;
  note: string | null;
  version: number;
}

const RECONCILIATION_SELECT = `
  select team_id::text as team, season_id::text as season, state, figures,
         confirmed_by::text as confirmed_by, confirmed_at, reviewed_by::text as reviewed_by, reviewed_at,
         returned_by::text as returned_by, returned_at, closed_by::text as closed_by, closed_at,
         cash_received_by::text as cash_received_by,
         to_char(cash_received_on, 'YYYY-MM-DD') as cash_received_on, note, version
    from team_reconciliation`;

function reconciliationOf(row: ReconciliationSqlRow): Reconciliation {
  return {
    team: row.team,
    season: row.season,
    state: row.state,
    figures: linesOf(row.figures),
    confirmedBy: row.confirmed_by,
    confirmedAt: row.confirmed_at,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    returnedBy: row.returned_by,
    returnedAt: row.returned_at,
    closedBy: row.closed_by,
    closedAt: row.closed_at,
    cashReceivedBy: row.cash_received_by ?? null,
    cashReceivedOn: row.cash_received_on ?? null,
    note: row.note,
    version: row.version,
  };
}

/**
 * The reconciliations of `season` the context reads, by team. The reading is recorded: a reconciliation
 * names who confirmed, reviewed and closed it.
 */
export async function listReconciliations(
  client: Queryable,
  season: string,
): Promise<Map<string, Reconciliation>> {
  if (!isId(season)) throw new FinanceError('not_found');
  const rows = rowsOf<ReconciliationSqlRow>(
    await client.query(`${RECONCILIATION_SELECT} where season_id = $1`, [season]),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'team_reconciliation',
    filter: { season_id: season },
    rowCount: rows.length,
  });
  return new Map(rows.map((row) => [row.team, reconciliationOf(row)]));
}

/**
 * What waits in the ledger of `team`, by currency, from the rows the context reaches: the counterpart of
 * `team_ledger`, which counts the cash confirmed and the expenses accepted. An expense paid otherwise is in no
 * balance, so it is left out here too.
 */
async function readWaiting(client: Queryable, team: string): Promise<WaitingLine[]> {
  return rowsOf<{ currency: Currency; cash: string; expenses: string }>(
    await client.query(
      `with cash as (
         select a.currency, sum(a.amount_minor) as amount
           from cash_advance a
          where a.team_id = $1 and a.confirmed_at is null and a.voided_at is null
          group by a.currency
       ),
       spent as (
         select r.currency, sum(r.amount_minor) as amount
           from expense e
           join lateral (
             select x.currency, x.amount_minor, x.paid_from from expense_revision x
              where x.expense_id = e.id order by x.number desc limit 1
           ) r on true
          where e.team_id = $1 and e.state in ('draft', 'submitted', 'queried')
            and r.paid_from in ('advance', 'own')
          group by r.currency
       )
       select coalesce(c.currency, s.currency) as currency, coalesce(c.amount, 0)::text as cash,
              coalesce(s.amount, 0)::text as expenses
         from cash c full join spent s on s.currency = c.currency
        order by 1`,
      [team],
    ),
  ).map((row) => ({
    currency: row.currency,
    cash: Number(row.cash),
    expenses: Number(row.expenses),
  }));
}

/** The ledger of `team` as the context reaches it, and its reconciliation. The reading is recorded. */
export async function readLedger(client: Queryable, team: string): Promise<TeamLedger> {
  if (!isId(team)) throw new FinanceError('not_found');
  const [counted] = rowsOf<{ live: unknown; pending: number }>(
    await client.query(`select team_ledger($1) as live, team_ledger_pending($1) as pending`, [
      team,
    ]),
  );
  const [row] = rowsOf<ReconciliationSqlRow>(
    await client.query(`${RECONCILIATION_SELECT} where team_id = $1`, [team]),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'team_reconciliation',
    filter: { team_id: team },
    rowCount: row === undefined ? 0 : 1,
  });
  const pending = counted?.pending ?? 0;
  return {
    team,
    live: linesOf(counted?.live),
    pending,
    waiting: pending === 0 ? [] : await readWaiting(client, team),
    reconciliation: row === undefined ? null : reconciliationOf(row),
  };
}

/** The ledgers of several teams, in their order. */
export async function readLedgers(
  client: Queryable,
  teams: readonly string[],
): Promise<TeamLedger[]> {
  const ledgers: TeamLedger[] = [];
  for (const team of teams) ledgers.push(await readLedger(client, team));
  return ledgers;
}

/**
 * A leader of the team confirms its reconciliation, in their own context: a first confirmation, or again
 * after it was sent back (`expected` is then the version read). Refused: `not_leader`, `pending`, `state`,
 * `stale`, `archived`, `closed`, `not_found`.
 */
export async function confirmReconciliation(
  client: Queryable,
  change: { team: string; expected: number | null },
): Promise<void> {
  if (!isId(change.team)) throw new FinanceError('not_found');
  if (change.expected === null) {
    await refusing(() =>
      client.query(`insert into team_reconciliation (team_id) values ($1)`, [change.team]),
    );
  } else {
    await move(client, change.team, change.expected, 'confirmed', null);
  }
  await recordChange(client, {
    action: 'team_reconciliation.confirm',
    entity: 'team_reconciliation',
    entityId: change.team,
    fields: ['state', 'figures'],
  });
}

/** Who received the cash a team gave back, and on which day (`YYYY-MM-DD`). */
export interface CashReceived {
  by: string;
  on: string;
}

/** Writes a move of a reconciliation read at version `expected`; `stale` when it has changed since. */
async function move(
  client: Queryable,
  team: string,
  expected: number,
  state: ReconciliationState,
  note: string | null,
  cash: CashReceived | null = null,
): Promise<void> {
  const result = (await refusing(() =>
    client.query(
      `update team_reconciliation
          set state = $2, note = $3, cash_received_by = $5, cash_received_on = $6, version = version + 1
        where team_id = $1 and version = $4`,
      [team, state, note, expected, cash?.by ?? null, cash?.on ?? null],
    ),
  )) as { rowCount?: number | null };
  if ((result.rowCount ?? 0) === 0) {
    const [row] = rowsOf<{ version: number }>(
      await client.query(`select version from team_reconciliation where team_id = $1`, [team]),
    );
    throw new FinanceError(row === undefined ? 'not_found' : 'stale');
  }
}

/**
 * A reviewer reviews a confirmed reconciliation, with an optional remark. Refused: `self`, `state`, `stale`,
 * `not_found`, `invalid` on `note`.
 */
export async function reviewReconciliation(
  client: Queryable,
  change: { team: string; expected: number; note: unknown },
): Promise<void> {
  if (!isId(change.team)) throw new FinanceError('not_found');
  const note = readText(change.note, 'note', RECONCILIATION_NOTE_MOST, { lines: true });
  await move(client, change.team, change.expected, 'reviewed', note);
  await recordChange(client, {
    action: 'team_reconciliation.review',
    entity: 'team_reconciliation',
    entityId: change.team,
    fields: note === null ? ['state'] : ['state', 'note'],
  });
}

/**
 * A reviewer or a closer sends a confirmed or reviewed reconciliation back to the leader, saying why: the
 * team's money opens again. Refused as `reviewReconciliation`, and `invalid` on `note` without one.
 */
export async function returnReconciliation(
  client: Queryable,
  change: { team: string; expected: number; note: unknown },
): Promise<void> {
  if (!isId(change.team)) throw new FinanceError('not_found');
  const note = readText(change.note, 'note', RECONCILIATION_NOTE_MOST, { lines: true });
  if (note === null) throw new FinanceError('invalid', ['note']);
  await move(client, change.team, change.expected, 'returned', note);
  await recordChange(client, {
    action: 'team_reconciliation.return',
    entity: 'team_reconciliation',
    entityId: change.team,
    fields: ['state', 'note'],
  });
}

/** Whether a team gives cash back, in any currency, by figures its leader confirmed. */
export function givesCashBack(figures: readonly Pick<LedgerLine, 'balance'>[]): boolean {
  return figures.some((line) => line.balance > 0);
}

/** A person who may receive the cash a team gives back. */
export interface CashReceiver {
  id: string;
  givenName: string;
  familyName: string;
}

/**
 * Who may receive cash that comes back in `season`: whoever hands it out there (`money_receivers` of 0097), in a context
 * made for `reconciliation.close`. A leader of the team is refused by the database, and left out by the page.
 */
export async function listCashReceivers(
  client: Queryable,
  season: string,
): Promise<CashReceiver[]> {
  if (!isId(season)) throw new FinanceError('not_found');
  return rowsOf<{ person: string; given_name: string; family_name: string }>(
    await client.query(
      `select person::text as person, given_name, family_name from money_receivers($1)`,
      [season],
    ),
  ).map((row) => ({ id: row.person, givenName: row.given_name, familyName: row.family_name }));
}

/**
 * A closer closes a reviewed reconciliation: the team's ledger stays as it is. A team that gives cash back is closed with
 * who received it and on which day, and both are kept as they were written; any other team, with neither. Refused as above,
 * and `invalid` on `receivedBy` or `receivedOn`.
 */
export async function closeReconciliation(
  client: Queryable,
  change: { team: string; expected: number; cash: CashReceived | null },
): Promise<void> {
  if (!isId(change.team)) throw new FinanceError('not_found');
  if (change.cash !== null && !isId(change.cash.by)) {
    throw new FinanceError('invalid', ['receivedBy']);
  }
  const [row] = rowsOf<{ note: string | null }>(
    await client.query(`select note from team_reconciliation where team_id = $1`, [change.team]),
  );
  if (row === undefined) throw new FinanceError('not_found');
  await move(client, change.team, change.expected, 'closed', row.note, change.cash);
  await recordChange(client, {
    action: 'team_reconciliation.close',
    entity: 'team_reconciliation',
    entityId: change.team,
    fields: change.cash === null ? ['state'] : ['state', 'cash_received_by', 'cash_received_on'],
  });
}

/** Where the close of a season's money stands. */
export interface SeasonClosing {
  closedBy: string | null;
  closedAt: Date | null;
  note: string | null;
  /** Teams with money not closed, and expenses of the pot not decided. */
  pending: number;
}

/** The close of `season`'s money as the context reads it. */
export async function readSeasonClosing(client: Queryable, season: string): Promise<SeasonClosing> {
  if (!isId(season)) throw new FinanceError('not_found');
  const [row] = rowsOf<{ closed_by: string; closed_at: Date; note: string | null }>(
    await client.query(
      `select closed_by::text as closed_by, closed_at, note from season_money_close where season_id = $1`,
      [season],
    ),
  );
  const [counted] = rowsOf<{ pending: number }>(
    await client.query(`select season_money_pending($1) as pending`, [season]),
  );
  return {
    closedBy: row?.closed_by ?? null,
    closedAt: row?.closed_at ?? null,
    note: row?.note ?? null,
    pending: counted?.pending ?? 0,
  };
}

/**
 * A closer closes the money of `season`, with an optional note: nothing of it changes after (the slice's
 * choice 6). Refused: `pending`, `archived`, `closed`, `taken` (closed already), `not_found`, `invalid` on
 * `note`.
 */
export async function closeSeasonMoney(
  client: Queryable,
  change: { season: string; note: unknown },
): Promise<void> {
  if (!isId(change.season)) throw new FinanceError('not_found');
  const note = readText(change.note, 'note', RECONCILIATION_NOTE_MOST, { lines: true });
  await refusing(() =>
    client.query(`insert into season_money_close (season_id, note) values ($1, $2)`, [
      change.season,
      note,
    ]),
  );
  await recordChange(client, {
    action: 'season_money.close',
    entity: 'season',
    entityId: change.season,
    fields: note === null ? ['closed'] : ['closed', 'note'],
  });
}

/** One part of a season's income from contributions (FIN-15). */
export interface IncomePart {
  state: 'pending' | 'paid' | 'scholarship' | 'waived';
  /** Null for contributions with no amount and no cost of their region. */
  currency: string | null;
  amountMinor: number | null;
  count: number;
}

/**
 * The contributions of `season`'s accepted applications summed by state and currency (`money_income` of
 * 0053), for a context that reaches the season's money; no person crosses.
 */
export async function readIncome(client: Queryable, season: string): Promise<IncomePart[]> {
  if (!isId(season)) throw new FinanceError('not_found');
  return rowsOf<{
    state: IncomePart['state'];
    currency: string | null;
    amount_minor: string | null;
    count: number;
  }>(
    await client.query(
      `select state, currency, amount_minor::text as amount_minor, count from money_income($1)`,
      [season],
    ),
  ).map((row) => ({
    state: row.state,
    currency: row.currency,
    amountMinor: row.amount_minor === null ? null : Number(row.amount_minor),
    count: row.count,
  }));
}

/** What the paid contributions bring, by currency: the season's income. */
export function incomeOf(
  parts: readonly IncomePart[],
): { currency: string; amountMinor: number }[] {
  const sums = new Map<string, number>();
  for (const part of parts) {
    if (part.state !== 'paid' || part.currency === null || part.amountMinor === null) continue;
    sums.set(part.currency, (sums.get(part.currency) ?? 0) + part.amountMinor);
  }
  return [...sums.entries()]
    .sort(([one], [other]) => one.localeCompare(other))
    .map(([currency, amountMinor]) => ({ currency, amountMinor }));
}
