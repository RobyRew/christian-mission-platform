/**
 * The scheduled publication of a page's draft (docs/slices/P2-10.md, choices 1 to 4; migration
 * 0041_page_schedule_season_clone.sql): one schedule per page, naming the draft and the version that was
 * scheduled.
 *
 * Scheduling runs in two parts, as publishing does (publish.ts): `prepareSchedule`, outside a transaction,
 * checks the draft as a publication would and makes its pictures public, since the worker that publishes at
 * the moment has no public file store; then `writeSchedule`, inside the caller's transaction acting for the
 * person with `content.manage`, writes the row. The job's `publishDueSchedules` marks each draft whose moment
 * has come published, if it is still the version scheduled, and drops the schedule otherwise.
 *
 * Raw SQL with bound values only. Nothing of `@platform/db` is imported (store.ts): the audit entries are
 * written by the callers' `record`.
 */
import { type MediaClient } from '@platform/media/assets';
import { publishAsset } from '@platform/media/publish';
import { type MediaStores } from '@platform/media/store';

import { assetsOf, parseBlocks, type PageKey } from './blocks.ts';
import { ContentError } from './errors.ts';
import { lockPublicUseShared, readDraft } from './publish.ts';
import { getDraft, isPageKey, PAGE_LOCK, type Queryable } from './store.ts';

/** How far ahead a schedule must be at least, in milliseconds (choice 1). */
export const SCHEDULE_LEAD_MS = 60_000;
/** How far ahead a schedule may be at most, in days (choice 1). */
export const SCHEDULE_MOST_DAYS = 366;
/** How many schedules one run of the job handles at most; the next slot takes the rest. */
export const SCHEDULE_RUN_MOST = 20;

const DAY_MS = 86_400_000;

/** Why a moment cannot be scheduled. */
export type ScheduleFault = 'past' | 'too_far';

/** A refusal of a moment: too soon or in the past, or beyond `SCHEDULE_MOST_DAYS`. */
export class ScheduleError extends Error {
  readonly code: ScheduleFault;

  constructor(code: ScheduleFault) {
    super(code === 'past' ? 'The moment is not ahead' : 'The moment is too far ahead');
    this.name = 'ScheduleError';
    this.code = code;
  }
}

/** What is wrong with scheduling at `at` when it is `now`, or `null`. */
export function scheduleFault(at: Date, now: Date): ScheduleFault | null {
  const ahead = at.getTime() - now.getTime();
  if (!Number.isFinite(ahead) || ahead < SCHEDULE_LEAD_MS) return 'past';
  if (ahead > SCHEDULE_MOST_DAYS * DAY_MS) return 'too_far';
  return null;
}

/** The schedule of a page as the editor draws it. */
export interface PageSchedule {
  revisionId: string;
  /** The version of the draft that was scheduled. */
  version: number;
  publishAt: Date;
  createdAt: Date;
  /** That the draft is still the one scheduled: otherwise the job drops the schedule (choice 2). */
  holds: boolean;
}

interface ScheduleRow {
  revision_id: string;
  version: number;
  publish_at: Date | string;
  created_at: Date | string;
  holds: boolean;
}

function dateOf(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/** The schedule of `key`, or `null`; read inside a transaction whose context opens `content.manage`. */
export async function readSchedule(client: Queryable, key: PageKey): Promise<PageSchedule | null> {
  if (!isPageKey(key)) throw new ContentError('not_found');
  const { rows } = await client.query(
    `select s.revision_id, s.version, s.publish_at, s.created_at,
            (r.status = 'draft' and r.version = s.version) as holds
       from page_schedule s
       join page p on p.id = s.page_id
       join page_revision r on r.id = s.revision_id
      where p.key = $1`,
    [key],
  );
  const [row] = rows as ScheduleRow[];
  if (row === undefined) return null;
  return {
    revisionId: row.revision_id,
    version: row.version,
    publishAt: dateOf(row.publish_at),
    createdAt: dateOf(row.created_at),
    holds: row.holds,
  };
}

/**
 * Step 1 of scheduling, on a connection outside a transaction: the draft read and checked in `publish`
 * mode against `expected` (the refusals of `publishPage`'s first step), then each of its pictures that is not
 * public made public. Returns the draft's id and version for `writeSchedule`.
 */
export async function prepareSchedule(options: {
  client: MediaClient;
  stores: MediaStores;
  key: PageKey;
  expected: number;
}): Promise<{ revisionId: string; version: number }> {
  const { client, stores, key, expected } = options;
  if (!isPageKey(key)) throw new ContentError('not_found');
  const { draft, ids, assets } = await readDraft(client, key, expected);
  for (const id of ids) {
    const asset = assets.get(id.toLowerCase());
    if (asset === undefined || asset.visibility === 'public') continue;
    await publishAsset({ client, stores, id: asset.id });
  }
  return { revisionId: draft.id, version: draft.version };
}

/**
 * Step 2 of scheduling, inside the caller's transaction acting for `personId` with `content.manage`: under
 * the page's lock, the draft compared again with what step 1 read (`no_draft`, `stale`), the moment checked
 * against the database's clock (`ScheduleError`), and the page's schedule replaced by this one.
 */
export async function writeSchedule(
  client: Queryable,
  options: {
    key: PageKey;
    revisionId: string;
    version: number;
    at: Date;
    personId: string;
  },
): Promise<void> {
  const { key, revisionId, version, at, personId } = options;
  if (!isPageKey(key)) throw new ContentError('not_found');
  await client.query(PAGE_LOCK, [key]);
  const draft = await getDraft(client, key);
  if (draft === null) throw new ContentError('no_draft');
  if (draft.id !== revisionId || draft.version !== version) throw new ContentError('stale');
  const clock = await client.query(`select now() as now`);
  const [{ now } = { now: new Date() }] = clock.rows as { now: Date | string }[];
  const fault = scheduleFault(at, dateOf(now));
  if (fault !== null) throw new ScheduleError(fault);
  await client.query(
    `delete from page_schedule where page_id = (select id from page where key = $1)`,
    [key],
  );
  await client.query(
    `insert into page_schedule (page_id, revision_id, version, publish_at, scheduled_by)
     select p.id, $2, $3, $4::timestamptz, $5 from page p where p.key = $1`,
    [key, revisionId, version, at.toISOString(), personId],
  );
}

/** Removes the schedule of `key`; `false` when it had none. */
export async function cancelSchedule(client: Queryable, key: PageKey): Promise<boolean> {
  if (!isPageKey(key)) throw new ContentError('not_found');
  const { rowCount } = await client.query(
    `delete from page_schedule where page_id = (select id from page where key = $1)`,
    [key],
  );
  return (rowCount ?? 0) > 0;
}

/** What one run did with a schedule that was due. */
export interface ScheduleOutcome {
  pageId: string;
  key: string;
  /** `published`, with the revision's id; or `dropped`, with why (choice 2). */
  result: 'published' | 'dropped';
  revisionId: string;
  why?: 'changed' | 'invalid' | 'not_ready';
}

interface DueRow {
  page_id: string;
  key: string;
  revision_id: string;
  version: number;
  scheduled_by: string;
}

/**
 * The job's work (docs/slices/P2-10.md, choices 2 and 4): each due schedule in a transaction of its own
 * (`run`, which carries the job's context), the oldest first, at most `SCHEDULE_RUN_MOST`. In each: the
 * schedule taken by locking its row (`for update skip locked`: a schedule another run holds is passed over,
 * so two runs never take one; the job's role may lock a schedule and change none, policy
 * `page_schedule_job_lock` of 0073), the page's lock and the lock of public use taken shared as a publication
 * takes them, the draft locked and compared with the version scheduled, its blocks checked in `publish` mode,
 * each picture still public and ready; then the draft marked published as the person who scheduled it, the
 * schedule's row removed, and `record` called. A schedule whose draft fails any of these is removed too and
 * recorded as dropped; a failure rolls the whole back and leaves the schedule for the next run.
 *
 * The row stays until the end because `page_revision_guard` (0073, hardening review H5, P2-10.1) lets the
 * worker mark a draft only while a due schedule names it, made by the publisher. The job took a schedule by
 * deleting it first, and the guard then had no row to read. The pictures the earlier revision used are left
 * to the next publication of the page, which withdraws them (publish.ts, step 4).
 */
export async function publishDueSchedules(options: {
  run: <T>(work: (client: MediaClient) => Promise<T>) => Promise<T>;
  record: (client: MediaClient, outcome: ScheduleOutcome) => Promise<void>;
}): Promise<ScheduleOutcome[]> {
  const outcomes: ScheduleOutcome[] = [];
  for (let count = 0; count < SCHEDULE_RUN_MOST; count += 1) {
    const outcome = await options.run(async (client) => {
      const due = await client.query<DueRow>(
        `select s.page_id, p.key, s.revision_id, s.version, s.scheduled_by
           from page_schedule s join page p on p.id = s.page_id
          where s.publish_at <= now()
          order by s.publish_at, s.page_id
          limit 1
          for update of s skip locked`,
      );
      const [row] = due.rows;
      if (row === undefined) return null;
      const done = await publishOne(client, row);
      await client.query(`delete from page_schedule where page_id = $1`, [row.page_id]);
      await options.record(client, done);
      return done;
    });
    if (outcome === null) break;
    outcomes.push(outcome);
  }
  return outcomes;
}

/** One due schedule, in the transaction of `publishDueSchedules`. */
async function publishOne(client: MediaClient, row: DueRow): Promise<ScheduleOutcome> {
  const base = { pageId: row.page_id, key: row.key, revisionId: row.revision_id };
  const dropped = (why: ScheduleOutcome['why']): ScheduleOutcome => ({
    ...base,
    result: 'dropped',
    ...(why === undefined ? {} : { why }),
  });
  if (!isPageKey(row.key)) return dropped('invalid');
  await client.query(PAGE_LOCK, [row.key]);
  await lockPublicUseShared(client);
  const locked = await client.query<{ status: string; version: number }>(
    `select status, version from page_revision where id = $1 for update`,
    [row.revision_id],
  );
  const [revision] = locked.rows;
  if (revision?.status !== 'draft' || revision.version !== row.version) return dropped('changed');
  const draft = await getDraft(client, row.key);
  if (draft?.id !== row.revision_id || draft.leftOut.length > 0) {
    return dropped('invalid');
  }
  const checked = parseBlocks(draft.blocks, 'publish');
  if ('errors' in checked) return dropped('invalid');
  const ids = assetsOf(checked.blocks);
  if (ids.length > 0) {
    const read = await client.query<{
      id: string;
      visibility: string;
      state: string;
      kind: string;
    }>(
      `select id, visibility, state, kind from media_asset
        where id = any($1::uuid[])
        order by id
        for share`,
      [ids],
    );
    const shown = new Set(
      read.rows
        .filter(
          (asset) =>
            asset.kind === 'image' && asset.visibility === 'public' && asset.state === 'ready',
        )
        .map((asset) => asset.id.toLowerCase()),
    );
    if (ids.some((id) => !shown.has(id.toLowerCase()))) return dropped('not_ready');
  }
  const marked = await client.query(
    `update page_revision
        set status = 'published', published_at = now(), published_by = $3,
            version = version + 1, updated_at = now()
      where id = $1 and version = $2 and status = 'draft'`,
    [row.revision_id, row.version, row.scheduled_by],
  );
  if (marked.rowCount !== 1) return dropped('changed');
  return { ...base, result: 'published' };
}
