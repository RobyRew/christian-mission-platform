/**
 * The rules of the role editor (ADM-02; docs/slices/P2-11.md, choices 6 to 10;
 * docs/plan/03-data-and-permissions.md §4): a System Admin changes which permissions a role holds and adds
 * roles. The System Admin's own set is fixed (invariant 3); a permission given to a role the table of who
 * grants what names is held by every role that grants it; an added role is a staff role of the
 * organisation, a season or a region.
 *
 * Pure: no database and no clock. The caller reads the roles as the tables hold them, under the lock of
 * every change of assignments.
 */
import { type AssignmentFacts, standing, waiting } from './assignments.ts';
import { type Actor, authorize, isPlain } from './authorize.ts';
import {
  isPermissionKey,
  isRoleKey,
  opensSensitiveData,
  type PermissionKey,
  type RoleKey,
} from './catalogue.ts';
import { type DefinedRole, GRANT_TABLE, mayGrant } from './grants.ts';
import { ORGANISATION, type ScopeType } from './scopes.ts';

/** The permission of the role editor. */
export const DEFINE_PERMISSION = 'roles.define';

/** The role whose permissions never change (invariant 3). */
export const FIXED_ROLE = 'system_admin';

/** The kinds of scope an added role may be held in (choice 6). */
export const ADDED_ROLE_SCOPES: readonly ScopeType[] = ['org', 'season', 'region'];

/** The longest name of a role, as the table checks it. */
export const ROLE_NAME_MAX = 100;

/** A permission a role holds, as the tables hold it. */
export interface RoleGrant {
  permission: string;
  conditions: readonly string[];
  reach: string;
}

/** A role as the tables hold it, with its kinds of scope and what it gives. */
export interface RoleDefinition extends DefinedRole {
  name: string;
  grants: readonly RoleGrant[];
}

/**
 * - `no-permission`: the actor does not hold `roles.define` for the organisation.
 * - `second-factor`: they would, and the session has no second factor.
 * - `unknown-role`: no role has this key.
 * - `fixed`: the System Admin's permissions do not change.
 * - `unknown-permission`: a permission none of the catalogue.
 * - `beyond-granter`: a role that grants this one does not hold a permission given to it, or holds it only
 *   under a condition the addition lacks.
 * - `granted-holds`: a role this one grants still holds a permission taken from it.
 * - `counts-alone`: the counts of applications without the list of them.
 * - `name`: the name is empty, too long or holds a control character.
 * - `key`: the name gives no key a role can have.
 * - `taken`: a role already has that key.
 * - `scopes`: no kind of scope, or one an added role is not held in.
 */
export type DefinitionRefusal =
  | 'no-permission'
  | 'second-factor'
  | 'unknown-role'
  | 'fixed'
  | 'unknown-permission'
  | 'beyond-granter'
  | 'granted-holds'
  | 'counts-alone'
  | 'name'
  | 'key'
  | 'taken'
  | 'scopes';

interface Refused {
  allowed: false;
  reason: DefinitionRefusal;
  granter?: string;
}

function refused(reason: DefinitionRefusal, granter?: string): Refused {
  return granter === undefined ? { allowed: false, reason } : { allowed: false, reason, granter };
}

/** Whether the actor may use the editor: `roles.define` for the organisation, plainly. */
export function mayDefine(actor: Actor): { allowed: true } | Refused {
  const decision = authorize(actor, DEFINE_PERMISSION, ORGANISATION);
  if (isPlain(decision)) return { allowed: true };
  if (!decision.allowed) {
    return refused(decision.reason === 'second-factor' ? 'second-factor' : 'no-permission');
  }
  return refused('no-permission');
}

/**
 * The grant a permission given to a role is stored with (choice 8): reaching the role's scope, with no
 * condition, unless it opens sensitive data, which asks the reason step.
 */
export function grantOfAdded(permission: string): RoleGrant {
  const sensitive = isPermissionKey(permission) && opensSensitiveData(permission);
  return { permission, conditions: sensitive ? ['reason'] : [], reach: 'scope' };
}

/**
 * What counts people, and what lists them. A count over two or three applications says of each of them what the list says,
 * to somebody who knows them, so nobody is given the counts without the list (docs/slices/P1-24.md, 2.3, rule 10).
 */
const COUNTS: PermissionKey = 'statistics.people';
const LISTS: PermissionKey = 'applications.read';

/** The roles that grant `role` by the table of who grants what (P-107). */
export function grantersOf(role: string): RoleKey[] {
  const granters = new Set<RoleKey>();
  for (const rule of GRANT_TABLE) {
    if (isRoleKey(role) && rule.grants[role] !== undefined) granters.add(rule.granter);
  }
  return [...granters];
}

/**
 * Whether the actor may give `role` exactly the permissions `next`. The answer lists the grants to add, as
 * `grantOfAdded` makes them, and the permissions to take away; kept ones keep their conditions and reach.
 * A permission added to a role the table grants is refused unless each role that grants it holds it by a
 * way with no condition the addition lacks (choice 9), the granter named; a permission taken from a role
 * is refused while a role it grants still holds it, that role named. A set that counts applications and does not list them
 * is refused.
 */
export function checkPermissionsEdit(
  actor: Actor,
  role: RoleDefinition | undefined,
  next: readonly string[],
  roles: ReadonlyMap<string, RoleDefinition>,
): { allowed: true; added: RoleGrant[]; removed: string[] } | Refused {
  const may = mayDefine(actor);
  if (!may.allowed) return may;
  if (role === undefined) return refused('unknown-role');
  if (role.key === FIXED_ROLE) return refused('fixed');
  if (!next.every((permission) => isPermissionKey(permission))) {
    return refused('unknown-permission');
  }
  const wanted = new Set<string>(next);
  if (wanted.has(COUNTS) && !wanted.has(LISTS)) return refused('counts-alone');
  const current = new Set(role.grants.map((grant) => grant.permission));
  const added = [...wanted].filter((permission) => !current.has(permission)).sort();
  const removed = [...current].filter((permission) => !wanted.has(permission)).sort();
  const grants = added.map(grantOfAdded);
  for (const granter of grantersOf(role.key)) {
    // The System Admin holds every permission; its role is not read as an edit could leave it.
    if (granter === FIXED_ROLE) continue;
    const held = roles.get(granter)?.grants ?? [];
    // A granter holds an added permission only by a way whose conditions the addition carries too: one
    // that holds it only under a condition would otherwise hand it on without that condition.
    if (grants.some((grant) => !held.some((way) => covers(way, grant))))
      return refused('beyond-granter', granter);
  }
  // Taking a permission from a role that grants others leaves it granting what it no longer holds.
  for (const granted of grantedBy(role.key)) {
    if (granted === role.key) continue;
    const holds = new Set((roles.get(granted)?.grants ?? []).map((grant) => grant.permission));
    if (removed.some((permission) => holds.has(permission)))
      return refused('granted-holds', granted);
  }
  return { allowed: true, added: grants, removed };
}

/** Whether a way a granter holds a permission is no wider than the grant `grant` adds. */
function covers(way: RoleGrant, grant: RoleGrant): boolean {
  return (
    way.permission === grant.permission &&
    way.conditions.every((condition) => grant.conditions.includes(condition))
  );
}

/** The roles `role` grants by the table of who grants what (P-107). */
export function grantedBy(role: string): RoleKey[] {
  const granted = new Set<RoleKey>();
  for (const rule of GRANT_TABLE) {
    if (rule.granter !== role) continue;
    for (const key of Object.keys(rule.grants)) if (isRoleKey(key)) granted.add(key);
  }
  return [...granted];
}

/** Whether a text holds a character of U+0000 to U+001F or U+007F. */
function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * The key of a role named `name`: its letters without accents, in lower case, words joined by `_`, starting
 * with a letter, at most 60 characters, as the table's check asks. Empty when the name has no such letter.
 */
export function keyOfName(name: string): string {
  const folded = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+$/, '');
  return folded.slice(0, 60).replace(/_+$/, '');
}

/** Whether the actor may add a role named `name`, held in `scopes`; the answer gives its key. */
export function checkNewRole(
  actor: Actor,
  input: { name: string; scopes: readonly string[] },
  taken: ReadonlySet<string>,
): { allowed: true; key: string; name: string; scopes: ScopeType[] } | Refused {
  const may = mayDefine(actor);
  if (!may.allowed) return may;
  const name = input.name.trim();
  if (name === '' || Array.from(name).length > ROLE_NAME_MAX || hasControlCharacter(name)) {
    return refused('name');
  }
  const key = keyOfName(name);
  if (key === '') return refused('key');
  if (taken.has(key)) return refused('taken');
  // Each kind once, each one an added role is held in, and at least one.
  const known: readonly string[] = ADDED_ROLE_SCOPES;
  if (
    input.scopes.length === 0 ||
    new Set(input.scopes).size !== input.scopes.length ||
    !input.scopes.every((scope) => known.includes(scope))
  ) {
    return refused('scopes');
  }
  const scopes = ADDED_ROLE_SCOPES.filter((scope) => input.scopes.includes(scope));
  return { allowed: true, key, name, scopes };
}

/** An assignment of a role with the person who granted it. */
export interface GrantedAssignment extends AssignmentFacts {
  grantedBy: string | null;
  delegatedFrom: string | null;
}

/**
 * The assignments of an added role that stand or wait and whose granter would not be allowed to grant them
 * now (choice 10): someone who no longer holds every permission of the role there, or no longer grants.
 * `granters` is each granter as they are now, read as for a job, with a second factor. A built-in role is
 * kept true by the check of each edit, and a delegation follows its source: neither is listed.
 */
export function staleGrants(
  role: RoleDefinition,
  rows: readonly GrantedAssignment[],
  granters: ReadonlyMap<string, Actor>,
  now: Date,
): GrantedAssignment[] {
  if (isRoleKey(role.key)) return [];
  return rows.filter((row) => {
    if (row.role !== role.key || row.delegatedFrom !== null) return false;
    if (!standing(row, now) && !waiting(row, now)) return false;
    const granter = row.grantedBy === null ? undefined : granters.get(row.grantedBy);
    if (granter === undefined) return true;
    return !mayGrant(granter, { role: row.role, scope: row.scope, to: row.person }, role).allowed;
  });
}
