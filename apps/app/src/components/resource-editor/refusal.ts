/**
 * What the administration of the resources answers when an action is refused (docs/slices/P1-08.md, ruling
 * 21): the page is drawn again, without a redirect, with the status of the refusal.
 *
 * - `invalid`: 422, each fault beside its field, the values posted kept.
 * - `stale`: 409, the page drawn with the newer row, nothing of the post kept.
 * - `not_ready`, `not_visible` and `published`: 409, with the sentence that says what to do.
 * - `not_found`: 404. A context that may not act (the database's refusal of a privilege): 403.
 * - A form the page does not read keeps the status `readForm` gave it (400, 413 or 415), and a post that
 *   names no action of the page is 400 (../staff/refusal.ts).
 * - Anything else is logged by its name and code, never its message, and answered 500.
 */
import { ResourceError } from '@platform/resources/errors';
import { resourceRefusal } from '@platform/resources/store';

import { FieldFaults, type Faults } from '../staff/form.ts';
import { type Failure, failure, formRefusalOf, type FormStatus } from '../staff/refusal.ts';

import { NO_FAULTS } from './form.ts';

/** How a refused action is drawn. */
export type Refusal =
  | { kind: 'invalid'; status: 422; faults: Faults }
  | { kind: 'stale'; status: 409 }
  | { kind: 'not_ready'; status: 409 }
  | { kind: 'not_visible'; status: 409 }
  | { kind: 'published'; status: 409 }
  | { kind: 'not_found'; status: 404 }
  | { kind: 'not_allowed'; status: 403 }
  | FormStatus
  /** A file there was no room for now (../../upload.ts). */
  | { kind: 'form'; status: 503 }
  | Failure;

/** The code PostgreSQL gives a statement the role or its row security does not allow. */
const INSUFFICIENT_PRIVILEGE = '42501';

function codeOf(error: unknown): unknown {
  return typeof error === 'object' && error !== null
    ? (error as { code?: unknown }).code
    : undefined;
}

/**
 * The faults of a refusal of the store, which names fields and not what is wrong with each: a resource left
 * without an item is told so, any other field is to be checked.
 */
function faultsOfFields(fields: readonly string[] | undefined): Faults {
  return new Map((fields ?? []).map((field) => [field, field === 'items' ? 'items' : 'invalid']));
}

/**
 * How `error`, thrown by an action or a read, is drawn. A failure that is no refusal is logged here, with
 * the id of the request and the page it happened on.
 */
export function refusalOf(error: unknown, where: { requestId: string; page: string }): Refusal {
  const form = formRefusalOf(error);
  if (form !== undefined) return form;
  if (error instanceof FieldFaults) return { kind: 'invalid', status: 422, faults: error.faults };
  const refusal = error instanceof ResourceError ? error : resourceRefusal(error);
  if (refusal !== null) {
    switch (refusal.code) {
      case 'invalid':
        return { kind: 'invalid', status: 422, faults: faultsOfFields(refusal.fields) };
      case 'stale':
      case 'not_ready':
      case 'not_visible':
      case 'published':
        return { kind: refusal.code, status: 409 };
      case 'not_found':
        return { kind: 'not_found', status: 404 };
      case 'in_transaction':
        break;
    }
  }
  if (codeOf(error) === INSUFFICIENT_PRIVILEGE) return { kind: 'not_allowed', status: 403 };
  return failure(error, 'resource editor failure', where);
}

/** The faults of a refusal, or none. */
export function faultsOfRefusal(refusal: Refusal | undefined): Faults {
  return refusal?.kind === 'invalid' ? refusal.faults : NO_FAULTS;
}
