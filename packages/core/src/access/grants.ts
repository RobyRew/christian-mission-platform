/**
 * Who can grant which role, as code (docs/plan/03-data-and-permissions.md §4, docs/slices/P0-02b.md). The
 * table speaks of the roles that are granted; the automatic ones follow something else and are never
 * granted by hand. Roles a System Admin adds are granted by the rule of `mayGrantAdded`, and delegation has
 * rules of its own (delegation.ts; docs/slices/P2-11.md).
 */
import { type Actor, authorize, isPlain } from './authorize.ts';
import { isRoleKey, type RoleKey, ROLES } from './catalogue.ts';
import {
  isId,
  isWholeScope,
  sameScope,
  type Scope,
  type ScopeType,
  type Target,
} from './scopes.ts';

interface GrantRule {
  /** The role that grants, and the kind of scope it is held in. */
  granter: RoleKey;
  held: ScopeType;
  /** The roles it grants, each in the kinds of scope named; `same` means the granter's own scope only. */
  grants: Partial<Record<RoleKey, readonly ScopeType[] | 'same'>>;
}

export const GRANT_TABLE: readonly GrantRule[] = [
  {
    granter: 'system_admin',
    held: 'org',
    grants: {
      system_admin: ['org'],
      director: ['org'],
      coordinator: ['org', 'season'],
      treasurer: ['org', 'season'],
      regional_coordinator: ['region'],
      editor: ['org'],
    },
  },
  {
    granter: 'director',
    held: 'org',
    grants: {
      coordinator: ['org', 'season'],
      treasurer: ['org', 'season'],
      regional_coordinator: ['region'],
      editor: ['org'],
    },
  },
  {
    // "Coordinator of one season, Treasurer, Regional Coordinator, Editor."
    granter: 'coordinator',
    held: 'org',
    grants: {
      coordinator: ['season'],
      treasurer: ['org', 'season'],
      regional_coordinator: ['region'],
      editor: ['org'],
    },
  },
  {
    // "Treasurer for that season."
    granter: 'coordinator',
    held: 'season',
    grants: { treasurer: 'same' },
  },
];

/**
 * - `unknown-role`: the role is none of the catalogue.
 * - `person`: the person to grant to is named by no id.
 * - `automatic`: the role follows something else and is never granted by hand.
 * - `self`: nobody grants a role to themselves.
 * - `scope`: the role is not held in a scope of that kind, or the scope is not whole.
 * - `not-in-table`: no role of the actor grants this role in this scope.
 * - `second-factor`: a role of the actor would, and the session has no second factor.
 */
export type GrantRefusal =
  'unknown-role' | 'person' | 'automatic' | 'self' | 'scope' | 'not-in-table' | 'second-factor';

export type GrantDecision = { allowed: true } | { allowed: false; reason: GrantRefusal };

/**
 * A role as the tables hold it, for a role a System Admin added (docs/slices/P2-11.md, choices 6 and 11):
 * whether it came with the platform or follows something else, whether it is staff, the kinds of scope it
 * is held in and what it gives.
 */
export interface DefinedRole {
  key: string;
  system: boolean;
  automatic: boolean;
  staff: boolean;
  scopes: readonly string[];
  grants: readonly { permission: string; conditions: readonly string[] }[];
}

/** What lies in a scope, as a target of `authorize`. */
export function targetOfScope(scope: Scope): Target {
  switch (scope.type) {
    case 'org':
      return {};
    case 'season':
      return { season: scope.id };
    case 'region':
      return { region: scope.id };
    case 'team':
      return { team: scope.id, season: scope.season };
  }
}

/** The permission of the roles screen, without which nobody grants anything (docs/slices/P1-02.md). */
const ASSIGN = 'roles.assign';

/**
 * Whether the actor, as they are, may grant the added role in the scope: they hold `roles.assign` there
 * plainly, and every permission of the role there, by a way whose conditions the role's grant carries too
 * (03 §4: "only by someone who holds every permission in it, in that scope").
 */
function holdsAll(actor: Actor, role: DefinedRole, scope: Scope): boolean {
  const target = targetOfScope(scope);
  if (!isPlain(authorize(actor, ASSIGN, target))) return false;
  return role.grants.every((grant) => {
    const decision = authorize(actor, grant.permission, target);
    return (
      decision.allowed &&
      decision.alternatives.some((way) =>
        way.conditions.every((condition) => grant.conditions.includes(condition)),
      )
    );
  });
}

/** `mayGrant` for a role a System Admin added (choice 11). */
function mayGrantAdded(
  actor: Actor,
  request: { role: string; scope: Scope; to: string },
  role: DefinedRole,
): GrantDecision {
  if (!isId(request.to) || !isId(actor.person)) return { allowed: false, reason: 'person' };
  if (role.automatic) return { allowed: false, reason: 'automatic' };
  if (request.to === actor.person) return { allowed: false, reason: 'self' };
  if (!isWholeScope(request.scope) || !role.scopes.includes(request.scope.type)) {
    return { allowed: false, reason: 'scope' };
  }
  if (holdsAll(actor, role, request.scope)) return { allowed: true };
  // Every role that grants is a staff role: without a second factor, say whether one would have.
  if (!actor.secondFactor && holdsAll({ ...actor, secondFactor: true }, role, request.scope)) {
    return { allowed: false, reason: 'second-factor' };
  }
  return { allowed: false, reason: 'not-in-table' };
}

/**
 * Whether the actor may grant `role` in `scope` to the person `to`. What comes from a request is read
 * before it is believed: the role is one of the catalogue, the person an id as the database writes one (so
 * that the same person in another spelling is not someone else), the scope whole. A role outside the
 * catalogue is granted only when `defined` is that role as the tables hold it, one a System Admin added.
 */
export function mayGrant(
  actor: Actor,
  request: { role: string; scope: Scope; to: string },
  defined?: DefinedRole,
): GrantDecision {
  if (!isRoleKey(request.role)) {
    if (defined?.key !== request.role || defined.system) {
      return { allowed: false, reason: 'unknown-role' };
    }
    return mayGrantAdded(actor, request, defined);
  }
  if (!isId(request.to) || !isId(actor.person)) return { allowed: false, reason: 'person' };
  const role = ROLES[request.role];
  if (role.automatic) return { allowed: false, reason: 'automatic' };
  if (request.to === actor.person) return { allowed: false, reason: 'self' };
  if (
    !isWholeScope(request.scope) ||
    !(role.scopes as readonly ScopeType[]).includes(request.scope.type)
  ) {
    return { allowed: false, reason: 'scope' };
  }
  let shutOut = false;
  for (const assignment of actor.assignments) {
    // A delegation of one permission is not its role: by the table it grants nothing. Read as its role, a
    // Coordinator of one season holding any delegation of an organisation Coordinator granted and revoked
    // Coordinator of that season (hardening review H1, P2-11).
    if (assignment.delegated !== undefined) continue;
    for (const rule of GRANT_TABLE) {
      if (rule.granter !== assignment.role || rule.held !== assignment.scope.type) continue;
      const where = rule.grants[request.role];
      if (where === undefined) continue;
      const reaches =
        where === 'same'
          ? sameScope(assignment.scope, request.scope)
          : where.includes(request.scope.type);
      if (!reaches) continue;
      // Every role that grants is a staff role.
      if (!actor.secondFactor) {
        shutOut = true;
        continue;
      }
      return { allowed: true };
    }
  }
  return { allowed: false, reason: shutOut ? 'second-factor' : 'not-in-table' };
}
