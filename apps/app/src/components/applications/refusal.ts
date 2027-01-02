/**
 * What the staff screens of applications answer when an action is refused (docs/slices/P1-13.md, part 2,
 * "Statuses"): the page is drawn again, without a redirect, with the status of the refusal.
 *
 * - `invalid` and `limit` are 422, and so is a selection or an export of too many (`too_many`).
 * - `stale`, `move`, `own`, `consent`, `address` and `archived` are 409, with a sentence each.
 * - `reason` is 403, with the reason's form.
 * - An application, a note or a file out of reach or unknown is 404.
 * - A form the page does not read keeps the status `readForm` gave it (400, 413 or 415), and a post that
 *   names no action of the page is 400 (../staff/refusal.ts). An upload refused while it is read keeps its
 *   own status; a file of a kind or a size the store does not take is `invalid` on the field `file`.
 * - Anything else is logged by its name and code, never its message, and answered 500.
 */
import { ApplyError } from '@platform/apply/errors';
import { StaffError } from '@platform/apply/staff/errors';
import { UploadError } from '@platform/media/errors';

import { UploadRefusal } from '../../upload.ts';
import { FieldFaults, type Faults } from '../staff/form.ts';
import { type Failure, failure, formRefusalOf, type FormStatus } from '../staff/refusal.ts';

/** Why one application of a selection was left as it was (decision 10), each with a phrase of its own. */
export const STAFF_REASONS = [
  'stale',
  'move',
  'own',
  'consent',
  'address',
  'archived',
  'not_found',
] as const;

export type StaffReason = (typeof STAFF_REASONS)[number];

/** A refusal of what the application as it is now does not allow, drawn as one sentence. */
export type ConflictReason = Exclude<StaffReason, 'not_found'>;

/** How a refused action is drawn. */
export type Refusal =
  | { kind: 'invalid'; status: 422; faults: Faults }
  | { kind: 'limit'; status: 422 }
  | { kind: 'too_many'; status: 422 }
  | { kind: 'conflict'; status: 409; reason: ConflictReason }
  | { kind: 'reason'; status: 403 }
  | { kind: 'not_found'; status: 404 }
  | FormStatus
  /** A file there was no room for now (../../upload.ts). */
  | { kind: 'form'; status: 503 }
  | Failure;

/** True when `value` names why an application of a selection was left as it was. */
export function isStaffReason(value: unknown): value is StaffReason {
  return (STAFF_REASONS as readonly unknown[]).includes(value);
}

function staffRefusal(error: StaffError): Refusal | undefined {
  switch (error.reason) {
    case 'not_found':
      return { kind: 'not_found', status: 404 };
    case 'stale':
    case 'move':
    case 'own':
    case 'consent':
    case 'address':
    case 'archived':
      return { kind: 'conflict', status: 409, reason: error.reason };
    case 'limit':
      return { kind: 'limit', status: 422 };
    case 'too_many':
      return { kind: 'too_many', status: 422 };
    case 'reason':
      return { kind: 'reason', status: 403 };
    case 'invalid':
      return {
        kind: 'invalid',
        status: 422,
        faults: new Map(error.fields.map((fault) => [fault.field, fault.code])),
      };
  }
}

function applyRefusal(error: ApplyError): Refusal | undefined {
  switch (error.code) {
    case 'not-found':
      return { kind: 'not_found', status: 404 };
    case 'stale':
      return { kind: 'conflict', status: 409, reason: 'stale' };
    case 'limit':
      return { kind: 'limit', status: 422 };
    case 'invalid':
      return {
        kind: 'invalid',
        status: 422,
        faults: new Map(error.fields.map((fault) => [fault.field, fault.code])),
      };
    default:
      return undefined;
  }
}

/**
 * How `error`, thrown by an action or a read of these screens, is drawn. A failure that is no refusal is
 * logged here, with the id of the request and the page it happened on.
 */
export function refusalOf(error: unknown, where: { requestId: string; page: string }): Refusal {
  const form = formRefusalOf(error);
  if (form !== undefined) return form;
  if (error instanceof UploadRefusal) return { kind: 'form', status: error.status };
  if (error instanceof UploadError) {
    return { kind: 'invalid', status: 422, faults: new Map([['file', error.code]]) };
  }
  if (error instanceof FieldFaults) return { kind: 'invalid', status: 422, faults: error.faults };
  const known =
    error instanceof StaffError
      ? staffRefusal(error)
      : error instanceof ApplyError
        ? applyRefusal(error)
        : undefined;
  return known ?? failure(error, 'applications failure', where);
}

const NO_FAULTS: Faults = new Map();

/** The faults of a refusal, or none. */
export function faultsOf(refusal: Refusal | undefined): Faults {
  return refusal?.kind === 'invalid' ? refusal.faults : NO_FAULTS;
}
