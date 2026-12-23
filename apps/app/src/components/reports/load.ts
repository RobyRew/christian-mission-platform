/**
 * What the pages of statistics, the audit explorer and the system panels read (docs/slices/P2-13.md), each in
 * one transaction under the context of the permission its route was guarded by: `statistics.people`,
 * `statistics.visits`, `audit.read` or `system.manage`. The rules are `@platform/db/reports/*`; the address
 * gives every filter (ADM-07), read by those rules, so that a link reproduces a view.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { Queryable } from '@platform/db/context';
import {
  type AccessRow,
  type AccessTrailFilter,
  accessFilterOf,
  type AuditActor,
  type AuditFilter,
  auditFilterOf,
  type AuditRow,
  readAccessTrail,
  readAuditActors,
  readAuditTrail,
  type TrailPage,
} from '@platform/db/reports/audit';
import {
  type Cadence,
  readReportPrefs,
  statisticsReach,
  takesHealthReport,
} from '@platform/db/reports/prefs';
import {
  type ApplicationFigures,
  periodParameter,
  readApplicationFigures,
  readSeasonComparison,
  readSiteFigures,
  type SeasonFigures,
  seasonParameter,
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
async function regionNames(client: Queryable): Promise<RegionNames> {
  const rows = rowsOf<{ key: string; name: Record<string, string> }>(
    await client.query(`select key, name from region order by position, key`),
  );
  return new Map(rows.map((row) => [row.key, row.name]));
}

export interface StatisticsPage {
  /** The seasons with a sent application the reader reaches, the latest first. */
  seasons: SeasonFigures[];
  /** The season the address names; none for every season. */
  season: SeasonFigures | undefined;
  figures: ApplicationFigures;
  regions: RegionNames;
  /** The reader's cadence of the weekly email, when it is one they may take. */
  weekly: Cadence | undefined;
}

/** The statistics of applications of the season `?season=` names, else of every season reached. */
export async function loadStatistics(
  pool: pg.Pool,
  actor: Actor,
  url: URL,
): Promise<StatisticsPage> {
  const asked = seasonParameter(url.searchParams.get('season'));
  return asStaff(pool, actor, 'statistics.people', async (client) => {
    const seasons = await readSeasonComparison(client);
    const season = seasons.find((each) => each.id === asked);
    const figures = await readApplicationFigures(client, season?.id ?? asked);
    const prefs = await readReportPrefs(client, actor.person);
    return {
      seasons,
      season,
      figures,
      regions: await regionNames(client),
      weekly: statisticsReach(actor) === undefined ? undefined : prefs.statistics,
    };
  });
}

/** Every season the reader reaches, with its figures and its line. */
export async function loadComparison(pool: pg.Pool, actor: Actor): Promise<SeasonFigures[]> {
  return asStaff(pool, actor, 'statistics.people', readSeasonComparison);
}

export interface VisitsPage {
  period: SitePeriod;
  figures: SiteFigures;
}

/** The visits and donate presses of the `?days=` period, up to today in UTC. */
export async function loadVisits(
  pool: pg.Pool,
  actor: Actor,
  url: URL,
  now: Date,
): Promise<VisitsPage> {
  const period = periodParameter(url.searchParams.get('days'));
  const figures = await asStaff(pool, actor, 'statistics.visits', (client) =>
    readSiteFigures(client, period, now),
  );
  return { period, figures };
}

export interface TrailView<F, R> {
  filter: F;
  page: TrailPage<R>;
  actors: AuditActor[];
}

/** One page of the changes the address's filter names; the read is recorded. */
export async function loadAuditTrail(
  pool: pg.Pool,
  actor: Actor,
  url: URL,
  now: Date,
): Promise<TrailView<AuditFilter, AuditRow>> {
  const filter = auditFilterOf(url.searchParams);
  return asStaff(pool, actor, 'audit.read', async (client) => ({
    filter,
    page: await readAuditTrail(client, filter, now),
    actors: await readAuditActors(client),
  }));
}

/** One page of the reads and exports the address's filter names; the read is recorded. */
export async function loadAccessTrail(
  pool: pg.Pool,
  actor: Actor,
  url: URL,
  now: Date,
): Promise<TrailView<AccessTrailFilter, AccessRow>> {
  const filter = accessFilterOf(url.searchParams);
  return asStaff(pool, actor, 'audit.read', async (client) => ({
    filter,
    page: await readAccessTrail(client, filter, now),
    actors: await readAuditActors(client),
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
