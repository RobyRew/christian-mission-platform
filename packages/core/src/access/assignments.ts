/**
 * The rules of granting a role, changing its end and revoking it (docs/slices/P1-02.md,
 * docs/plan/03-data-and-permissions.md §4). Who may grant what is `mayGrant`; this adds what a grant, a
 * change and a revocation have to hold beside it: a scope the table can store, an end that lies ahead, no
 * second assignment of the same role in the same scope, nobody acting on their own assignment, and one
 * System Admin always left standing.
 *
 * Pure: no database and no clock. The caller reads the rows under one lock and passes the moment of its
 * transaction, so that two changes made at once see each other's result.
 */
import { type Actor } from './authorize.ts';
import { type DefinedRole, type GrantRefusal, mayGrant } from './grants.ts';
import { sameScope, type Scope, type ScopeType } from './scopes.ts';

/** The permission of the roles screen: grant, change and revoke, and see the assignments in reach. */
export const GRANT_PERMISSION = 'roles.assign';

/**
 * The kinds of scope `role_assignment` has a column for (P-52). A grant in another kind is refused before
 * the database: the slice that creates the table of a team adds its column and its kind here. A region's
 * came with the season engine (docs/slices/P1-01.md, decision 4).
 */
export const STORED_SCOPE_TYPES: readonly ScopeType[] = ['org', 'season', 'region'];

/** An assignment as these rules read it. */
export interface AssignmentFacts {
  id: string;
  person: string;
  role: string;
  scope: Scope;
  startsAt: Date;
  endsAt: Date | null;
  revokedAt: Date | null;
  /** False while a staff role waits for the person's second factor. */
  active: boolean;
}

/**
 * - `scope-not-stored`: the role is held in a kind of scope the table has no column for yet.
 * - `already-held`: the person holds, or waits for, this role in this scope.
 * - `end`: the end is not after the moment of the change, or not after the start.
 * - `not-found`: no such assignment within the actor's reach.
 * - `revoked`: the assignment was revoked; a revoked assignment does not change.
 * - `ended`: the assignment has ended; its history stays as it is, and a new grant is a new assignment.
 * - `last-system-admin`: the change would leave no System Admin standing without an end.
 * - `person-unknown`: the person has no row; an account that never signed in is no person yet.
 */
export type AssignmentRefusal =
  | GrantRefusal
  | 'scope-not-stored'
  | 'already-held'
  | 'end'
  | 'not-found'
  | 'revoked'
  | 'ended'
  | 'last-system-admin'
  | 'person-unknown';

export type AssignmentDecision = { allowed: true } | { allowed: false; reason: AssignmentRefusal };

const ALLOWED: AssignmentDecision = { allowed: true };

function refused(reason: AssignmentRefusal): AssignmentDecision {
  return { allowed: false, reason };
}

/** The moment as a number, or a fault: a decision cannot be made at a moment that cannot be read. */
function momentOf(now: Date): number {
  const moment = now.getTime();
  if (Number.isNaN(moment)) throw new TypeError('The moment of a decision cannot be read');
  return moment;
}

/** Whether the assignment has ended at the moment. An end that cannot be read counts as ended. */
function hasEnded(row: AssignmentFacts, moment: number): boolean {
  if (row.endsAt === null) return false;
  const ends = row.endsAt.getTime();
  return Number.isNaN(ends) || ends <= moment;
}

/**
 * Whether the assignment gives its role at the moment, as `actorFrom` reads a row: active, not revoked,
 * begun and not ended. A moment that cannot be read, of the row or the one asked about, gives false.
 */
export function standing(row: AssignmentFacts, now: Date): boolean {
  const moment = now.getTime();
  if (Number.isNaN(moment) || !row.active || row.revokedAt !== null) return false;
  const begins = row.startsAt.getTime();
  if (Number.isNaN(begins) || begins > moment) return false;
  return !hasEnded(row, moment);
}

/** Whether the assignment waits for its person's second factor: inactive, not revoked, not ended. */
export function waiting(row: AssignmentFacts, now: Date): boolean {
  const moment = now.getTime();
  if (Number.isNaN(moment) || row.active || row.revokedAt !== null) return false;
  return !hasEnded(row, moment);
}

/**
 * Whether a new assignment is stored active. A staff role given to an account without a second factor
 * waits (03 §4); any other is active at once.
 */
export function initialActive(role: { staff: boolean }, secondFactor: boolean): boolean {
  return !role.staff || secondFactor;
}

/**
 * Whether the actor may grant `role` in `scope` to the person `to`, until `endsAt` or without an end.
 * `held` is what the person holds of that role in that scope; other rows are passed over. Throws when
 * `now` cannot be read: that is a fault of the caller, not a refusal.
 */
export function checkGrant(
  actor: Actor,
  request: { role: string; scope: Scope; to: string; endsAt: Date | null },
  held: readonly AssignmentFacts[],
  now: Date,
  defined?: DefinedRole,
): AssignmentDecision {
  const moment = momentOf(now);
  const table = mayGrant(actor, request, defined);
  if (!table.allowed) return table;
  if (!STORED_SCOPE_TYPES.includes(request.scope.type)) return refused('scope-not-stored');
  // A grant starts now, so an end at or before now is one that never held.
  if (request.endsAt !== null && !(request.endsAt.getTime() > moment)) return refused('end');
  const holds = held.some(
    (row) =>
      row.person === request.to &&
      row.role === request.role &&
      sameScope(row.scope, request.scope) &&
      (standing(row, now) || waiting(row, now)),
  );
  return holds ? refused('already-held') : ALLOWED;
}

/**
 * Whether the actor may change or revoke the assignment: whoever may grant it, as it stands. So nobody
 * changes their own (a System Admin's own System Admin assignment included), nobody touches an automatic
 * role by hand, and a granter reaches no further in revoking than in granting.
 */
export function mayChange(
  actor: Actor,
  row: AssignmentFacts,
  defined?: DefinedRole,
): AssignmentDecision {
  if (row.revokedAt !== null) return refused('revoked');
  return mayGrant(actor, { role: row.role, scope: row.scope, to: row.person }, defined);
}

/** A System Admin assignment that stands and has no end: the kind of which one must always remain. */
function holdsTheSystem(row: AssignmentFacts, now: Date): boolean {
  return row.role === 'system_admin' && row.endsAt === null && standing(row, now);
}

/** Whether another assignment than `row` keeps a System Admin standing without an end. */
function anotherHoldsTheSystem(
  row: AssignmentFacts,
  systemAdmins: readonly AssignmentFacts[],
  now: Date,
): boolean {
  return systemAdmins.some((other) => other.id !== row.id && holdsTheSystem(other, now));
}

/**
 * Whether the actor may revoke the assignment. `systemAdmins` is every System Admin assignment, read
 * under the lock of the change; it is looked at only when `row` is one of them.
 */
export function checkRevoke(
  actor: Actor,
  row: AssignmentFacts,
  systemAdmins: readonly AssignmentFacts[],
  now: Date,
  defined?: DefinedRole,
): AssignmentDecision {
  const moment = momentOf(now);
  const change = mayChange(actor, row, defined);
  if (!change.allowed) return change;
  if (hasEnded(row, moment)) return refused('ended');
  if (holdsTheSystem(row, now) && !anotherHoldsTheSystem(row, systemAdmins, now)) {
    return refused('last-system-admin');
  }
  return ALLOWED;
}

/**
 * Whether the actor may give the assignment the end `endsAt`, or none. Lengthening an assignment and
 * taking its end away are never refused for the System Admin's sake: only giving an end to the last one
 * that has none is.
 */
export function checkChangeEnd(
  actor: Actor,
  row: AssignmentFacts,
  endsAt: Date | null,
  systemAdmins: readonly AssignmentFacts[],
  now: Date,
  defined?: DefinedRole,
): AssignmentDecision {
  const moment = momentOf(now);
  const change = mayChange(actor, row, defined);
  if (!change.allowed) return change;
  if (hasEnded(row, moment)) return refused('ended');
  if (endsAt !== null) {
    const ends = endsAt.getTime();
    if (!(ends > moment) || !(ends > row.startsAt.getTime())) return refused('end');
    if (holdsTheSystem(row, now) && !anotherHoldsTheSystem(row, systemAdmins, now)) {
      return refused('last-system-admin');
    }
  }
  return ALLOWED;
}
