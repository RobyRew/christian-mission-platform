/**
 * Who can grant which role, as code (docs/plan/03-data-and-permissions.md §4, docs/slices/P0-02b.md). The
 * table speaks of the roles that are granted; the automatic ones follow something else and are never
 * granted by hand. Delegation and roles a System Admin adds have rules of their own, which arrive with the
 * screens that use them.
 */
import { type Actor } from './authorize.ts';
import { isRoleKey, type RoleKey, ROLES } from './catalogue.ts';
import { isId, isWholeScope, sameScope, type Scope, type ScopeType } from './scopes.ts';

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
 * Whether the actor may grant `role` in `scope` to the person `to`. What comes from a request is read
 * before it is believed: the role is one of the catalogue, the person an id as the database writes one (so
 * that the same person in another spelling is not someone else), the scope whole.
 */
export function mayGrant(
  actor: Actor,
  request: { role: string; scope: Scope; to: string },
): GrantDecision {
  if (!isRoleKey(request.role)) return { allowed: false, reason: 'unknown-role' };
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
