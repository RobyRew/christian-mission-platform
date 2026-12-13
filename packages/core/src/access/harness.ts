/**
 * What the tests of access are written with (docs/slices/P0-02b.md): a person for each role, in the scope the
 * role is held in, with the people a test of access needs beside them, and the answer the plan's matrix
 * gives for each. A slice that adds a route adds it to the route matrix test with these.
 *
 * `expectedAccess` reads the matrix cell by cell and knows nothing of `authorize`: a test that compares the
 * two compares two readings of the plan.
 */
import { type Actor, type Assignment } from './authorize.ts';
import {
  type Condition,
  type PermissionKey,
  PERMISSIONS,
  type RoleKey,
  ROLES,
} from './catalogue.ts';
import { type Cell, MATRIX, ROLE_GRANTS } from './matrix.ts';
import { type Scope, type Target } from './scopes.ts';

/** Invented ids of the scopes the personas live in. Team A is a team of season A. */
export const PLACES = {
  seasonA: '5ca1e000-0000-4000-8000-00000000000a',
  seasonB: '5ca1e000-0000-4000-8000-00000000000b',
  regionA: '5ca1e000-0000-4000-8000-0000000000a1',
  regionB: '5ca1e000-0000-4000-8000-0000000000b1',
  teamA: '5ca1e000-0000-4000-8000-0000000000a2',
  teamB: '5ca1e000-0000-4000-8000-0000000000b2',
} as const;

/** Something in season A, region A and team A; and the same in the B places. */
export const TARGET_A: Target = {
  season: PLACES.seasonA,
  region: PLACES.regionA,
  team: PLACES.teamA,
};
export const TARGET_B: Target = {
  season: PLACES.seasonB,
  region: PLACES.regionB,
  team: PLACES.teamB,
};

export interface Persona {
  /** A name a test title can carry. */
  name: string;
  /** An invented id of the person; a visitor has none. */
  person: string | undefined;
  /** The one role the persona holds; none for a visitor and for an account without a role. */
  role: RoleKey | undefined;
  scope: Scope | undefined;
  secondFactor: boolean;
}

function persona(
  index: number,
  name: string,
  role: RoleKey | undefined,
  scope: Scope | undefined,
  secondFactor = true,
): Persona {
  const person = `5ca1e001-0000-4000-8000-${String(index).padStart(12, '0')}`;
  return { name, person, role, scope, secondFactor };
}

const ORG: Scope = { type: 'org' };
const SEASON_A: Scope = { type: 'season', id: PLACES.seasonA };
const SEASON_B: Scope = { type: 'season', id: PLACES.seasonB };
const REGION_A: Scope = { type: 'region', id: PLACES.regionA };
const TEAM_A: Scope = { type: 'team', id: PLACES.teamA, season: PLACES.seasonA };

/**
 * Everyone a test of access calls a route as: nobody, an account without a role, each role in a scope it
 * is held in, a role held elsewhere, and a staff role in a session without a second factor.
 */
export const PERSONAS: readonly Persona[] = [
  { name: 'visitor', person: undefined, role: undefined, scope: undefined, secondFactor: false },
  persona(1, 'account without a role', undefined, undefined, false),
  persona(2, 'system admin', 'system_admin', ORG),
  persona(3, 'director', 'director', ORG),
  persona(4, 'coordinator of the organisation', 'coordinator', ORG),
  persona(5, 'coordinator of season A', 'coordinator', SEASON_A),
  persona(6, 'coordinator of season B', 'coordinator', SEASON_B),
  persona(7, 'treasurer of the organisation', 'treasurer', ORG),
  persona(8, 'treasurer of season A', 'treasurer', SEASON_A),
  persona(9, 'regional coordinator of region A', 'regional_coordinator', REGION_A),
  persona(10, 'editor', 'editor', ORG),
  persona(11, 'team leader of team A', 'team_leader', TEAM_A),
  persona(12, 'assistant leader of team A', 'assistant_leader', TEAM_A, false),
  persona(13, 'missionary of season A', 'missionary', SEASON_A, false),
  persona(14, 'alumni of season B', 'alumni', SEASON_B, false),
  persona(15, 'applicant of season A', 'applicant', SEASON_A, false),
  persona(16, 'coordinator without a second factor', 'coordinator', ORG, false),
  persona(17, 'team leader without a second factor', 'team_leader', TEAM_A, false),
];

/** The actor a persona is; nothing for the visitor, who has no session. */
export function actorOf(who: Persona): Actor | undefined {
  if (who.person === undefined) return undefined;
  const assignments: Assignment[] = [];
  if (who.role !== undefined && who.scope !== undefined) {
    assignments.push({
      role: who.role,
      staff: ROLES[who.role].staff,
      scope: who.scope,
      grants: ROLE_GRANTS[who.role],
    });
  }
  return { person: who.person, secondFactor: who.secondFactor, assignments };
}

/** The cell of the plan's matrix for a persona and the row a permission belongs to; nothing where it says no. */
export function cellOf(who: Persona, permission: PermissionKey): Cell | undefined {
  if (who.role === undefined) return undefined;
  return MATRIX.find((each) => each.n === PERMISSIONS[permission].row)?.cells[who.role];
}

/** What the plan's matrix says: no, or yes under these conditions (none: a plain yes). */
export type Expectation = { allowed: false } | { allowed: true; conditions: readonly Condition[] };

const NO: Expectation = { allowed: false };

/**
 * What the plan's matrix says of a persona, a permission and a target: whether the persona holds the
 * permission there, and under which conditions. A test of a route takes its expected status from it: a
 * plain yes is the route's answer, a yes under conditions is the route's answer once the conditions are
 * true and a refusal while they are not. What a person has as their own, or as a member of a team, is no
 * permission and gives a no here: `cellOf` says which it is, for the test of a route that serves it.
 */
export function expectedAccess(
  who: Persona,
  permission: PermissionKey,
  target: Target,
): Expectation {
  const cell = cellOf(who, permission);
  if (who.role === undefined || who.scope === undefined) return NO;
  if (cell?.via !== 'grant' || !cell.permissions.includes(permission)) return NO;
  if (ROLES[who.role].staff && !who.secondFactor) return NO;
  const { scope } = who;
  let reached: boolean;
  if (cell.reach === 'org' || scope.type === 'org') {
    reached = true;
  } else if (scope.type === 'team') {
    reached = cell.reach === 'season' ? target.season === scope.season : target.team === scope.id;
  } else if (scope.type === 'season') {
    reached = target.season === scope.id;
  } else {
    reached = target.region === scope.id;
  }
  return reached ? { allowed: true, conditions: cell.conditions } : NO;
}

/**
 * What the plan's matrix says of a persona and a permission in the persona's own scope: for a route whose
 * guard asks for the permission anywhere (docs/slices/P1-13.md, decision 3).
 */
export function expectedAnywhere(who: Persona, permission: PermissionKey): Expectation {
  const cell = cellOf(who, permission);
  if (who.role === undefined || who.scope === undefined) return NO;
  if (cell?.via !== 'grant' || !cell.permissions.includes(permission)) return NO;
  if (ROLES[who.role].staff && !who.secondFactor) return NO;
  return { allowed: true, conditions: cell.conditions };
}
