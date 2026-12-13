/**
 * Who takes the two reports and how often (docs/slices/P2-13.md, choice 8): the health email (SYS-02) goes to
 * whoever holds `system.manage` for the organisation plainly, daily unless they chose weekly or none; the
 * weekly statistics email (COM-10) to whoever turned it on and holds `statistics.people` plainly for the
 * organisation or for a season, with the visits only for a holder of `statistics.visits`. The page draws a
 * choice by these rules and the worker sends by them: one place for each.
 *
 * A person reads and writes their own row of `report_pref` under any context of theirs; each change is
 * recorded by the field's name.
 */
import { type Actor, authorize, isPlain, plainContext } from '@platform/core/access/authorize';
import { ORGANISATION } from '@platform/core/access/scopes';

import type { Queryable } from '../context.ts';
import { recordChange } from '../records.ts';
import { ReportError } from './errors.ts';

export const REPORTS = ['health', 'statistics'] as const;
export type Report = (typeof REPORTS)[number];

export const CADENCES = ['off', 'daily', 'weekly'] as const;
export type Cadence = (typeof CADENCES)[number];

/** The cadences each report may take. */
export const REPORT_CADENCES: Readonly<Record<Report, readonly Cadence[]>> = {
  health: ['daily', 'weekly', 'off'],
  statistics: ['weekly', 'off'],
};

/** What no row means. */
export const DEFAULT_CADENCE: Readonly<Record<Report, Cadence>> = {
  health: 'daily',
  statistics: 'off',
};

export type ReportPrefs = Record<Report, Cadence>;

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function isReport(value: string): value is Report {
  return (REPORTS as readonly string[]).includes(value);
}

function isCadence(value: string): value is Cadence {
  return (CADENCES as readonly string[]).includes(value);
}

/** Whether the actor is sent the health email at all: `system.manage` for the organisation, plainly. */
export function takesHealthReport(actor: Actor): boolean {
  return isPlain(authorize(actor, 'system.manage', ORGANISATION));
}

/**
 * The seasons the weekly statistics email counts for the actor: `all` for `statistics.people` held for the
 * organisation, the seasons where they hold it plainly, or nothing (a region alone, or no permission), in
 * which case the email is not theirs to take.
 */
export function statisticsReach(actor: Actor): 'all' | readonly string[] | undefined {
  const context = plainContext(actor, 'statistics.people');
  if (context.permissions.includes('statistics.people')) return 'all';
  return context.seasons.length > 0 ? context.seasons : undefined;
}

/** Whether the visits and the donate presses go into the actor's statistics: `statistics.visits`, plainly. */
export function seesVisits(actor: Actor): boolean {
  return isPlain(authorize(actor, 'statistics.visits', ORGANISATION));
}

/** Whether the actor takes `report` at all, whatever their cadence. */
export function takesReport(actor: Actor, report: Report): boolean {
  return report === 'health' ? takesHealthReport(actor) : statisticsReach(actor) !== undefined;
}

/** The person's own choices, each report's default where they have none. */
export async function readReportPrefs(client: Queryable, person: string): Promise<ReportPrefs> {
  const rows = rowsOf<{ report: string; cadence: string }>(
    await client.query(`select report, cadence from report_pref where person_id = $1::uuid`, [
      person,
    ]),
  );
  const prefs: ReportPrefs = { ...DEFAULT_CADENCE };
  for (const row of rows) {
    if (isReport(row.report) && isCadence(row.cadence)) prefs[row.report] = row.cadence;
  }
  return prefs;
}

/**
 * Sets the person's cadence of a report, as a form gives it. A report or a cadence the report does not take
 * is `ReportError('invalid', ['report'])` or `(['cadence'])`. The change is recorded as `report_pref.set`.
 */
export async function setReportPref(
  client: Queryable,
  person: string,
  input: { report: string; cadence: string },
): Promise<Report> {
  const { report, cadence } = input;
  if (!isReport(report)) throw new ReportError('invalid', ['report']);
  if (!isCadence(cadence) || !REPORT_CADENCES[report].includes(cadence)) {
    throw new ReportError('invalid', ['cadence']);
  }
  await client.query(
    `insert into report_pref (person_id, report, cadence) values ($1::uuid, $2, $3)
     on conflict (person_id, report) do update set cadence = excluded.cadence, updated_at = now()`,
    [person, report, cadence],
  );
  await recordChange(client, {
    action: 'report_pref.set',
    entity: 'report_pref',
    entityId: report,
    fields: ['cadence'],
  });
  return report;
}
