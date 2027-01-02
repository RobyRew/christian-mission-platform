/**
 * What the visits of the site and the system panels read (docs/slices/P2-13.md), each in one transaction under the
 * context of the permission its route was guarded by: `statistics.visits` or `system.manage`. What Figures reads is
 * in figures.ts, and what the audit reads in components/audit/load.ts. The rules are `@platform/db/reports/*`; the address
 * gives every filter (ADM-07), read by those rules, so that a link reproduces a view.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { Queryable } from '@platform/db/context';
import { type Cadence, readReportPrefs, takesHealthReport } from '@platform/db/reports/prefs';
import {
  periodParameter,
  readPageVisits,
  readSiteFigures,
  type SiteFigures,
  type SitePeriod,
} from '@platform/db/reports/statistics';
import {
  type BackupFigures,
  type JobFigures,
  type MailFigures,
  type ProbeRow,
  readAccounts,
  readBackup,
  readJobs,
  readMail,
  readProbes,
  readSignedIn,
  readStorage,
  readStoragePeople,
  readSuppressions,
  readVersions,
  type StoragePerson,
  type StorageRow,
  type SuppressionRow,
  type Versions,
} from '@platform/db/reports/system';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';

/** A region by key, with its name in each language. */
export type RegionNames = ReadonlyMap<string, Record<string, string>>;

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The organisation's regions: C1 facts, read by any context. */
export async function regionNames(client: Queryable): Promise<RegionNames> {
  const rows = rowsOf<{ key: string; name: Record<string, string> }>(
    await client.query(`select key, name from region order by position, key`),
  );
  return new Map(rows.map((row) => [row.key, row.name]));
}

export interface VisitsPage {
  period: SitePeriod;
  figures: SiteFigures;
  /** How often each page was opened in those days, by its key. */
  pages: ReadonlyMap<string, number>;
}

/** The visits and donate presses of the `?days=` period, up to today in UTC. */
export async function loadVisits(
  pool: pg.Pool,
  actor: Actor,
  url: URL,
  now: Date,
): Promise<VisitsPage> {
  const period = periodParameter(url.searchParams.get('days'));
  return asStaff(pool, actor, 'statistics.visits', async (client) => ({
    period,
    figures: await readSiteFigures(client, period, now),
    pages: await readPageVisits(client, period, now),
  }));
}

/** The window of the system panels: the last day for jobs and probes, 30 days for email. */
const DAY_MS = 86_400_000;
const MAIL_DAYS = 30;

export interface SystemPage {
  now: Date;
  probes: ProbeRow[];
  /** What `ops backup` recorded; none when it never recorded a copy. */
  backup: BackupFigures | undefined;
  jobs: JobFigures;
  mail: MailFigures;
  suppressions: SuppressionRow[];
  storage: StorageRow[];
  storagePeople: StoragePerson[];
  accounts: { country: string; accounts: number }[];
  signedIn: number;
  versions: Versions | undefined;
  /** The reader's cadence of the health email, when it is one they take. */
  health: Cadence | undefined;
}

/** Every panel of the system page; the list of storage by person is recorded as a read. */
export async function loadSystem(pool: pg.Pool, actor: Actor, now: Date): Promise<SystemPage> {
  const day = new Date(now.getTime() - DAY_MS);
  return asStaff(pool, actor, 'system.manage', async (client) => {
    const prefs = await readReportPrefs(client, actor.person);
    return {
      now,
      probes: await readProbes(client, day),
      backup: await readBackup(client),
      jobs: await readJobs(client, day),
      mail: await readMail(client, new Date(now.getTime() - MAIL_DAYS * DAY_MS)),
      suppressions: await readSuppressions(client, new Date(now.getTime() - MAIL_DAYS * DAY_MS)),
      storage: await readStorage(client),
      storagePeople: await readStoragePeople(client),
      accounts: await readAccounts(client),
      signedIn: await readSignedIn(client, now),
      versions: await readVersions(client),
      health: takesHealthReport(actor) ? prefs.health : undefined,
    };
  });
}
