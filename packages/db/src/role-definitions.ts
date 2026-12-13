/**
 * The role editor's changes and the check of existing grants (ADM-02; docs/slices/P2-11.md, choices 6 to
 * 10): which permissions a role holds, a role added, and the assignments of an added role whose granter
 * would not grant it now.
 *
 * The rules are `checkPermissionsEdit`, `checkNewRole` and `staleGrants` of the core package; this module
 * reads the roles as the tables hold them under the lock of every change of assignments, so that a grant
 * and an edit made at once see each other, and writes each change with its audit entry in one transaction
 * under the actor's context for `roles.define`, through the three functions of
 * migrations/0042_delegation_roles.sql, the only way the service writes the roles: they refuse any other
 * context, any change of the System Admin's permissions, and an added role that is not staff of the
 * organisation, a season or a region.
 */
import { type Actor, plainContext } from '@platform/core/access/authorize';
import {
  checkNewRole,
  checkPermissionsEdit,
  DEFINE_PERMISSION,
  type DefinitionRefusal,
  type GrantedAssignment,
  type RoleDefinition,
  staleGrants,
} from '@platform/core/access/definitions';

import { readActor } from './actor.ts';
import { type Pool, type Queryable, withContext } from './context.ts';
import { recordChange } from './records.ts';
import { FACT_COLUMNS, type FactRecord, factsOf, lock, readRoleDefinitions } from './roles.ts';

/** A change of the editor refused by its rules; `granter` names the role a `beyond-granter` is about. */
export class DefinitionError extends Error {
  readonly reason: DefinitionRefusal;
  readonly granter: string | undefined;

  constructor(reason: DefinitionRefusal, granter?: string) {
    super(`Refused (${reason}): the role editor does not take this change`);
    this.name = 'DefinitionError';
    this.reason = reason;
    this.granter = granter;
  }
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The person as the database has them now, with the session's second factor. */
async function actorNow(client: Queryable, actor: Actor): Promise<Actor> {
  const now = await readActor(client, actor.person, { secondFactor: actor.secondFactor });
  return now ?? { person: actor.person, secondFactor: actor.secondFactor, assignments: [] };
}

/** Every role as the tables hold it: the platform's first, then the added ones, each by key. */
export async function listRoleDefinitions(client: Queryable): Promise<RoleDefinition[]> {
  return [...(await readRoleDefinitions(client)).values()];
}

/**
 * Gives the role `role` exactly the permissions `permissions`: the ones it lacks are added as
 * `grantOfAdded` makes them, the others taken away, the kept ones left as they are. Gives what changed.
 */
export async function setRolePermissions(
  target: Queryable | Pool<Queryable>,
  actor: Actor,
  request: { role: string; permissions: readonly string[] },
): Promise<{ added: string[]; removed: string[] }> {
  return withContext(target, { actor: plainContext(actor, DEFINE_PERMISSION) }, async (client) => {
    await lock(client);
    const definer = await actorNow(client, actor);
    const roles = await readRoleDefinitions(client);
    const decision = checkPermissionsEdit(
      definer,
      roles.get(request.role),
      request.permissions,
      roles,
    );
    if (!decision.allowed) throw new DefinitionError(decision.reason, decision.granter);
    for (const permission of decision.removed) {
      await client.query('select public.role_define_take($1, $2)', [request.role, permission]);
    }
    for (const grant of decision.added) {
      await client.query('select public.role_define_grant($1, $2, $3::text[], $4)', [
        request.role,
        grant.permission,
        [...grant.conditions],
        grant.reach,
      ]);
    }
    const added = decision.added.map((grant) => grant.permission);
    if (added.length > 0 || decision.removed.length > 0) {
      await recordChange(client, {
        action: 'role.permissions',
        entity: 'role',
        entityId: request.role,
        fields: ['role_permission'],
      });
    }
    return { added, removed: decision.removed };
  });
}

/** Adds a role named `name`, held in `scopes`, holding nothing yet. Gives its key. */
export async function addRole(
  target: Queryable | Pool<Queryable>,
  actor: Actor,
  request: { name: string; scopes: readonly string[] },
): Promise<{ key: string }> {
  return withContext(target, { actor: plainContext(actor, DEFINE_PERMISSION) }, async (client) => {
    await lock(client);
    const definer = await actorNow(client, actor);
    const taken = new Set((await readRoleDefinitions(client)).keys());
    const decision = checkNewRole(definer, request, taken);
    if (!decision.allowed) throw new DefinitionError(decision.reason);
    await client.query('select public.role_define_add($1, $2, $3::text[])', [
      decision.key,
      decision.name,
      decision.scopes,
    ]);
    await recordChange(client, {
      action: 'role.add',
      entity: 'role',
      entityId: decision.key,
      fields: ['key', 'name', 'role_scope'],
    });
    return { key: decision.key };
  });
}

/** An assignment the check of existing grants lists, with its holder's name. */
export type StaleGrant = GrantedAssignment & { givenName: string; familyName: string };

/**
 * The assignments of the role `role` that stand or wait and whose granter would not grant them now
 * (choice 10), read on `client` inside a transaction under a context made for `roles.assign` that reaches
 * the organisation: each granter's actor is read there as a job reads one, with a second factor.
 */
export async function readStaleGrants(
  client: Queryable,
  role: RoleDefinition,
): Promise<StaleGrant[]> {
  const [here] = rowsOf<{ now: Date }>(await client.query('select now() as now'));
  if (here === undefined) throw new TypeError('The database gave no moment');
  const records = rowsOf<
    FactRecord & {
      granted_by: string | null;
      delegated_from: string | null;
      given_name: string | null;
      family_name: string | null;
    }
  >(
    await client.query(
      `select ${FACT_COLUMNS}, a.granted_by::text as granted_by,
              a.delegated_from::text as delegated_from, p.given_name, p.family_name
         from role_assignment a
         left join person p on p.id = a.person_id
        where a.role = $1 and a.revoked_at is null
        order by a.starts_at, a.id`,
      [role.key],
    ),
  );
  const rows = records.map((record) => ({
    ...factsOf(record),
    grantedBy: record.granted_by,
    delegatedFrom: record.delegated_from,
    givenName: record.given_name ?? '',
    familyName: record.family_name ?? '',
  }));
  const granters = new Map<string, Actor>();
  for (const id of new Set(rows.map((row) => row.grantedBy))) {
    if (id === null) continue;
    const granter = await readActor(client, id, { secondFactor: true });
    if (granter !== undefined) granters.set(id, granter);
  }
  const stale = new Set(staleGrants(role, rows, granters, here.now).map((row) => row.id));
  return rows.filter((row) => stale.has(row.id));
}
