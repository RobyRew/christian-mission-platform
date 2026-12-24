/**
 * The addresses of offline writing (docs/slices/P3-06.md), and the headers its service worker and the pages
 * speak by: one place, which src/portal/worker.ts writes into its script.
 */

import type { SyncKind } from '@platform/season/sync/input';

/** The person's writes from their devices, what waits on this one, and the list of what a device keeps. */
export const SYNC_PATH = '/portal/sync';

/** What the worker adds to that address for the copy a device keeps, drawn in the frame of a page read offline. */
export const SYNC_COPY = 'copy';

/** The person's own tasks, kept for writing without a connection. */
export const KEPT_TASKS_PATH = '/portal/tasks/offline';

/** The expense form of a team, with its receipt, kept for writing without a connection. */
export function keptExpensePath(team: string): string {
  return `/portal/money/${team}/offline`;
}

/** The page a refused write of each kind is put right on: a refused write names no record of its own. */
export const FIX_PATHS: Readonly<Record<SyncKind, string>> = {
  expense: '/portal/money',
  task: '/portal/tasks',
  checklist: '/checklists',
};

/** Sent by the worker with a write from its queue: the write is remembered as queued. */
export const SYNC_REPLAY_HEADER = 'sync-replay';

/**
 * Sent by a page whose write was refused by the rules and remembered (`refused`), or that answered a key it
 * already remembered (`seen`): the worker lets the write go, since the history of /portal/sync shows it.
 */
export const SYNC_RECORDED_HEADER = 'sync-recorded';
