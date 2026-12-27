/**
 * A season's budget, its lines per category and its allocations to teams and to the season's pot
 * (docs/slices/P3-01.md, FIN-01, FIN-02). Read in a context made for `money.view` or `budgets.set`; set in one
 * made for `budgets.set` that reaches the season. Who set what and when are the database's; every change is
 * recorded in the audit trail. Every function runs in its caller's transaction and sends raw SQL with bound
 * values only.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';

import { FinanceError, refusing } from './errors.ts';
import { type Currency, rowsOf } from './money.ts';

/** The longest note or reason of a budget or an allocation, in characters. */
export const BUDGET_TEXT_MOST = 500;

export interface Budget {
  season: string;
  currency: Currency;
  totalMinor: number;
  note: string | null;
  /** Why the total is below the allocations, when the write that left it so said why. */
  reason: string | null;
  setBy: string;
  setAt: Date;
  version: number;
}

export interface BudgetLine {
  category: string;
  amountMinor: number;
  version: number;
}

export interface Allocation {
  id: string;
  /** The team; null for the season's pot. */
  team: string | null;
  amountMinor: number;
  /** The budget's currency, which a leader reads here and not in the budget. */
  currency: Currency;
  note: string | null;
  /** Why this write left the allocations above the budget, when it did. */
  reason: string | null;
  setBy: string;
  setAt: Date;
  version: number;
}

/** A season's budget as the pages read it: nothing set yet is `budget: null` and no rows. */
export interface BudgetView {
  budget: Budget | null;
  lines: BudgetLine[];
  /** What the reader reaches of the allocations: every one, or a leader's own team's. */
  allocations: Allocation[];
  /** The sum of the allocations read, in the budget's currency. */
  allocatedMinor: number;
  /** The sum of the lines, in the budget's currency. */
  linedMinor: number;
}

/**
 * The budget, the lines and the allocations of `season` the context reaches. The reading is recorded, as
 * `listAdvances` and `listExpenses` record theirs: each row names who set it (C2; 03 §5, note 6).
 */
export async function readBudget(client: Queryable, season: string): Promise<BudgetView> {
  if (!isId(season)) throw new FinanceError('not_found');
  const [head] = rowsOf<{
    season: string;
    currency: Currency;
    total_minor: string;
    note: string | null;
    reason: string | null;
    set_by: string;
    set_at: Date;
    version: number;
  }>(
    await client.query(
      `select season_id::text as season, currency, total_minor::text as total_minor, note, reason,
              set_by::text as set_by, set_at, version
         from budget where season_id = $1`,
      [season],
    ),
  );
  const lines = rowsOf<{ category: string; amount_minor: string; version: number }>(
    await client.query(
      `select category_id::text as category, amount_minor::text as amount_minor, version
         from budget_line where season_id = $1`,
      [season],
    ),
  ).map((row) => ({
    category: row.category,
    amountMinor: Number(row.amount_minor),
    version: row.version,
  }));
  const allocations = rowsOf<{
    id: string;
    team: string | null;
    amount_minor: string;
    currency: Currency;
    note: string | null;
    reason: string | null;
    set_by: string;
    set_at: Date;
    version: number;
  }>(
    await client.query(
      `select id::text as id, team_id::text as team, amount_minor::text as amount_minor, currency, note, reason,
              set_by::text as set_by, set_at, version
         from allocation where season_id = $1
        order by team_id nulls first, id`,
      [season],
    ),
  ).map((row) => ({
    id: row.id,
    team: row.team,
    amountMinor: Number(row.amount_minor),
    currency: row.currency,
    note: row.note,
    reason: row.reason,
    setBy: row.set_by,
    setAt: row.set_at,
    version: row.version,
  }));
  await recordAccess(client, {
    kind: 'read',
    subject: 'budget',
    filter: { season_id: season },
    rowCount: (head === undefined ? 0 : 1) + lines.length + allocations.length,
  });
  return {
    budget:
      head === undefined
        ? null
        : {
            season: head.season,
            currency: head.currency,
            totalMinor: Number(head.total_minor),
            note: head.note,
            reason: head.reason,
            setBy: head.set_by,
            setAt: head.set_at,
            version: head.version,
          },
    lines,
    allocations,
    allocatedMinor: allocations.reduce((sum, each) => sum + each.amountMinor, 0),
    linedMinor: lines.reduce((sum, each) => sum + each.amountMinor, 0),
  };
}

/** Throws `stale` for a row the context reaches, else `not_found`. */
async function staleOrMissing(client: Queryable, sql: string, values: unknown[]): Promise<never> {
  const found = rowsOf(await client.query(sql, values));
  throw new FinanceError(found.length > 0 ? 'stale' : 'not_found');
}

/** What a setting of the budget says. */
export interface BudgetChange {
  season: string;
  currency: Currency;
  totalMinor: number;
  note: string | null;
  /** Why the total falls below the allocations, when it does. */
  reason: string | null;
  /** The version read, or null when the season had no budget yet. */
  expected: number | null;
}

/**
 * Sets a season's budget. Refused: `under_budget` (a total below the allocations without a reason),
 * `currency_fixed`, `archived`, `stale`, `not_found` for a season the context does not reach.
 */
export async function setBudget(client: Queryable, change: BudgetChange): Promise<void> {
  if (!isId(change.season)) throw new FinanceError('not_found');
  const values = [change.season, change.currency, change.totalMinor, change.note, change.reason];
  let written: unknown[];
  if (change.expected === null) {
    written = rowsOf(
      await refusing(() =>
        client.query(
          `insert into budget (season_id, currency, total_minor, note, reason)
           values ($1, $2, $3, $4, $5)
           on conflict (season_id) do nothing
           returning season_id`,
          values,
        ),
      ),
    );
    if (written.length === 0) throw new FinanceError('stale');
  } else {
    written = rowsOf(
      await refusing(() =>
        client.query(
          `update budget
              set currency = $2, total_minor = $3, note = $4, reason = $5, version = version + 1
            where season_id = $1 and version = $6
           returning season_id`,
          [...values, change.expected],
        ),
      ),
    );
    if (written.length === 0) {
      await staleOrMissing(client, `select 1 from budget where season_id = $1`, [change.season]);
    }
  }
  await recordChange(client, {
    action: 'budget.set',
    entity: 'budget',
    entityId: change.season,
    fields: ['currency', 'total_minor', 'note', 'reason'],
  });
}

/** What a setting of a budget's line says: an amount, or null to remove the line. */
export interface LineChange {
  season: string;
  category: string;
  amountMinor: number | null;
  /** The version read, or null when the line did not exist. */
  expected: number | null;
}

/** Sets, changes or removes a line of a season's budget. Refused as `setBudget`. */
export async function setBudgetLine(client: Queryable, change: LineChange): Promise<void> {
  if (!isId(change.season) || !isId(change.category)) throw new FinanceError('not_found');
  if (change.amountMinor === null) {
    if (change.expected === null) return;
    const removed = rowsOf(
      await refusing(() =>
        client.query(
          `delete from budget_line where season_id = $1 and category_id = $2 and version = $3
           returning category_id`,
          [change.season, change.category, change.expected],
        ),
      ),
    );
    if (removed.length === 0) {
      await staleOrMissing(
        client,
        `select 1 from budget_line where season_id = $1 and category_id = $2`,
        [change.season, change.category],
      );
    }
  } else if (change.expected === null) {
    const written = rowsOf(
      await refusing(() =>
        client.query(
          `insert into budget_line (season_id, category_id, amount_minor) values ($1, $2, $3)
           on conflict (season_id, category_id) do nothing
           returning category_id`,
          [change.season, change.category, change.amountMinor],
        ),
      ),
    );
    if (written.length === 0) throw new FinanceError('stale');
  } else {
    const written = rowsOf(
      await refusing(() =>
        client.query(
          `update budget_line set amount_minor = $3, version = version + 1
            where season_id = $1 and category_id = $2 and version = $4
           returning category_id`,
          [change.season, change.category, change.amountMinor, change.expected],
        ),
      ),
    );
    if (written.length === 0) {
      await staleOrMissing(
        client,
        `select 1 from budget_line where season_id = $1 and category_id = $2`,
        [change.season, change.category],
      );
    }
  }
  await recordChange(client, {
    action: 'budget_line.set',
    entity: 'budget_line',
    entityId: change.category,
    fields: ['amount_minor'],
  });
}

/** What a setting of an allocation says. */
export interface AllocationChange {
  season: string;
  /** The team, or null for the season's pot. */
  team: string | null;
  amountMinor: number;
  note: string | null;
  /** Why the allocations pass the budget, when they will. */
  reason: string | null;
  /** The version read, or null when the team had no allocation yet. */
  expected: number | null;
}

/**
 * Sets the allocation of a team or of the season's pot. Refused: `over_budget` (the sum above the budget
 * without a reason), `not_found` (no budget, or a team of another season or out of reach), `taken` (an
 * allocation made meanwhile), `stale`, `archived`.
 */
export async function setAllocation(client: Queryable, change: AllocationChange): Promise<string> {
  if (!isId(change.season) || (change.team !== null && !isId(change.team))) {
    throw new FinanceError('not_found');
  }
  let id: string | undefined;
  if (change.expected === null) {
    [id] = rowsOf<{ id: string }>(
      await refusing(() =>
        client.query(
          `insert into allocation (season_id, team_id, amount_minor, note, reason)
           values ($1, $2, $3, $4, $5)
           returning id::text as id`,
          [change.season, change.team, change.amountMinor, change.note, change.reason],
        ),
      ),
    ).map((row) => row.id);
    if (id === undefined) throw new FinanceError('not_found');
  } else {
    [id] = rowsOf<{ id: string }>(
      await refusing(() =>
        client.query(
          `update allocation
              set amount_minor = $3, note = $4, reason = $5, version = version + 1
            where season_id = $1 and team_id is not distinct from $2 and version = $6
           returning id::text as id`,
          [
            change.season,
            change.team,
            change.amountMinor,
            change.note,
            change.reason,
            change.expected,
          ],
        ),
      ),
    ).map((row) => row.id);
    if (id === undefined) {
      return staleOrMissing(
        client,
        `select 1 from allocation where season_id = $1 and team_id is not distinct from $2`,
        [change.season, change.team],
      );
    }
  }
  await recordChange(client, {
    action: 'allocation.set',
    entity: 'allocation',
    entityId: id,
    fields: ['amount_minor', 'note', 'reason'],
  });
  return id;
}

/** The name of a field of the plan's form that `FinanceError.fields` gives: of a team's sum, or of a kind's. */
export const allocationField = (team: string | null): string => `team-${team ?? 'pot'}`;
export const lineField = (category: string): string => `kind-${category}`;

/** One sum of a plan as its form gives it: empty is `null`. `expected` is the version read, null for one not set yet. */
export interface PlanSum {
  amountMinor: number | null;
  expected: number | null;
}

/** A season's whole plan, saved at once (docs/slices/P1-22.md, 3.6). */
export interface PlanChange {
  season: string;
  currency: Currency;
  totalMinor: number;
  note: string | null;
  /** Why the sums of the teams pass the season's, when they do. */
  reason: string | null;
  expected: number | null;
  allocations: (PlanSum & { team: string | null })[];
  lines: (PlanSum & { category: string })[];
}

/**
 * Saves the season's budget, the sum of every team and of the pot, and the line of every kind of expense, in the caller's
 * one transaction: all of it or nothing. A sum that says what is set already is not written, and keeps who set it and
 * when; one that changed since it was read is `stale`. The order of the writes is such that no write in between passes
 * the budget when the plan as a whole does not: what falls goes first, the season's sum before what rises.
 *
 * Refused: `over_budget` on `reason` for a plan whose teams pass the season's sum without a reason; `invalid` on the
 * field of a sum that was read as set and is empty now; and as `setBudget`, `setAllocation` and `setBudgetLine`.
 */
export async function savePlan(client: Queryable, plan: PlanChange): Promise<void> {
  const now = await readBudget(client, plan.season);
  const budget = now.budget;
  const changed = plan.allocations.flatMap((sum) => {
    const set = now.allocations.find((each) => each.team === sum.team);
    if (sum.amountMinor === null) {
      if (set === undefined) return [];
      if (set.version !== sum.expected) throw new FinanceError('stale');
      throw new FinanceError('invalid', [allocationField(sum.team)]);
    }
    if (set?.amountMinor === sum.amountMinor) return [];
    if ((set?.version ?? null) !== sum.expected) throw new FinanceError('stale');
    return [
      { ...sum, amountMinor: sum.amountMinor, was: set?.amountMinor ?? 0, note: set?.note ?? null },
    ];
  });
  const allocated =
    now.allocatedMinor + changed.reduce((sum, each) => sum + each.amountMinor - each.was, 0);
  const over = allocated > plan.totalMinor;
  const total =
    budget?.totalMinor !== plan.totalMinor ||
    budget.currency !== plan.currency ||
    budget.note !== plan.note ||
    (over && plan.reason !== null && budget.reason !== plan.reason);
  if (over && plan.reason === null && (total || changed.length > 0)) {
    throw new FinanceError('over_budget', ['reason']);
  }
  const { season, reason } = plan;
  const allocate = async (rises: boolean): Promise<void> => {
    for (const { team, amountMinor, was, note, expected } of changed) {
      if (amountMinor > was !== rises) continue;
      await setAllocation(client, { season, team, amountMinor, note, reason, expected });
    }
  };
  // Before the first budget there is nothing that falls, and an allocation needs one.
  if (budget !== null) await allocate(false);
  if (total) {
    if (budget !== null && budget.version !== plan.expected) throw new FinanceError('stale');
    await setBudget(client, {
      season,
      currency: plan.currency,
      totalMinor: plan.totalMinor,
      note: plan.note,
      reason,
      expected: plan.expected,
    });
  }
  if (budget === null) await allocate(false);
  await allocate(true);
  for (const { category, amountMinor, expected } of plan.lines) {
    const set = now.lines.find((each) => each.category === category);
    if ((set?.amountMinor ?? null) === amountMinor) continue;
    if ((set?.version ?? null) !== expected) throw new FinanceError('stale');
    await setBudgetLine(client, { season, category, amountMinor, expected });
  }
}
