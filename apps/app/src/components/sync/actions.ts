/**
 * The writes a device sends (docs/slices/P3-06.md), each run once per key in the transaction and context its
 * page runs it in online: an assignee's change of a task in their own context, a new expense of a team under
 * `expenses.enter`, with the photograph of its receipt joined in the same transaction. The rules of the write
 * are its subject's (`@platform/season/tasks/*`, `@platform/season/finance/*`); the key's are
 * `@platform/season/sync/writes`. Each answers what the page draws after it, or nothing for a key already
 * remembered, which the page answers by leading to /portal/sync. Also the posts of /portal/sync, which the
 * service worker answers itself and the server only leads back from.
 */
import type { Actor } from '@platform/core/access/authorize';
import { addReceiptPhoto } from '@platform/season/finance/receipts';
import { synced } from '@platform/season/sync/writes';
import { TaskError } from '@platform/season/tasks/errors';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';
import { performNewExpense } from '../finance/actions.ts';
import { teamExpensePath } from '../finance/paths.ts';
import { UnknownAction } from '../staff/form.ts';
import { type Done, performOwnTaskAction } from '../tasks/actions.ts';
import { portalTaskPath } from '../tasks/paths.ts';

import { settle, syncFieldsOf } from './post.ts';

/** The request a write came with and the answer the page gives, which says when a write is remembered. */
export interface SyncPost {
  request: Request;
  response: { headers: Headers };
}

/**
 * An assignee's post of a task (`task.state`, `task.item`) in their own context; with `only`, a post that
 * names another task is `not_found`, as the page of one task refuses it.
 */
export async function ownTaskWrite(
  pool: pg.Pool,
  person: string,
  form: URLSearchParams,
  post: SyncPost,
  only?: string,
): Promise<Done | undefined> {
  const fields = syncFieldsOf(form, post.request, person);
  const result = await asOwn(pool, person, (client) =>
    synced(client, {
      fields,
      kind: 'task',
      work: () => {
        if (only !== undefined && form.get('task') !== only) throw new TaskError('not_found');
        return performOwnTaskAction(client, form);
      },
      linkOf: (done) => (done.task === undefined ? null : portalTaskPath(done.task)),
    }),
  );
  return settle(result, post.response);
}

/**
 * A new expense of `team` (`expense.submit`, `expense.draft`) under `expenses.enter`, and with `asset`, a
 * private file the person has just uploaded, the photograph of its receipt joined to it.
 */
export async function teamExpenseWrite(
  pool: pg.Pool,
  actor: Actor,
  team: string,
  form: URLSearchParams,
  post: SyncPost,
  asset?: string,
): Promise<{ done: string; id: string } | undefined> {
  const fields = syncFieldsOf(form, post.request, actor.person);
  const result = await asStaff(pool, actor, 'expenses.enter', (client) =>
    synced(client, {
      fields,
      kind: 'expense',
      work: async () => {
        const made = await performNewExpense(client, { season: null, team }, form);
        if (asset !== undefined) await addReceiptPhoto(client, { expense: made.id, asset });
        return made;
      },
      linkOf: (made) => teamExpensePath(team, made.id),
    }),
  );
  return settle(result, post.response);
}

/**
 * A post of /portal/sync: `sync.send` (send what waits) or `sync.forget` (remove a write held on the device).
 * Both are the worker's to do; without it nothing waits, and the page leads back to itself.
 */
export function syncPageAction(form: URLSearchParams): 'sync.send' | 'sync.forget' {
  const action = form.get('action');
  if (action === 'sync.send' || action === 'sync.forget') return action;
  throw new UnknownAction();
}
