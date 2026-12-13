/**
 * The person an export or an erasure is about, and what the platform holds of them (docs/slices/P4-02.md),
 * read in a context made for `exports.people` or `seasons.delete_data` held for the organisation. The
 * counts come from `lifecycle_holdings` of 0055_data_lifecycle.sql, the one list of what holds a person;
 * reading them is recorded as a read.
 */
import type { Queryable } from '../context.ts';
import { recordAccess } from '../records.ts';
import { LifecycleError } from './errors.ts';
import { idOf, iso, rowsOf } from './shared.ts';

export type ErasureState = 'scheduled' | 'done';

export interface Subject {
  id: string;
  name: string;
  /** Whether an account signs in as the person. */
  account: boolean;
  /** The person's erasure, once decided. */
  erasure: { id: string; state: ErasureState; decidedAt: string; doneAt: string | null } | null;
}

/**
 * The person `input.person`. Refused: `invalid` for a text that is no id, `own` for the actor's own,
 * `not_found` for a person the context does not reach.
 */
export async function readSubject(
  client: Queryable,
  actor: string,
  input: { person: unknown },
): Promise<Subject> {
  const person = idOf(input.person);
  if (person === actor) throw new LifecycleError('own');
  const [row] = rowsOf<{
    id: string;
    name: string;
    account: boolean;
    erasure: string | null;
    state: ErasureState | null;
    decided_at: Date | string | null;
    done_at: Date | string | null;
  }>(
    await client.query(
      `select p.id::text as id, p.given_name || ' ' || p.family_name as name,
              p.account_sub is not null as account,
              e.id::text as erasure, e.state, e.decided_at, e.done_at
         from person p
         left join erasure e on e.person_id = p.id
        where p.id = $1`,
      [person],
    ),
  );
  if (row === undefined) throw new LifecycleError('not_found');
  return {
    id: row.id,
    name: row.name,
    account: row.account,
    erasure:
      row.erasure === null || row.state === null || row.decided_at === null
        ? null
        : {
            id: row.erasure,
            state: row.state,
            decidedAt: iso(row.decided_at),
            doneAt: row.done_at === null ? null : iso(row.done_at),
          },
  };
}

/**
 * One table that holds the person: its name, the group the database puts it in (`lifecycle_group`), its rows,
 * and whether an erasure keeps them.
 */
export interface Holding {
  entity: string;
  group: HoldingGroup;
  rows: number;
  kept: boolean;
}

/** What the platform holds of the person, by table. Recorded as a read with the number of rows. */
export async function readHoldings(client: Queryable, person: string): Promise<Holding[]> {
  const rows = rowsOf<{ entity: string; holding: string; rows: number; kept: boolean }>(
    await client.query(`select entity, holding, rows, kept from lifecycle_holdings($1)`, [person]),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'lifecycle_holdings',
    filter: { person_id: person },
    rowCount: rows.reduce((sum, row) => sum + row.rows, 0),
  });
  return rows.map((row) => ({
    entity: row.entity,
    group: isHoldingGroup(row.holding) ? row.holding : 'portal',
    rows: row.rows,
    kept: row.kept,
  }));
}

/** The groups a page names the tables by, in the order it lists them (docs/slices/P4-02.md, part 2). */
export const HOLDING_GROUPS = [
  'person',
  'contact',
  'applications',
  'sensitive',
  'teams',
  'portal',
  'surveys',
  'notices',
  'chat',
  'mail',
  'messages',
  'exports',
  'roles',
  'requests',
] as const;
export type HoldingGroup = (typeof HOLDING_GROUPS)[number];

export function isHoldingGroup(value: unknown): value is HoldingGroup {
  return typeof value === 'string' && (HOLDING_GROUPS as readonly string[]).includes(value);
}

/** One group of holdings: how many rows it holds, and whether an erasure keeps them. */
export interface HoldingSum {
  group: HoldingGroup;
  rows: number;
  kept: boolean;
}

/** The holdings by group, in the order of `HOLDING_GROUPS`; a group keeps its rows when each table does. */
export function groupHoldings(holdings: readonly Holding[]): HoldingSum[] {
  const sums = new Map<HoldingGroup, HoldingSum>();
  for (const holding of holdings) {
    const { group } = holding;
    const sum = sums.get(group) ?? { group, rows: 0, kept: true };
    sum.rows += holding.rows;
    sum.kept = sum.kept && holding.kept;
    sums.set(group, sum);
  }
  return HOLDING_GROUPS.flatMap((group) => {
    const sum = sums.get(group);
    return sum === undefined ? [] : [sum];
  });
}
