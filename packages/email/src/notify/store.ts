/**
 * A person's own notifications and the kinds they muted (docs/slices/P2-12.md). Every function runs under the
 * person's own context (`ownContext`), on the client `withContext` gives: the policies of `notification` and
 * `notification_pref` give a person their own rows alone, so a call for another person's row finds nothing.
 * Every value is bound.
 */
import type { Queryable } from '@platform/db/context';

import { NotifyError } from './errors.ts';
import { isNotifyKind, type NotifyKind } from './kinds.ts';

/** One notification as the list draws it. */
export interface NotificationRow {
  id: string;
  kind: NotifyKind;
  seasonId: string | null;
  /** The id of what it is about: an announcement, an application, a team. */
  subjectId: string | null;
  /** A word: the new status of an application, the function in a team. */
  detail: string | null;
  createdAt: Date;
  readAt: Date | null;
}

/** The most rows the list reads. */
export const LIST_MOST = 50;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/**
 * A notice of an application is written with the press that decides (0085_answer_undone.sql), and the email of it waits
 * for as long as the press can be taken back. The list, the count and "all read" wait with the email, and none of them
 * holds that somebody of the office opened the application (docs/slices/P1-24.md, 2.3, rule 10).
 */
const TOLD = `(kind <> 'application_status'
          or (created_at <= now() - undo_time() and detail is distinct from 'in_review'))`;

/** Whether `value` is the form of an id: anything else names no row and is not sent to the database. */
export function isId(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** The person's newest notifications, newest first; a kind this build does not know is left out. */
export async function listNotifications(
  client: Queryable,
  most: number = LIST_MOST,
): Promise<NotificationRow[]> {
  const rows = rowsOf<{
    id: string;
    kind: string;
    season_id: string | null;
    subject_id: string | null;
    detail: string | null;
    created_at: Date;
    read_at: Date | null;
  }>(
    await client.query(
      `select id::text as id, kind, season_id::text as season_id, subject_id::text as subject_id, detail,
              created_at, read_at
         from notification
        where person_id = ctx_person() and ${TOLD}
        order by created_at desc, id
        limit $1`,
      [most],
    ),
  );
  return rows.flatMap((row): NotificationRow[] =>
    isNotifyKind(row.kind)
      ? [
          {
            id: row.id,
            kind: row.kind,
            seasonId: row.season_id,
            subjectId: row.subject_id,
            detail: row.detail,
            createdAt: row.created_at,
            readAt: row.read_at,
          },
        ]
      : [],
  );
}

/** How many of the person's notifications are not read. */
export async function unreadCount(client: Queryable): Promise<number> {
  const [row] = rowsOf<{ count: number }>(
    await client.query(
      `select count(*)::integer as count
         from notification
        where person_id = ctx_person() and read_at is null and ${TOLD}`,
    ),
  );
  return row?.count ?? 0;
}

/**
 * Marks one of the person's notifications read, when it is not, and gives it; `NotifyError('not_found')`
 * for an id that is not of the form of one or names none of theirs.
 */
export async function openNotification(client: Queryable, id: string): Promise<NotificationRow> {
  if (!isId(id)) throw new NotifyError('not_found');
  const [row] = rowsOf<{
    id: string;
    kind: string;
    season_id: string | null;
    subject_id: string | null;
    detail: string | null;
    created_at: Date;
    read_at: Date | null;
  }>(
    await client.query(
      `update notification
          set read_at = coalesce(read_at, now())
        where id = $1 and person_id = ctx_person()
        returning id::text as id, kind, season_id::text as season_id, subject_id::text as subject_id,
                  detail, created_at, read_at`,
      [id],
    ),
  );
  if (row === undefined || !isNotifyKind(row.kind)) throw new NotifyError('not_found');
  return {
    id: row.id,
    kind: row.kind,
    seasonId: row.season_id,
    subjectId: row.subject_id,
    detail: row.detail,
    createdAt: row.created_at,
    readAt: row.read_at,
  };
}

/** Marks every unread notification of the person read, and gives how many. */
export async function markAllRead(client: Queryable): Promise<number> {
  const result = (await client.query(
    `update notification set read_at = now()
      where person_id = ctx_person() and read_at is null and ${TOLD}`,
  )) as { rowCount?: number | null };
  return result.rowCount ?? 0;
}

/**
 * Marks read what a list has shown (docs/slices/P1-23.md, section 10): the rows of `shown` and whatever is older than
 * they are, which no list reaches any more; nothing that came since. Gives how many were not read before.
 */
export async function markSeen(
  client: Queryable,
  shown: readonly Pick<NotificationRow, 'id' | 'createdAt'>[],
): Promise<number> {
  const last = shown.at(-1);
  if (last === undefined) return 0;
  const result = (await client.query(
    `update notification set read_at = now()
      where person_id = ctx_person() and read_at is null
        and (id = any($1::uuid[]) or created_at < $2)`,
    [shown.map(({ id }) => id), last.createdAt],
  )) as { rowCount?: number | null };
  return result.rowCount ?? 0;
}

/** The kinds the person muted (choice 2): a row of `notification_pref` that is not enabled. */
export async function mutedKinds(client: Queryable, person: string): Promise<Set<NotifyKind>> {
  const rows = rowsOf<{ kind: string }>(
    await client.query(`select kind from notification_pref where person_id = $1 and not enabled`, [
      person,
    ]),
  );
  return new Set(rows.map((row) => row.kind).filter(isNotifyKind));
}

/** Mutes one kind for the person, or lets it through again. */
export async function setMuted(
  client: Queryable,
  person: string,
  kind: NotifyKind,
  muted: boolean,
): Promise<void> {
  await client.query(
    `insert into notification_pref (person_id, kind, enabled) values ($1, $2, $3)
     on conflict (person_id, kind) do update set enabled = excluded.enabled, updated_at = now()`,
    [person, kind, !muted],
  );
}
