/**
 * The periods of the retention job and what its runs removed (docs/slices/P4-02.md, choice 7; 04 §4.7;
 * A-25). A period is read by anyone the page lets in and changed through `retention_period_set` of
 * 0055_data_lifecycle.sql, which changes nothing outside a context made for `seasons.delete_data` held for
 * the organisation. Each change is audited with the name of its field.
 */
import { recordChange } from '../records.ts';
import type { Queryable } from '../context.ts';
import { LifecycleError } from './errors.ts';
import { iso, rowsOf } from './shared.ts';

/** The rules whose period is a setting, in the order the page draws them. */
export const RETENTION_RULES = ['unsent_draft', 'sensitive_not_taken', 'export_file'] as const;
export type RetentionRule = (typeof RETENTION_RULES)[number];

/**
 * Every rule a run records: the settings, the participants' sensitive parts at archiving, the erasures; and
 * (docs/slices/P4-06.md, choice 6) the keys of offline writes, the captures never joined, and the deletions
 * of a season's personal data; and (0065_h1_second_round.sql) the invitations to a role that expired or were
 * revoked more than 30 days before; and (0081_one_page_application.sql) the applicants' codes of a day ago
 * and the passes that ended.
 */
export const RUN_RULES = [
  'unsent_draft',
  'sensitive_not_taken',
  'sensitive_participant',
  'export_file',
  'erasure',
  'sync_write',
  'unjoined_capture',
  'season_erasure',
  'role_invitation',
  'applicant_code',
] as const;
export type RunRule = (typeof RUN_RULES)[number];

/** The bounds of each period in days: the plan's value above, one day below (the table's check). */
export const PERIOD_BOUNDS: Readonly<Record<RetentionRule, { least: number; most: number }>> = {
  unsent_draft: { least: 1, most: 90 },
  sensitive_not_taken: { least: 1, most: 90 },
  export_file: { least: 1, most: 7 },
};

export function isRetentionRule(value: unknown): value is RetentionRule {
  return typeof value === 'string' && (RETENTION_RULES as readonly string[]).includes(value);
}

export interface Period {
  rule: RetentionRule;
  days: number;
  least: number;
  most: number;
  /** ISO 8601. */
  updatedAt: string;
}

interface PeriodRow {
  rule: RetentionRule;
  days: number;
  updated_at: Date | string;
}

function periodOf(row: PeriodRow): Period {
  return {
    rule: row.rule,
    days: row.days,
    ...PERIOD_BOUNDS[row.rule],
    updatedAt: iso(row.updated_at),
  };
}

/** Every period, in the order of `RETENTION_RULES`. */
export async function listPeriods(client: Queryable): Promise<Period[]> {
  const rows = rowsOf<PeriodRow>(
    await client.query(`select rule, days, updated_at from retention_period`),
  );
  return RETENTION_RULES.flatMap((rule) => {
    const row = rows.find((each) => each.rule === rule);
    return row === undefined ? [] : [periodOf(row)];
  });
}

const WHOLE = /^[0-9]{1,4}$/;

/**
 * Sets the period of `input.rule` to `input.days`. Refused: `invalid` for a rule that is none or a number
 * that is not whole, `bounds` for one out of the rule's bounds, `not_found` when the context does not hold
 * `seasons.delete_data` for the organisation (the function then changes nothing).
 */
export async function setPeriod(
  client: Queryable,
  input: { rule: unknown; days: unknown },
): Promise<Period> {
  const { rule } = input;
  const text = typeof input.days === 'string' ? input.days.trim() : '';
  if (!isRetentionRule(rule) || !WHOLE.test(text)) throw new LifecycleError('invalid');
  const days = Number(text);
  const bounds = PERIOD_BOUNDS[rule];
  if (days < bounds.least || days > bounds.most) throw new LifecycleError('bounds');
  const [row] = rowsOf<PeriodRow>(
    await client.query(`select rule, days, updated_at from retention_period_set($1, $2)`, [
      rule,
      days,
    ]),
  );
  if (row === undefined) throw new LifecycleError('not_found');
  await recordChange(client, {
    action: 'retention_period.set',
    entity: 'retention_period',
    entityId: rule,
    fields: ['days'],
  });
  return periodOf(row);
}

export interface RetentionRun {
  rule: RunRule;
  removed: number;
  /** ISO 8601. */
  ranAt: string;
}

/** The most runs the page lists. */
export const RUNS_LISTED = 25;

/** The latest runs, newest first. Counts only: no person is in them. */
export async function recentRuns(client: Queryable): Promise<RetentionRun[]> {
  const rows = rowsOf<{ rule: RunRule; removed: number; ran_at: Date | string }>(
    await client.query(
      `select rule, removed, ran_at from retention_run order by ran_at desc, id desc limit $1`,
      [RUNS_LISTED],
    ),
  );
  return rows.map((row) => ({ rule: row.rule, removed: row.removed, ranAt: iso(row.ran_at) }));
}
