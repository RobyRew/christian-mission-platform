/**
 * What the page of the server does (docs/slices/P1-23.md, section 5; docs/slices/P2-13.md, choice 8): the reader's own
 * choice of how often the email about the server comes, and "Try again" on the work of a kind that failed. Each post
 * runs in one transaction under `system.manage`, and the change is recorded by its rule.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { Queryable } from '@platform/db/context';

import { performReportAction } from '../reports/actions.ts';
import { UnknownAction } from '../staff/form.ts';

import { retryFailedWork } from './failed.ts';
import { RETRY } from './paths.ts';

/** The form of a kind of work (packages/db/migrations/0008_queue.sql). */
const KIND_FORM = /^[a-z][a-z0-9-]{0,59}$/;

/**
 * Runs the post and gives the word of `?done=`: `cadence`, `retry` when work waits again, `gone` when it was done or
 * tried again meanwhile. An action or a kind that is none is `UnknownAction` (400).
 */
export async function performServerAction(
  client: Queryable,
  actor: Actor,
  form: URLSearchParams,
  now: Date,
): Promise<'cadence' | 'retry' | 'gone'> {
  if (form.get('action') !== RETRY) {
    await performReportAction(client, actor, 'health', form);
    return 'cadence';
  }
  const kind = form.get('kind') ?? '';
  if (!KIND_FORM.test(kind)) throw new UnknownAction();
  return (await retryFailedWork(client, kind, now)) > 0 ? 'retry' : 'gone';
}
