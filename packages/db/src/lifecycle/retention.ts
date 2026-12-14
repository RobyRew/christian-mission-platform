/**
 * The daily run of the retention periods (docs/slices/P4-02.md, part 3; 04 §4.7; A-25), in a transaction of
 * the system context `retention`: `retention_apply` of 0055_data_lifecycle.sql removes what is past its
 * period, audits each application it touched, writes its counts to `retention_run`, and does nothing in any
 * other context. Since 0057_season_erasure.sql (docs/slices/P4-06.md, choice 6) it also removes the keys of
 * offline writes (`sync_write`) and the receipt captures never joined (`unjoined_capture`) after 30 days, and
 * the season exports past their day with the person exports (`export_file`).
 */
import type { Queryable } from '../context.ts';
import type { RunRule } from './periods.ts';
import { rowsOf } from './shared.ts';

export interface RuleRun {
  rule: RunRule;
  removed: number;
  /** The keys of the files the run freed in the private store. */
  files: string[];
}

export async function applyRetention(client: Queryable): Promise<RuleRun[]> {
  const rows = rowsOf<{ rule: RunRule; removed: number; files: string[] | null }>(
    await client.query(`select rule, removed, files from retention_apply()`),
  );
  return rows.map((row) => ({ rule: row.rule, removed: row.removed, files: row.files ?? [] }));
}
