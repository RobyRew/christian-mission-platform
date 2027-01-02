/**
 * What the role editor reads and does (docs/slices/P2-11.md, choices 6 to 10): the roles as the tables hold
 * them, one role with the check of its existing grants, a role added, the permissions of a role saved, and
 * how a refusal is drawn.
 *
 * Each read is a transaction under the actor's context for `roles.define` (`asStaff`); the check of an added
 * role's grants reads the assignments under the context for `roles.assign`, and is made for whoever holds
 * that for the organisation, as a System Admin does. The changes run through `@platform/db/role-definitions`, which decides with the roles as
 * they are inside its own transaction.
 */
import { type Actor } from '@platform/core/access/authorize';
import {
  isRoleKey,
  PERMISSION_KEYS,
  type PermissionKey,
  ROLE_KEYS,
} from '@platform/core/access/catalogue';
import { FIXED_ROLE, type RoleDefinition } from '@platform/core/access/definitions';
import {
  addRole,
  DefinitionError,
  listRoleDefinitions,
  readStaleGrants,
  setRolePermissions,
  type StaleGrant,
} from '@platform/db/role-definitions';
import type { MessageKey } from '@platform/i18n';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { mayUse } from '../applications/load.ts';
import { loadPlaces, type ScreenPlaces } from '../roles/load.ts';
import { type Faults, UnknownAction } from '../staff/form.ts';
import { failure, formRefusalOf } from '../staff/refusal.ts';

/**
 * Where a role is added, and under it one role of the editor. A read of the first leads on to the table of what each role
 * may do (docs/slices/P1-23.md, section 5).
 */
export const DEFINITIONS_PATH = '/admin/roles/definitions';

/** The parameter that opens the sheet "Add a role" over the table. */
export const ADD_PARAMETER = 'add';

export function rolePath(key: string): string {
  return `${DEFINITIONS_PATH}/${encodeURIComponent(key)}`;
}

/** A role's page: the role, the check of its grants (an added role's), and the places they lie in. */
export interface RolePage {
  role: RoleDefinition;
  /** Every permission of the catalogue, in its order, and whether the role holds it and how. */
  permissions: { key: PermissionKey; held: boolean; limited: boolean }[];
  /** Whether the System Admin's set is drawn: it does not change. */
  fixed: boolean;
  stale: StaleGrant[];
  places: ScreenPlaces | undefined;
  /** The names of the added roles, by key. */
  names: ReadonlyMap<string, string>;
}

/** Where a role stands in the list: the platform's in the order of the catalogue, then the added ones. */
function rankOf(role: RoleDefinition): number {
  const rank = (ROLE_KEYS as readonly string[]).indexOf(role.key);
  return rank < 0 ? ROLE_KEYS.length : rank;
}

/**
 * The roles, the platform's first in the order of the catalogue, then the added ones by name; read under `permission`,
 * which is that of the editor or, for the table everybody who gives roles reads, `roles.assign`.
 */
export async function loadDefinitions(
  pool: pg.Pool,
  actor: Actor,
  permission: 'roles.define' | 'roles.assign' = 'roles.define',
): Promise<RoleDefinition[]> {
  const roles = await asStaff(pool, actor, permission, listRoleDefinitions);
  return roles.sort(
    (one, other) => rankOf(one) - rankOf(other) || one.name.localeCompare(other.name),
  );
}

/**
 * The columns of the table: the roles somebody is given, the platform's and the added ones, then those that follow from
 * a team, an application or a season.
 */
export function columnsOf(roles: readonly RoleDefinition[]): RoleDefinition[] {
  return [...roles.filter((role) => !role.automatic), ...roles.filter((role) => role.automatic)];
}

/** The names of the roles a System Admin added, by key, for `roleName`. */
export function addedNames(roles: readonly RoleDefinition[]): Map<string, string> {
  return new Map(roles.filter((role) => !isRoleKey(role.key)).map((role) => [role.key, role.name]));
}

/** A role's page, or nothing for a key no role has (404). */
export async function loadRole(
  pool: pg.Pool,
  actor: Actor,
  key: string,
): Promise<RolePage | undefined> {
  const roles = await loadDefinitions(pool, actor);
  const role = roles.find((each) => each.key === key);
  if (role === undefined) return undefined;
  const held = new Map(role.grants.map((grant) => [grant.permission, grant]));
  const permissions = PERMISSION_KEYS.map((permission) => {
    const grant = held.get(permission);
    return {
      key: permission,
      held: grant !== undefined,
      limited: grant !== undefined && grant.conditions.length > 0,
    };
  });
  // Whoever edits roles and gives none reads no assignment but their own, whose granter they cannot read either: the
  // check would name their own role as one that no longer stands.
  const checked = !isRoleKey(role.key) && mayUse(actor, 'roles.assign');
  const stale = !checked
    ? []
    : await asStaff(pool, actor, 'roles.assign', (client) => readStaleGrants(client, role));
  const places = stale.length === 0 ? undefined : await loadPlaces(pool, actor, { kind: 'org' });
  return {
    role,
    permissions,
    fixed: role.key === FIXED_ROLE,
    stale,
    places,
    names: addedNames(roles),
  };
}

/** The codes of the faults drawn beside a field of the form that adds a role. */
export type DefinitionFault = 'name' | 'key' | 'taken' | 'scopes';

/** How a refused post of the editor is drawn. */
export type DefinitionRefusalView =
  | { kind: 'invalid'; status: 422; faults: Faults<DefinitionFault> }
  | { kind: 'sentence'; status: 403 | 409 | 422; key: MessageKey; role?: string }
  | { kind: 'not_found'; status: 404 }
  | { kind: 'form'; status: 400 | 413 | 415 }
  | { kind: 'failed'; status: 500 };

/** How `error`, thrown by a post of the editor, is drawn; a failure that is no refusal is logged here. */
export function definitionRefusalOf(
  error: unknown,
  where: { requestId: string; page: string },
): DefinitionRefusalView {
  const form = formRefusalOf(error);
  if (form !== undefined) return form;
  if (error instanceof DefinitionError) {
    switch (error.reason) {
      case 'name':
      case 'key':
      case 'taken':
        return { kind: 'invalid', status: 422, faults: new Map([['name', error.reason]]) };
      case 'scopes':
        return { kind: 'invalid', status: 422, faults: new Map([['scope', 'scopes']]) };
      case 'unknown-role':
        return { kind: 'not_found', status: 404 };
      case 'fixed':
        return { kind: 'sentence', status: 403, key: 'roleDefs.refused.fixed' };
      case 'no-permission':
        return { kind: 'sentence', status: 403, key: 'roleDefs.refused.noPermission' };
      case 'second-factor':
        return { kind: 'sentence', status: 403, key: 'roles.refused.secondFactor' };
      case 'unknown-permission':
        return { kind: 'sentence', status: 422, key: 'roleDefs.refused.unknownPermission' };
      case 'counts-alone':
        return { kind: 'sentence', status: 422, key: 'roleDefs.refused.countsAlone' };
      case 'beyond-granter':
        return {
          kind: 'sentence',
          status: 409,
          key: 'roleDefs.refused.beyondGranter',
          ...(error.granter === undefined ? {} : { role: error.granter }),
        };
      case 'granted-holds':
        return {
          kind: 'sentence',
          status: 409,
          key: 'roleDefs.refused.grantedHolds',
          ...(error.granter === undefined ? {} : { role: error.granter }),
        };
    }
  }
  return failure(error, 'role editor failure', where);
}

/** Adds the role a post names (`action=add`, `name`, `scope` once per kind) and gives its key. */
export async function addAction(
  form: URLSearchParams,
  input: { pool: pg.Pool; actor: Actor },
): Promise<string> {
  if (form.get('action') !== 'add') throw new UnknownAction();
  const added = await addRole(input.pool, input.actor, {
    name: form.get('name') ?? '',
    scopes: form.getAll('scope'),
  });
  return added.key;
}

/** Saves the permissions a post names for `role` (`action=save`, `permission` once per permission). */
export async function saveAction(
  form: URLSearchParams,
  role: string,
  input: { pool: pg.Pool; actor: Actor },
): Promise<void> {
  if (form.get('action') !== 'save') throw new UnknownAction();
  await setRolePermissions(input.pool, input.actor, {
    role,
    permissions: form.getAll('permission'),
  });
}
