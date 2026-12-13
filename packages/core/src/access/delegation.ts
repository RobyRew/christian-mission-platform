/**
 * The rules of delegation (docs/slices/P2-11.md, choices 1 to 5; docs/plan/03-data-and-permissions.md §4):
 * a Coordinator, a Treasurer or a Regional Coordinator passes their role, or one permission of it, to
 * another person, in the scope of the assignment it comes from, from now or later, until a moment no later
 * than that assignment's end. A delegation is never delegated again, and only its delegator revokes it here
 * (a granter of the role revokes it on the roles screen, by `checkRevoke`).
 *
 * Pure: no database and no clock. The caller reads the rows under the lock of every change of assignments
 * and passes the moment of its transaction. The database holds the same (migrations/0042).
 */
import { type AssignmentFacts, standing } from './assignments.ts';
import { type Actor } from './authorize.ts';
import { isId, sameScope } from './scopes.ts';

/** The roles whose holders delegate (03 §4). System Admin and Director are granted, never delegated. */
export const DELEGATING_ROLES = ['coordinator', 'treasurer', 'regional_coordinator'] as const;

export function isDelegatingRole(role: string): boolean {
  return (DELEGATING_ROLES as readonly string[]).includes(role);
}

/** An assignment with what makes it a delegation: its source, its one permission and its delegator. */
export interface DelegationFacts extends AssignmentFacts {
  /** The assignment it was delegated from; nothing for a grant. */
  delegatedFrom: string | null;
  /** The one permission of its role it gives; nothing for the whole role. */
  permission: string | null;
  grantedBy: string | null;
}

/**
 * - `not-yours`: the source is not the actor's assignment, or the delegation was not made by the actor.
 * - `not-delegated`: the role of the source is not one that is delegated.
 * - `delegation`: the source is a delegation itself; it is not delegated again.
 * - `not-standing`: the source does not give its role now.
 * - `person`: the person delegated to is named by no id.
 * - `self`: nobody delegates to themselves.
 * - `permission`: the permission is none the role gives.
 * - `start`: the start lies before the moment of the delegation.
 * - `end`: the end is not after the start, or after the end of the source.
 * - `already-held`: the person holds, waits for or will hold the role, or that permission of it, there.
 * - `second-factor`: the role that delegates is a staff role and the session has no second factor.
 * - `not-found`: no such delegation the actor made.
 * - `revoked`: the delegation was revoked.
 * - `ended`: the delegation has ended.
 */
export type DelegationRefusal =
  | 'not-yours'
  | 'not-delegated'
  | 'delegation'
  | 'not-standing'
  | 'person'
  | 'self'
  | 'permission'
  | 'start'
  | 'end'
  | 'already-held'
  | 'second-factor'
  | 'not-found'
  | 'revoked'
  | 'ended';

export type DelegationDecision =
  | { allowed: true; startsAt: Date; endsAt: Date | null }
  | { allowed: false; reason: DelegationRefusal };

/** What a delegator asks: to whom, the whole role or one permission, from when, until when. */
export interface DelegationRequest {
  to: string;
  permission: string | null;
  /** Nothing for now. */
  startsAt: Date | null;
  /** Nothing for as long as the source lasts. */
  endsAt: Date | null;
}

function refused(reason: DelegationRefusal): { allowed: false; reason: DelegationRefusal } {
  return { allowed: false, reason };
}

function momentOf(now: Date): number {
  const moment = now.getTime();
  if (Number.isNaN(moment)) throw new TypeError('The moment of a decision cannot be read');
  return moment;
}

/** Whether the row is not revoked and has not ended: it stands, waits, or begins later. */
function live(row: AssignmentFacts, moment: number): boolean {
  if (row.revokedAt !== null) return false;
  if (row.endsAt === null) return true;
  const ends = row.endsAt.getTime();
  return !Number.isNaN(ends) && ends > moment;
}

/** Whether a source may be delegated from by the actor at the moment, before what is asked is read. */
export function maySource(actor: Actor, source: DelegationFacts, now: Date): DelegationDecision {
  momentOf(now);
  if (source.person !== actor.person) return refused('not-yours');
  if (!isDelegatingRole(source.role)) return refused('not-delegated');
  if (source.delegatedFrom !== null || source.permission !== null) return refused('delegation');
  if (!standing(source, now)) return refused('not-standing');
  // Every role that delegates is a staff role.
  if (!actor.secondFactor) return refused('second-factor');
  return { allowed: true, startsAt: now, endsAt: source.endsAt };
}

/**
 * Whether the actor may delegate from `source` what `request` asks. `rolePermissions` is what the role of
 * the source gives, as the tables hold it; `held` is what the person asked for holds of that role in that
 * scope. The answer gives the start and the end the delegation is stored with: "for good" takes the
 * source's end (choice 3). Throws when `now` cannot be read.
 */
export function checkDelegate(
  actor: Actor,
  source: DelegationFacts,
  request: DelegationRequest,
  rolePermissions: readonly string[],
  held: readonly DelegationFacts[],
  now: Date,
): DelegationDecision {
  const moment = momentOf(now);
  const from = maySource(actor, source, now);
  if (!from.allowed) return from;
  if (!isId(request.to)) return refused('person');
  if (request.to === actor.person) return refused('self');
  if (request.permission !== null && !rolePermissions.includes(request.permission)) {
    return refused('permission');
  }
  const startsAt = request.startsAt ?? now;
  if (Number.isNaN(startsAt.getTime()) || startsAt.getTime() < moment) return refused('start');
  const endsAt = request.endsAt ?? source.endsAt;
  if (endsAt !== null) {
    const ends = endsAt.getTime();
    if (Number.isNaN(ends) || !(ends > startsAt.getTime())) return refused('end');
    if (source.endsAt !== null && ends > source.endsAt.getTime()) return refused('end');
  }
  const holds = held.some(
    (row) =>
      row.person === request.to &&
      row.role === source.role &&
      sameScope(row.scope, source.scope) &&
      live(row, moment) &&
      (row.permission === null || row.permission === request.permission),
  );
  if (holds) return refused('already-held');
  return { allowed: true, startsAt, endsAt };
}

/** Whether the actor may revoke the delegation `row` as its delegator. */
export function checkRevokeDelegation(
  actor: Actor,
  row: DelegationFacts,
  now: Date,
): { allowed: true } | { allowed: false; reason: DelegationRefusal } {
  const moment = momentOf(now);
  if (row.delegatedFrom === null || row.grantedBy !== actor.person) return refused('not-found');
  if (row.revokedAt !== null) return refused('revoked');
  if (!live(row, moment)) return refused('ended');
  return { allowed: true };
}
