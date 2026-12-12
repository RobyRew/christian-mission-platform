/**
 * What the inbox's pages answer when an action is refused (docs/slices/P1-09.md, rulings 27 and 28): the
 * page is drawn again, without a redirect, with the status of the refusal.
 *
 * - A field at fault is 422 with its sentence beside it: a message's `body` and `assignee`; a route's
 *   `invalid`, `label`, `addressee`, `listed`, `unlisted` and `exists`.
 * - What the message or the route as it is now does not allow is 409 with its sentence: `transition`,
 *   `spam`, `closed` and `stale` of a message, `stale`, `in_use` and `built_in` of a route. A reply refused
 *   as stale has a sentence of its own: the thread has changed, and the text typed is kept.
 * - `not_found` is 404 and `not_allowed` 403.
 * - A form the page does not read keeps the status `readForm` gave it (400, 413 or 415), and a post that
 *   names no action of the page is 400 (../staff/refusal.ts).
 * - Anything else, a failure of the outbox among it, is logged by its name and code, never its message, and
 *   answered 500.
 */
import { InboxError } from '@platform/contact/inbox';
import { RouteError } from '@platform/contact/routes';

import { FieldFaults, type Faults } from '../staff/form.ts';
import { type Failure, failure, formRefusalOf, type FormStatus } from '../staff/refusal.ts';

/** A refusal drawn as one sentence above the page. */
export type ConflictReason =
  | 'transition'
  | 'spam'
  | 'closed'
  | 'stale'
  | 'replyStale'
  | 'routeStale'
  | 'routeInUse'
  | 'routeBuiltIn';

/** How a refused action is drawn. */
export type Refusal =
  | { kind: 'invalid'; status: 422; faults: Faults }
  | { kind: 'conflict'; status: 409; reason: ConflictReason }
  | { kind: 'not_found'; status: 404 }
  | { kind: 'not_allowed'; status: 403 }
  | FormStatus
  | Failure;

function invalid(field: string, code: string): Refusal {
  return { kind: 'invalid', status: 422, faults: new Map([[field, code]]) };
}

function conflict(reason: ConflictReason): Refusal {
  return { kind: 'conflict', status: 409, reason };
}

function messageRefusal(error: InboxError, replying: boolean): Refusal {
  switch (error.reason) {
    case 'not_found':
      return { kind: 'not_found', status: 404 };
    case 'stale':
      return conflict(replying ? 'replyStale' : 'stale');
    case 'transition':
    case 'spam':
    case 'closed':
      return conflict(error.reason);
    case 'assignee':
    case 'body':
      return invalid(error.reason, error.reason);
  }
}

function routeRefusal(error: RouteError): Refusal {
  switch (error.reason) {
    case 'not_allowed':
      return { kind: 'not_allowed', status: 403 };
    case 'not_found':
      return { kind: 'not_found', status: 404 };
    case 'stale':
      return conflict('routeStale');
    case 'in_use':
      return conflict('routeInUse');
    case 'built_in':
      return conflict('routeBuiltIn');
    case 'invalid':
      // The field's own sentence for the key and the position, the two that can be out of form.
      return error.field === undefined
        ? { kind: 'invalid', status: 422, faults: new Map() }
        : invalid(error.field, error.field === 'listed' ? 'invalid' : error.field);
    case 'label':
      return invalid('label.en', 'label');
    case 'addressee':
      return invalid('addressee', 'addressee');
    case 'listed':
    case 'unlisted':
      return invalid('listed', error.reason);
    case 'exists':
      return invalid('key', 'exists');
  }
}

/**
 * How `error`, thrown by an action or a read of the inbox, is drawn; `replying` for a post of a reply. A
 * failure that is no refusal is logged here, with the id of the request and the page it happened on.
 */
export function refusalOf(
  error: unknown,
  where: { requestId: string; page: string },
  replying = false,
): Refusal {
  const form = formRefusalOf(error);
  if (form !== undefined) return form;
  if (error instanceof FieldFaults) return { kind: 'invalid', status: 422, faults: error.faults };
  if (error instanceof InboxError) return messageRefusal(error, replying);
  if (error instanceof RouteError) return routeRefusal(error);
  return failure(error, 'inbox failure', where);
}

const NO_FAULTS: Faults = new Map();

/** The faults of a refusal, or none. */
export function faultsOfRefusal(refusal: Refusal | undefined): Faults {
  return refusal?.kind === 'invalid' ? refusal.faults : NO_FAULTS;
}
