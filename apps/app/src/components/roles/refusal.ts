/**
 * What the roles screen answers when an action is refused (docs/slices/P1-02.md, part 2, ruling 20): the
 * screen is drawn again, without a redirect, with the status of the refusal.
 *
 * - A field out of its form, and `person-unknown`, are 422 with the fault beside the field of the form
 *   that was posted, its values kept.
 * - `already-held`, `last-system-admin`, `ended` (and `revoked`, which is ended by hand) and `suspended` (a
 *   grant to a suspended person, which the database refuses: 0076; the screen refuses it before that when
 *   the account's person is suspended, and invites nobody: 0078) are 409;
 *   `self`, `automatic`, `not-in-table`, `scope-not-stored` and `second-factor` are 403. Each is one
 *   sentence above the screen, and the form that was posted keeps its values (ruling 39 after the review
 *   of part 2).
 * - An assignment that does not exist, or that lies in another scope than the screen's, is 404.
 * - A form the page does not read keeps the status `readForm` gave it (400, 413 or 415), and a post that
 *   names no action of the screen is 400.
 * - Of the cancel and the resend of an invitation: one that is not open on this screen is 404, a resend too
 *   soon or of a role whose last day is over 409, each with its sentence; an address that is not the
 *   invitation's is 422 beside the row's email field, and names no address. The store asks whether the actor
 *   may grant the role before it compares the address, so an actor who may not is answered 403 for any
 *   address (docs/hardening.md, review H6, P1-S5.3); a granter past the lookups' limit is answered 429 by
 *   the page before the store is asked.
 * - Anything else is logged by its name and code, never its message, and answered 500.
 *
 * No refusal names the email a granter typed.
 */
import { InvitationError } from '@platform/db/invitations';
import { RoleError } from '@platform/db/roles';

import { failure, formRefusalOf } from '../staff/refusal.ts';

import type { FaultCode, InvitationReason, SentenceReason } from './words.ts';

/**
 * The form a post came from: the grant, the end or the revocation of one assignment, or the cancel or the
 * resend of one invitation.
 */
export type Posted =
  | { action: 'grant' }
  | { action: 'end'; id: string }
  | { action: 'revoke'; id: string }
  | { action: 'cancel'; id: string }
  | { action: 'resend'; id: string };

/** The faults of a post, by the name of the field. */
export type Faults = ReadonlyMap<string, FaultCode>;

/** Faults the screen found in a post before it called the store. */
export class RoleFaults extends Error {
  readonly faults: Faults;

  constructor(faults: Faults) {
    super('The post has faults in its fields');
    this.name = 'RoleFaults';
    this.faults = faults;
  }
}

/** A post naming an assignment the screen does not show: none within reach, or one of another scope. */
export class NotOnScreen extends Error {
  constructor() {
    super('The post names no assignment of this screen');
    this.name = 'NotOnScreen';
  }
}

/** How a refused action is drawn. */
export type Refusal =
  | { kind: 'invalid'; status: 422; faults: Faults }
  | { kind: 'conflict'; status: 409; reason: SentenceReason }
  | { kind: 'forbidden'; status: 403; reason: SentenceReason }
  | { kind: 'not_found'; status: 404 }
  | { kind: 'invitation'; status: 404 | 409; reason: InvitationReason }
  | { kind: 'form'; status: 400 | 413 | 415 }
  | { kind: 'failed'; status: 500 };

function invalid(name: string, code: FaultCode): Refusal {
  return { kind: 'invalid', status: 422, faults: new Map([[name, code]]) };
}

/**
 * How `error`, thrown by an action of the form `posted`, is drawn. A failure that is no refusal is logged
 * here, with the id of the request and the page it happened on.
 */
export function refusalOf(
  error: unknown,
  posted: Posted | undefined,
  where: { requestId: string; page: string },
): Refusal {
  const form = formRefusalOf(error);
  if (form !== undefined) return form;
  if (error instanceof RoleFaults) return { kind: 'invalid', status: 422, faults: error.faults };
  if (error instanceof NotOnScreen) return { kind: 'not_found', status: 404 };
  if (error instanceof InvitationError) {
    switch (error.reason) {
      case 'address':
        return invalid('email', 'inviteAddress');
      case 'soon':
        return { kind: 'invitation', status: 409, reason: 'soon' };
      // `elsewhere` is given by an acceptance alone, never by a cancel or a resend; drawn as a closed one.
      case 'closed':
      case 'elsewhere':
        return { kind: 'invitation', status: 404, reason: 'closed' };
    }
  }
  if (error instanceof RoleError) {
    switch (error.reason) {
      case 'already-held':
      case 'last-system-admin':
      case 'ended':
      case 'revoked':
      case 'suspended':
        return { kind: 'conflict', status: 409, reason: error.reason };
      case 'self':
      case 'automatic':
      case 'not-in-table':
      case 'scope-not-stored':
      case 'second-factor':
        return { kind: 'forbidden', status: 403, reason: error.reason };
      case 'not-found':
        return { kind: 'not_found', status: 404 };
      case 'person-unknown':
        return invalid('email', 'personUnknown');
      case 'person':
        return invalid('email', 'email');
      case 'unknown-role':
        return invalid('role', 'role');
      case 'scope':
        return invalid('scope', 'scope');
      case 'end':
        // Of the grant's form or of an assignment's end form: both name the field `end`. A resend checks
        // the invitation's own last day, which no field of its form holds.
        if (posted?.action === 'resend')
          return { kind: 'invitation', status: 409, reason: 'ended' };
        if (posted?.action === 'grant' || posted?.action === 'end') return invalid('end', 'end');
        break;
    }
  }
  return failure(error, 'roles screen failure', where);
}
