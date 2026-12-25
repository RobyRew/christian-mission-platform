/**
 * The system panels (docs/slices/P2-13.md; SYS-01) and the figures of the health email (SYS-02): storage,
 * email volume and bounces, the suppression list, active accounts by country, the queue's jobs and their
 * errors, the probes of uptime, certificates and backups, and the versions. Aggregates only, never a
 * message, an address or a form's content.
 *
 * The functions of 0044_reports.sql ask the context for `system.manage` (or the reports' job, `digest`); the
 * queue's table is read directly, as both services may. The list of storage by person names people and is
 * recorded as a read (SYS-03).
 */
import type { Queryable } from '../context.ts';
import { recordAccess } from '../records.ts';

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The states of a message of the outbox. */
export const MAIL_STATES = [
  'queued',
  'sending',
  'sent',
  'failed',
  'suppressed',
  'limited',
  'bounced',
  'complained',
  'recalled',
] as const;
export type MailState = (typeof MAIL_STATES)[number];

/** The states a message that did not reach its reader ends in. */
export const UNDELIVERED: readonly MailState[] = ['failed', 'bounced', 'complained'];

/** The people the list of storage by person names. */
export const STORAGE_PEOPLE = 10;

export interface StorageRow {
  kind: string;
  visibility: string;
  files: number;
  bytes: number;
}

export interface StoragePerson {
  /** None for files whose uploader's record is gone. */
  person: string | null;
  givenName: string | null;
  familyName: string | null;
  files: number;
  bytes: number;
}

/** The files of the store by kind and visibility, the largest first. */
export async function readStorage(client: Queryable): Promise<StorageRow[]> {
  const rows = rowsOf<{ kind: string; visibility: string; files: number; bytes: string }>(
    await client.query(
      `select kind, visibility, files, bytes::text as bytes from storage_figures()
        order by bytes desc, kind, visibility`,
    ),
  );
  return rows.map((row) => ({ ...row, bytes: Number(row.bytes) }));
}

/**
 * The people who uploaded the most, by bytes, recorded as a read of `storage_by_person`. Called under the
 * context of `system.manage`.
 */
export async function readStoragePeople(client: Queryable): Promise<StoragePerson[]> {
  const rows = rowsOf<{
    person: string | null;
    given_name: string | null;
    family_name: string | null;
    files: number;
    bytes: string;
  }>(
    await client.query(
      `select person::text as person, given_name, family_name, files, bytes::text as bytes
         from storage_people($1::integer)`,
      [STORAGE_PEOPLE],
    ),
  );
  await recordAccess(client, { kind: 'read', subject: 'storage_by_person', rowCount: rows.length });
  return rows.map((row) => ({
    person: row.person,
    givenName: row.given_name,
    familyName: row.family_name,
    files: row.files,
    bytes: Number(row.bytes),
  }));
}

export interface MailFamily {
  /** The first word of the messages' kind: `application`, `campaign`, `notice`… */
  family: string;
  total: number;
  sent: number;
  undelivered: number;
}

export interface MailFigures {
  total: number;
  states: Record<MailState, number>;
  families: MailFamily[];
  /** Each day of the window that made a message, `YYYY-MM-DD` in UTC, oldest first. */
  days: { day: string; total: number; undelivered: number }[];
}

function isMailState(value: string): value is MailState {
  return (MAIL_STATES as readonly string[]).includes(value);
}

/** The messages made since `since`, by state, by family and by day. */
export async function readMail(client: Queryable, since: Date): Promise<MailFigures> {
  const rows = rowsOf<{ day: string; family: string; state: string; total: number }>(
    await client.query(
      `select day::text as day, family, state, total from mail_figures($1::timestamptz)`,
      [since.toISOString()],
    ),
  );
  const states = Object.fromEntries(MAIL_STATES.map((state) => [state, 0])) as Record<
    MailState,
    number
  >;
  const families = new Map<string, MailFamily>();
  const days = new Map<string, { day: string; total: number; undelivered: number }>();
  let total = 0;
  for (const row of rows) {
    const undelivered = isMailState(row.state) && UNDELIVERED.includes(row.state) ? row.total : 0;
    total += row.total;
    if (isMailState(row.state)) states[row.state] += row.total;
    const family = families.get(row.family) ?? {
      family: row.family,
      total: 0,
      sent: 0,
      undelivered: 0,
    };
    family.total += row.total;
    if (row.state === 'sent') family.sent += row.total;
    family.undelivered += undelivered;
    families.set(row.family, family);
    const day = days.get(row.day) ?? { day: row.day, total: 0, undelivered: 0 };
    day.total += row.total;
    day.undelivered += undelivered;
    days.set(row.day, day);
  }
  return {
    total,
    states,
    families: [...families.values()].sort(
      (one, other) => other.total - one.total || one.family.localeCompare(other.family),
    ),
    days: [...days.values()].sort((one, other) => one.day.localeCompare(other.day)),
  };
}

export interface SuppressionRow {
  reason: 'hard_bounce' | 'complaint';
  source: string;
  total: number;
  /** Added since the moment asked. */
  recent: number;
}

/** The suppression list by reason and source, with how many were added since `since`. */
export async function readSuppressions(client: Queryable, since: Date): Promise<SuppressionRow[]> {
  return rowsOf<SuppressionRow>(
    await client.query(
      `select reason, source, total, recent from suppression_figures($1::timestamptz)
        order by reason, source`,
      [since.toISOString()],
    ),
  );
}

/** The people with an account and a role that holds now, by country (`ZZ` unknown), the most first. */
export async function readAccounts(
  client: Queryable,
): Promise<{ country: string; accounts: number }[]> {
  return rowsOf(
    await client.query(
      `select country, accounts from account_figures() order by accounts desc, country`,
    ),
  );
}

/** The sessions of a signed-in account that have not expired at `now` (choice 6): `app` reads them alone. */
export async function readSignedIn(client: Queryable, now: Date): Promise<number> {
  const [row] = rowsOf<{ sessions: number }>(
    await client.query(
      `select count(*)::integer as sessions from app_session
        where user_key is not null and expires_at > $1::bigint`,
      [now.getTime()],
    ),
  );
  return row?.sessions ?? 0;
}

export interface JobKindFigures {
  kind: string;
  pending: number;
  running: number;
  /** Finished since the moment asked. */
  done: number;
  dead: number;
  /** How long the oldest job that is due has waited, in seconds; none when nothing waits. */
  lateSeconds: number | null;
}

export interface JobError {
  kind: string;
  /** The name and the code of the error, never its message. */
  code: string;
  count: number;
  latest: Date;
}

export interface JobFigures {
  kinds: JobKindFigures[];
  errors: JobError[];
  dead: number;
}

/** The queue by kind, with what died since `since` and the errors of those and of the jobs to retry. */
export async function readJobs(client: Queryable, since: Date): Promise<JobFigures> {
  const kinds = rowsOf<JobKindFigures>(
    await client.query(
      `select kind,
              (count(*) filter (where state = 'pending'))::integer as pending,
              (count(*) filter (where state = 'running'))::integer as running,
              (count(*) filter (where state = 'done' and finished_at >= $1::timestamptz))::integer as done,
              (count(*) filter (where state = 'dead' and finished_at >= $1::timestamptz))::integer as dead,
              extract(epoch from now() - min(run_at) filter (where state = 'pending' and run_at <= now()))
                ::integer as "lateSeconds"
         from job
        group by kind
        order by kind`,
      [since.toISOString()],
    ),
  );
  const errors = rowsOf<JobError>(
    await client.query(
      `select kind, last_error as code, count(*)::integer as count,
              max(coalesce(finished_at, run_at)) as latest
         from job
        where last_error is not null
          and ((state = 'dead' and finished_at >= $1::timestamptz) or state = 'pending')
        group by kind, last_error
        order by latest desc
        limit 20`,
      [since.toISOString()],
    ),
  );
  return { kinds, errors, dead: kinds.reduce((sum, kind) => sum + kind.dead, 0) };
}

export interface ProbeRow {
  kind: 'uptime' | 'certificate' | 'backup';
  target: string;
  probes: number;
  ok: number;
  latestOk: boolean;
  /** Milliseconds for uptime, whole days left for a certificate, bytes for a backup. */
  latestValue: number | null;
  latestAt: Date;
}

/** The probes since `since` by kind and target (a backup's latest whenever it was), with the latest. */
export async function readProbes(client: Queryable, since: Date): Promise<ProbeRow[]> {
  const rows = rowsOf<{
    kind: ProbeRow['kind'];
    target: string;
    probes: number;
    ok: number;
    latest_ok: boolean;
    latest_value: string | null;
    latest_at: Date;
  }>(
    await client.query(
      `select kind, target, probes, ok, latest_ok, latest_value::text as latest_value, latest_at
         from probe_figures($1::timestamptz)
        order by kind, target`,
      [since.toISOString()],
    ),
  );
  return rows.map((row) => ({
    kind: row.kind,
    target: row.target,
    probes: row.probes,
    ok: row.ok,
    latestOk: row.latest_ok,
    latestValue: row.latest_value === null ? null : Number(row.latest_value),
    latestAt: row.latest_at,
  }));
}

export interface Versions {
  database: string;
  migrations: number;
  latest: string | null;
  appliedAt: Date | null;
}

/** The database server's version and the migrations applied; nothing without the permission. */
export async function readVersions(client: Queryable): Promise<Versions | undefined> {
  const [row] = rowsOf<{
    server: string;
    migrations: number;
    latest: string | null;
    applied_at: Date | null;
  }>(await client.query(`select server, migrations, latest, applied_at from version_figures()`));
  if (row === undefined) return undefined;
  return {
    database: row.server,
    migrations: row.migrations,
    latest: row.latest,
    appliedAt: row.applied_at,
  };
}

/** The copies of the platform that ended (0080_loose_ends.sql): the latest, and the last that succeeded. */
export interface BackupFigures {
  latest: { at: Date; ok: boolean };
  /** None while no copy has succeeded. The name is missing from a row written without one. */
  good: { at: Date; bytes: number | null; copy: string | null } | undefined;
}

/** What `ops backup` recorded, whenever it was; nothing when it never recorded a copy. */
export async function readBackup(client: Queryable): Promise<BackupFigures | undefined> {
  const [row] = rowsOf<{
    latest_at: Date;
    latest_ok: boolean;
    good_at: Date | null;
    good_bytes: string | null;
    good_copy: string | null;
  }>(
    await client.query(
      `select latest_at, latest_ok, good_at, good_bytes::text as good_bytes, good_copy
         from backup_figures()`,
    ),
  );
  if (row === undefined) return undefined;
  return {
    latest: { at: row.latest_at, ok: row.latest_ok },
    good:
      row.good_at === null
        ? undefined
        : {
            at: row.good_at,
            bytes: row.good_bytes === null ? null : Number(row.good_bytes),
            copy: row.good_copy,
          },
  };
}

/** A copy is made each night: one older than this at a reading says that a night was missed. */
export const BACKUP_LATE_MS = 36 * 3_600_000;

/** What there is to warn of at `now`: the latest copy failed, the last good one is older than 36 hours. */
export function backupWarnings(
  backup: BackupFigures,
  now: Date,
): { failed: boolean; late: boolean } {
  return {
    failed: !backup.latest.ok,
    late: backup.good !== undefined && now.getTime() - backup.good.at.getTime() > BACKUP_LATE_MS,
  };
}

/** How many probes of a target answered, as a share of 1; none without a probe. */
export function uptimeOf(probe: Pick<ProbeRow, 'probes' | 'ok'>): number | undefined {
  return probe.probes === 0 ? undefined : probe.ok / probe.probes;
}
