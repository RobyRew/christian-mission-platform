/**
 * Where a role is held and what an action is done to (docs/slices/P0-02b.md,
 * docs/plan/03-data-and-permissions.md §4).
 */

/** The organisation, one season, one region, or one team of a season. */
export const SCOPE_TYPES = ['org', 'season', 'region', 'team'] as const;

export type ScopeType = (typeof SCOPE_TYPES)[number];

export function isScopeType(value: string): value is ScopeType {
  return (SCOPE_TYPES as readonly string[]).includes(value);
}

/** The scope of one role assignment. A team is a team of one season, and its scope says which. */
export type Scope =
  | { type: 'org' }
  | { type: 'season' | 'region'; id: string }
  | { type: 'team'; id: string; season: string };

/** An id as the database writes one: a UUID in lower case. Ids are compared as written. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}

/**
 * An id in the one spelling ids are compared in, or nothing for a text that is no id. The database takes a
 * UUID in capitals for the same one; whoever takes an id from a request passes it through here first.
 */
export function normalId(value: string): string | undefined {
  const lower = value.toLowerCase();
  return ID.test(lower) ? lower : undefined;
}

/**
 * What an action is done to, named by the scopes it lies in: an application lies in a season and in the
 * region of its person, a task in a team. A target with no scope is the organisation itself: creating a
 * season, the roles screen.
 */
export interface Target {
  season?: string | undefined;
  region?: string | undefined;
  team?: string | undefined;
}

/** The organisation itself. */
export const ORGANISATION: Target = {};

/**
 * How far a permission reaches from the scope its role is held in:
 *
 * - `scope`: what lies in that scope.
 * - `season`: for a role held in a team, the whole season the team is of. A Team Leader uses the portal and
 *   the chat of the season, not of the team alone.
 * - `org`: everything. A Regional Coordinator reads the rules of any season; a message of the contact inbox
 *   lies in no region.
 */
export const REACHES = ['scope', 'season', 'org'] as const;

export type Reach = (typeof REACHES)[number];

/**
 * Whether a role held in `scope` reaches `target`. The organisation reaches everything. A season, a region
 * or a team reaches what names it: a role in a season says nothing about a target that names no season.
 */
export function covers(scope: Scope, target: Target): boolean {
  switch (scope.type) {
    case 'org':
      return true;
    case 'season':
      return target.season !== undefined && target.season === scope.id;
    case 'region':
      return target.region !== undefined && target.region === scope.id;
    case 'team':
      return target.team !== undefined && target.team === scope.id;
  }
}

/** Whether a permission with this reach, held in `scope`, reaches `target`. */
export function reaches(scope: Scope, reach: Reach, target: Target): boolean {
  if (reach === 'org') return true;
  if (reach === 'season' && scope.type === 'team') {
    return target.season !== undefined && target.season === scope.season;
  }
  return covers(scope, target);
}

export function sameScope(one: Scope, other: Scope): boolean {
  if (one.type === 'org' || other.type === 'org') return one.type === other.type;
  return one.type === other.type && one.id === other.id;
}

/**
 * Whether a scope is whole: of a known kind, the organisation with no id, anything else with the id of its
 * season, region or team, and a team with the id of its season too. A scope that came from outside the
 * code (a row, a request) is asked this before it is used.
 */
export function isWholeScope(scope: unknown): scope is Scope {
  if (typeof scope !== 'object' || scope === null) return false;
  const { type, id, season } = scope as { type?: unknown; id?: unknown; season?: unknown };
  if (type === 'org') return id === undefined && season === undefined;
  if (type === 'season' || type === 'region') return isId(id) && season === undefined;
  if (type === 'team') return isId(id) && isId(season);
  return false;
}
