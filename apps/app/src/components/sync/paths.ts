/**
 * The addresses of offline writing (docs/slices/P3-06.md), and the headers its service worker and the pages
 * speak by: one place, which src/portal/worker.ts writes into its script.
 */

/** The person's writes from their devices, what waits on this one, and the list of what a device keeps. */
export const SYNC_PATH = '/portal/sync';

/** The person's own tasks, kept for writing without a connection. */
export const KEPT_TASKS_PATH = '/portal/tasks/offline';

/** The expense form of a team, with its receipt, kept for writing without a connection. */
export function keptExpensePath(team: string): string {
  return `/portal/money/${team}/offline`;
}

/** Sent by the worker with a write from its queue: the write is remembered as queued. */
export const SYNC_REPLAY_HEADER = 'sync-replay';

/**
 * Sent by a page whose write was refused by the rules and remembered (`refused`), or that answered a key it
 * already remembered (`seen`): the worker lets the write go, since the history of /portal/sync shows it.
 */
export const SYNC_RECORDED_HEADER = 'sync-recorded';
