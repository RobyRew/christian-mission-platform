/**
 * A write sent from a device, run once per key (docs/slices/P3-06.md, choices 1, 2 and 4). In the write's own
 * transaction and context: the key is looked up first, and a key already remembered answers with its outcome
 * and changes nothing; otherwise the write runs behind a savepoint, and its outcome is remembered with the key,
 * a refusal of the rules with its reason once the savepoint is rolled back. Whatever else the write throws is
 * thrown on, and the caller's transaction is rolled back with nothing remembered, so that the device sends it
 * again. The rules of the write itself are the ones it has online.
 */
import type { Queryable } from '@platform/db/context';

import { ChecklistError, checklistRefusalOf } from '../checklists/errors.ts';
import { FinanceError, financeRefusalOf } from '../finance/errors.ts';
import { TaskError, taskRefusalOf } from '../tasks/errors.ts';
import type { SyncFields, SyncKind } from './input.ts';

/** What a remembered key answers with. */
export type SyncOutcome =
  { outcome: 'done'; link: string | null } | { outcome: 'refused'; reason: string };

/** What a write sent with a key did. */
export type Synced<T> =
  | { state: 'done'; value: T }
  /** The key was remembered already: nothing was run. */
  | { state: 'seen'; outcome: SyncOutcome }
  /** The rules refused it; the refusal is remembered and `error` is the refusal the page draws. */
  | { state: 'refused'; error: FinanceError | TaskError | ChecklistError; reason: string };

/** The refusal of the rules of a write of `kind`, as the database or the rules raised it, or nothing. */
export function refusalOf(
  kind: SyncKind,
  error: unknown,
): FinanceError | TaskError | ChecklistError | undefined {
  switch (kind) {
    case 'expense':
      return error instanceof FinanceError ? error : financeRefusalOf(error);
    case 'task':
      return error instanceof TaskError ? error : taskRefusalOf(error);
    case 'checklist':
      return error instanceof ChecklistError ? error : checklistRefusalOf(error);
  }
}

/** The reason a refusal is remembered by: its subject and its code (`finance.stale`). */
export function reasonOf(refusal: FinanceError | TaskError | ChecklistError): string {
  const subject =
    refusal instanceof FinanceError
      ? 'finance'
      : refusal instanceof TaskError
        ? 'tasks'
        : 'checklists';
  return `${subject}.${refusal.code}`;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The outcome remembered for `key` of the context's person, or none. */
async function remembered(client: Queryable, key: string): Promise<SyncOutcome | undefined> {
  const [row] = rowsOf<{ outcome: 'done' | 'refused'; reason: string | null; link: string | null }>(
    await client.query(
      `select outcome, reason, link from sync_write where person_id = ctx_person() and key = $1`,
      [key],
    ),
  );
  if (row === undefined) return undefined;
  return row.outcome === 'refused' && row.reason !== null
    ? { outcome: 'refused', reason: row.reason }
    : { outcome: 'done', link: row.link };
}

async function remember(
  client: Queryable,
  fields: SyncFields,
  kind: SyncKind,
  outcome: SyncOutcome,
): Promise<void> {
  await client.query(
    `insert into sync_write (key, kind, label, made_at, queued, outcome, reason, link)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      fields.key,
      kind,
      fields.label,
      fields.madeAt,
      fields.queued,
      outcome.outcome,
      outcome.outcome === 'refused' ? outcome.reason : null,
      outcome.outcome === 'done' ? outcome.link : null,
    ],
  );
}

/**
 * Runs `work`, a write of `kind`, once for the key of `fields`; without fields it runs as it would online.
 * `linkOf` names the page of what it made or changed, remembered with a done write.
 */
export async function synced<T>(
  client: Queryable,
  input: {
    fields: SyncFields | null;
    kind: SyncKind;
    work: () => Promise<T>;
    linkOf: (value: T) => string | null;
  },
): Promise<Synced<T>> {
  const { fields, kind } = input;
  if (fields === null) return { state: 'done', value: await input.work() };
  const seen = await remembered(client, fields.key);
  if (seen !== undefined) return { state: 'seen', outcome: seen };
  await client.query('savepoint sync_write');
  let value: T;
  try {
    value = await input.work();
  } catch (error) {
    const refusal = refusalOf(kind, error);
    if (refusal === undefined) throw error;
    await client.query('rollback to savepoint sync_write');
    const reason = reasonOf(refusal);
    await remember(client, fields, kind, { outcome: 'refused', reason });
    return { state: 'refused', error: refusal, reason };
  }
  await client.query('release savepoint sync_write');
  await remember(client, fields, kind, { outcome: 'done', link: input.linkOf(value) });
  return { state: 'done', value };
}

/** One remembered write of the history (choice 10). */
export interface SyncWrite {
  key: string;
  kind: SyncKind;
  label: string | null;
  madeAt: Date;
  sentAt: Date;
  outcome: 'done' | 'refused';
  reason: string | null;
  link: string | null;
}

/** How many days of writes sent from a queue the history lists. */
export const SYNC_HISTORY_DAYS = 30;

/**
 * The writes the person sent from a device's queue in the last days, in their own context: the refused first,
 * then the newest first; at most 100.
 */
export async function listSyncWrites(client: Queryable): Promise<SyncWrite[]> {
  const rows = rowsOf<{
    key: string;
    kind: SyncKind;
    label: string | null;
    made_at: Date;
    sent_at: Date;
    outcome: 'done' | 'refused';
    reason: string | null;
    link: string | null;
  }>(
    await client.query(
      `select key::text as key, kind, label, made_at, sent_at, outcome, reason, link
         from sync_write
        where person_id = ctx_person() and queued
          and sent_at > now() - make_interval(days => $1)
        order by outcome = 'refused' desc, sent_at desc, key
        limit 100`,
      [SYNC_HISTORY_DAYS],
    ),
  );
  return rows.map((row) => ({
    key: row.key,
    kind: row.kind,
    label: row.label,
    madeAt: row.made_at,
    sentAt: row.sent_at,
    outcome: row.outcome,
    reason: row.reason,
    link: row.link,
  }));
}

/** How many days back the dashboard looks for writes the rules refused (docs/slices/P4-06.md, choice 8). */
export const REFUSED_NOTICE_DAYS = 7;

/**
 * How many writes the person sent from a device's queue in the last `days` were refused by the rules, in their
 * own context. The dashboard asks it first, and reads which of them are to be put right only when there is one.
 */
export async function countRefusedWrites(
  client: Queryable,
  days: number = REFUSED_NOTICE_DAYS,
): Promise<number> {
  const [row] = rowsOf<{ refused: number }>(
    await client.query(
      `select count(*)::integer as refused
         from sync_write
        where person_id = ctx_person() and queued and outcome = 'refused'
          and sent_at > now() - make_interval(days => $1)`,
      [days],
    ),
  );
  return row?.refused ?? 0;
}
