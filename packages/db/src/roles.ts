/**
 * Granting a role, changing the end of an assignment, revoking one, activating the ones that wait for a
 * second factor, and listing them (docs/slices/P1-02.md; docs/plan/03-data-and-permissions.md §4).
 *
 * The rules are `checkGrant`, `checkChangeEnd` and `checkRevoke` of the core package; this module reads
 * what they need in the transaction of the change, under one lock, and writes the change and its audit
 * entry in that same transaction. The granter is among what it reads there: the actor a caller passes was
 * loaded before the lock, and someone revoked since no longer grants, changes or revokes. What the database holds besides (migrations/0013_roles.sql): the reach
 * of the context, nobody acting on their own assignment, the granter's and revoker's id, and what an
 * assignment is never changing.
 *
 * A refusal of the rules is a `RoleError` with its reason. Whatever else the database answers is thrown
 * on as it came.
 */
import {
  type AssignmentFacts,
  type AssignmentRefusal,
  checkChangeEnd,
  checkGrant,
  checkRevoke,
  GRANT_PERMISSION,
  initialActive,
  standing,
  waiting,
} from '@platform/core/access/assignments';
import { type Actor, ownContext, plainContext } from '@platform/core/access/authorize';
import { isRoleKey } from '@platform/core/access/catalogue';
import { type RoleDefinition } from '@platform/core/access/definitions';
import { mayGrant } from '@platform/core/access/grants';
import { normalId, type Scope } from '@platform/core/access/scopes';

import { readActor } from './actor.ts';
import { type Context, type Pool, type Queryable, withContext } from './context.ts';
import { recordChange } from './records.ts';

/**
 * The key of the advisory lock that every change of `role_assignment` takes for the length of its
 * transaction (decision 12), so that two changes made at once see each other's result. The number has no
 * meaning beyond being none of the other advisory locks of the repository (the migration runner's, the
 * seed's, the mail lane's and the public store's).
 */
export const ROLE_ASSIGNMENT_LOCK = '8402615937';

/**
 * The refusals of a change of assignments: those of the rules of the core package, and `suspended`, which the
 * database gives (0076: `role_assignment_suspended`) for a grant to a suspended person.
 */
export type RoleRefusal = AssignmentRefusal | 'suspended';

const MESSAGES: Readonly<Record<RoleRefusal, string>> = {
  'unknown-role': 'Refused (unknown-role): the role is none of the catalogue',
  person: 'Refused (person): the person is named by no id',
  automatic: 'Refused (automatic): the role follows something else and is never granted by hand',
  self: 'Refused (self): nobody grants, changes or revokes an assignment of their own',
  scope: 'Refused (scope): the role is not held in a scope of that kind, or the scope is not whole',
  'not-in-table': 'Refused (not-in-table): no role of the actor grants this role in this scope',
  'second-factor': 'Refused (second-factor): the role that would grant it needs a second factor',
  'scope-not-stored': 'Refused (scope-not-stored): the table has no column for this kind of scope',
  'already-held': 'Refused (already-held): the person holds, or waits for, this role in this scope',
  end: 'Refused (end): the end is not after the moment of the change, or not after the start',
  'not-found': 'Refused (not-found): no such assignment within reach',
  revoked: 'Refused (revoked): a revoked assignment does not change',
  ended: 'Refused (ended): an assignment that has ended does not change',
  'last-system-admin':
    'Refused (last-system-admin): no System Admin would remain standing without an end',
  'person-unknown': 'Refused (person-unknown): no person has this id',
  suspended: 'Refused (suspended): the person is suspended, and no role is granted to them',
};

/** A change of assignments refused by the rules. The message names the reason and nothing that was given. */
export class RoleError extends Error {
  readonly reason: RoleRefusal;

  constructor(reason: RoleRefusal) {
    super(MESSAGES[reason]);
    this.name = 'RoleError';
    this.reason = reason;
  }
}

/** One assignment as the screen lists it: its facts, its people's names and ids, and whether it waits. */
export type AssignmentView = AssignmentFacts & {
  givenName: string;
  familyName: string;
  grantedBy: string | null;
  revokedBy: string | null;
  reason: string | null;
  waiting: boolean;
  /** The assignment it was delegated from, and the one permission it gives (docs/slices/P2-11.md). */
  delegatedFrom: string | null;
  permission: string | null;
  /** A delegation that gives nothing for now: whoever gave it is suspended (0112). */
  rests: boolean;
};

/** The columns of an assignment, in the form `factsOf` reads them. */
export const FACT_COLUMNS = `a.id::text as id, a.person_id::text as person_id, a.role, a.scope_type,
  a.season_id::text as season_id, a.region_id::text as region_id, a.team_id::text as team_id,
  public.team_season(a.team_id)::text as team_season, a.starts_at, a.ends_at, a.revoked_at,
  a.active`;

export interface FactRecord {
  id: string;
  person_id: string;
  role: string;
  scope_type: string;
  season_id: string | null;
  region_id: string | null;
  /** A team's role (docs/slices/P2-03.md): the team and the team's season. */
  team_id: string | null;
  team_season: string | null;
  starts_at: Date;
  ends_at: Date | null;
  revoked_at: Date | null;
  active: boolean;
}

interface ViewRecord extends FactRecord {
  given_name: string | null;
  family_name: string | null;
  granted_by: string | null;
  revoked_by: string | null;
  reason: string | null;
  delegated_from: string | null;
  permission: string | null;
  rests: boolean;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function countOf(result: unknown): number {
  return (result as { rowCount: number | null }).rowCount ?? 0;
}

/**
 * The scope of a row. The table holds the organisation, seasons, regions and teams (its check), so any other
 * form is a fault of the schema, not a refusal. A team's role is automatic (docs/slices/P2-03.md): it is read
 * here and never granted.
 */
function scopeOf(row: FactRecord): Scope {
  if (row.scope_type === 'team' && row.team_id !== null && row.team_season !== null) {
    return { type: 'team', id: row.team_id, season: row.team_season };
  }
  if (row.scope_type === 'org' && row.season_id === null && row.region_id === null) {
    return { type: 'org' };
  }
  if (row.scope_type === 'season' && row.season_id !== null && row.region_id === null) {
    return { type: 'season', id: row.season_id };
  }
  if (row.scope_type === 'region' && row.region_id !== null && row.season_id === null) {
    return { type: 'region', id: row.region_id };
  }
  throw new TypeError('An assignment has a scope this code does not read');
}

export function factsOf(row: FactRecord): AssignmentFacts {
  return {
    id: row.id,
    person: row.person_id,
    role: row.role,
    scope: scopeOf(row),
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    revokedAt: row.revoked_at,
    active: row.active,
  };
}

/** The season column of a scope: the id for a season, nothing for any other scope. */
export function seasonOf(scope: Scope): string | null {
  return scope.type === 'season' ? scope.id : null;
}

/** The region column of a scope (docs/slices/P1-01.md, decision 4): the id for a region, nothing else. */
export function regionOf(scope: Scope): string | null {
  return scope.type === 'region' ? scope.id : null;
}

/** Takes the lock every change of assignments, and of what a role gives, holds to its commit. */
export async function lock(client: Queryable): Promise<void> {
  await client.query('select pg_advisory_xact_lock($1::bigint)', [ROLE_ASSIGNMENT_LOCK]);
}

/** The moment of the transaction, the one `starts_at` takes, unless the caller names another. */
async function momentOf(client: Queryable, given: Date | undefined): Promise<Date> {
  if (given !== undefined) return given;
  const [row] = rowsOf<{ now: Date }>(await client.query('select now() as now'));
  if (row === undefined) throw new TypeError('The database gave no moment');
  return row.now;
}

/** The context of a grant, a change, a revocation or a list: the actor's for `roles.assign`, plainly. */
export function granterContext(actor: Actor): Context {
  return { actor: plainContext(actor, GRANT_PERMISSION) };
}

/** Whether a database error is the refusal of the foreign key from an assignment to its person. */
function isUnknownPerson(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === '23503' && constraint === 'role_assignment_person_id_fkey';
}

/** Whether a database error is the refusal of a grant to a suspended person (0076). */
function isSuspendedPerson(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === '23514' && constraint === 'role_assignment_suspended';
}

/**
 * The granter as the database has them at the moment of the transaction, read after the lock. The second
 * factor is the session's, which the caller's actor carries. A person without a row holds nothing.
 */
export async function granterNow(client: Queryable, actor: Actor): Promise<Actor> {
  const now = await readActor(client, actor.person, { secondFactor: actor.secondFactor });
  return now ?? { person: actor.person, secondFactor: actor.secondFactor, assignments: [] };
}

/**
 * The roles the tables hold, of the keys named or every one, with their kinds of scope and what they give
 * (docs/slices/P2-11.md). The tables are read by every service; a context changes nothing of what they show.
 */
export async function readRoleDefinitions(
  client: Queryable,
  keys?: readonly string[],
): Promise<Map<string, RoleDefinition>> {
  const only = keys === undefined ? null : [...keys];
  const roles = rowsOf<{
    key: string;
    name: string;
    system: boolean;
    automatic: boolean;
    staff: boolean;
  }>(
    await client.query(
      `select key, name, system, automatic, staff from role
        where $1::text[] is null or key = any ($1::text[])
        order by system desc, key`,
      [only],
    ),
  );
  const scopes = rowsOf<{ role: string; scope_type: string }>(
    await client.query(
      `select role, scope_type from role_scope
        where $1::text[] is null or role = any ($1::text[])
        order by role, scope_type`,
      [only],
    ),
  );
  const grants = rowsOf<{ role: string; permission: string; conditions: string[]; reach: string }>(
    await client.query(
      `select role, permission, conditions, reach from role_permission
        where $1::text[] is null or role = any ($1::text[])
        order by role, permission`,
      [only],
    ),
  );
  const definitions = new Map<string, RoleDefinition>();
  for (const role of roles) {
    definitions.set(role.key, {
      ...role,
      scopes: scopes.filter((row) => row.role === role.key).map((row) => row.scope_type),
      grants: grants
        .filter((row) => row.role === role.key)
        .map((row) => ({
          permission: row.permission,
          conditions: row.conditions,
          reach: row.reach,
        })),
    });
  }
  return definitions;
}

/** The role `key` as the tables hold it, for the rules that read an added role; nothing for none. */
export async function definedRole(
  client: Queryable,
  key: string,
): Promise<RoleDefinition | undefined> {
  return (await readRoleDefinitions(client, [key])).get(key);
}

/** Throws the refusal of a decision, if it is one. */
export function hold(
  decision: { allowed: true } | { allowed: false; reason: AssignmentRefusal },
): void {
  if (!decision.allowed) throw new RoleError(decision.reason);
}

/**
 * Grants `role` in `scope` to the person `to`, from now until `endsAt` or without an end. A staff role
 * given to an account without a second factor (`secondFactor` false) is stored waiting, and
 * the answer says so with `active: false`.
 *
 * Whether the person exists is learnt from the foreign key's refusal of the insert: a granter of a season
 * reads no person who holds nothing there yet.
 */
export async function grantRole(
  target: Queryable | Pool<Queryable>,
  actor: Actor,
  request: {
    role: string;
    scope: Scope;
    to: string;
    endsAt?: Date | null;
    reason?: string | null;
    secondFactor: boolean;
  },
  options: {
    now?: Date;
    /** Runs in the transaction of the grant, after its lock and before its rules; a throw undoes all. */
    before?: (client: Queryable) => Promise<void>;
    /** Runs in the same transaction once the assignment and its audit entry are written. */
    after?: (client: Queryable, granted: { id: string; active: boolean }) => Promise<void>;
  } = {},
): Promise<{ id: string; active: boolean }> {
  // Read before anything is sent: a refusal of the table costs no transaction. A role a System Admin added
  // (docs/slices/P2-11.md) is read in the transaction, as the tables hold it then.
  const person = normalId(request.to);
  if (person === undefined) throw new RoleError('person');
  if (isRoleKey(request.role)) {
    hold(mayGrant(actor, { role: request.role, scope: request.scope, to: person }));
  }
  const endsAt = request.endsAt ?? null;
  // A reason of blanks is none.
  const given = request.reason ?? null;
  const reason = given === null || given.trim() === '' ? null : given;
  const { scope } = request;
  const season = seasonOf(scope);
  const region = regionOf(scope);

  return withContext<{ id: string; active: boolean }, Queryable>(
    target,
    granterContext(actor),
    async (client) => {
      await lock(client);
      await options.before?.(client);
      const granter = await granterNow(client, actor);
      const now = await momentOf(client, options.now);
      // Which roles wait for a second factor is read from the table of roles (P-175).
      const role = await definedRole(client, request.role);
      if (role === undefined) throw new RoleError('unknown-role');
      const active = initialActive(role, request.secondFactor);
      const held = rowsOf<FactRecord>(
        await client.query(
          `select ${FACT_COLUMNS}
           from role_assignment a
           where a.person_id = $1 and a.role = $2 and a.scope_type = $3
             and a.season_id is not distinct from $4::uuid
             and a.region_id is not distinct from $5::uuid
             and a.permission is null`,
          [person, request.role, scope.type, season, region],
        ),
      ).map(factsOf);
      hold(checkGrant(granter, { role: request.role, scope, to: person, endsAt }, held, now, role));

      let inserted: { id: string; active: boolean } | undefined;
      try {
        [inserted] = rowsOf<{ id: string; active: boolean }>(
          await client.query(
            `insert into role_assignment
               (person_id, role, scope_type, season_id, region_id, ends_at, granted_by, reason, active)
             values ($1, $2, $3, $4::uuid, $5::uuid, $6, $7, $8, $9)
             returning id::text as id, active`,
            [
              person,
              request.role,
              scope.type,
              season,
              region,
              endsAt,
              actor.person,
              reason,
              active,
            ],
          ),
        );
      } catch (error) {
        if (isUnknownPerson(error)) throw new RoleError('person-unknown');
        // The guard of the table refuses a grant to a suspended person (0076), so that no role is stored
        // for them and no notice of a waiting role is mailed.
        if (isSuspendedPerson(error)) throw new RoleError('suspended');
        throw error;
      }
      if (inserted === undefined) throw new TypeError('The insert of an assignment gave no row');

      await recordChange(client, {
        action: 'role_assignment.grant',
        entity: 'role_assignment',
        entityId: inserted.id,
        fields: [
          'person_id',
          'role',
          'scope_type',
          ...(season === null ? [] : ['season_id']),
          ...(region === null ? [] : ['region_id']),
          ...(endsAt === null ? [] : ['ends_at']),
          ...(reason === null ? [] : ['reason']),
          'granted_by',
          'active',
        ],
      });
      const granted = { id: inserted.id, active: inserted.active };
      await options.after?.(client, granted);
      return granted;
    },
  );
}

/**
 * Reads, under the lock, the granter as they are now, the assignment a change is about and, when it is a
 * System Admin's, every System Admin assignment the context sees, with the moment the rules compare them
 * at.
 */
async function readForChange(
  client: Queryable,
  actor: Actor,
  id: string,
  given: Date | undefined,
): Promise<{
  granter: Actor;
  row: AssignmentFacts;
  systemAdmins: AssignmentFacts[];
  now: Date;
  defined: RoleDefinition | undefined;
}> {
  await lock(client);
  const granter = await granterNow(client, actor);
  const now = await momentOf(client, given);
  const [found] = rowsOf<FactRecord>(
    await client.query(`select ${FACT_COLUMNS} from role_assignment a where a.id = $1::uuid`, [id]),
  );
  if (found === undefined) throw new RoleError('not-found');
  const row = factsOf(found);
  const systemAdmins =
    row.role === 'system_admin'
      ? rowsOf<FactRecord>(
          await client.query(
            `select ${FACT_COLUMNS} from role_assignment a where a.role = 'system_admin'`,
          ),
        ).map(factsOf)
      : [];
  // A role a System Admin added is changed by whoever may grant it, by its definition (P2-11).
  const defined = isRoleKey(row.role) ? undefined : await definedRole(client, row.role);
  return { granter, row, systemAdmins, now, defined };
}

/** Gives the assignment `id` the end `endsAt`, or takes its end away. */
export async function changeAssignmentEnd(
  target: Queryable | Pool<Queryable>,
  actor: Actor,
  request: { id: string; endsAt: Date | null },
  options: { now?: Date } = {},
): Promise<void> {
  // A text that is no id names no assignment anyone can see.
  const id = normalId(request.id);
  if (id === undefined) throw new RoleError('not-found');
  const { endsAt } = request;
  await withContext<undefined, Queryable>(target, granterContext(actor), async (client) => {
    const { granter, row, systemAdmins, now, defined } = await readForChange(
      client,
      actor,
      id,
      options.now,
    );
    hold(checkChangeEnd(granter, row, endsAt, systemAdmins, now, defined));
    // A delegation follows its source and is revoked, never given another end (docs/slices/P2-11.md,
    // choice 5): its end is the one its delegator chose or its source's.
    const [source] = rowsOf<{ delegated: boolean }>(
      await client.query(
        'select delegated_from is not null as delegated from role_assignment where id = $1::uuid',
        [id],
      ),
    );
    if (source?.delegated === true) throw new RoleError('end');
    const result = await client.query(
      'update role_assignment set ends_at = $2 where id = $1::uuid',
      [id, endsAt],
    );
    // The row was read, so a policy that hides it from the update is one this code did not expect.
    if (countOf(result) !== 1) throw new RoleError('not-found');
    await recordChange(client, {
      action: 'role_assignment.change_end',
      entity: 'role_assignment',
      entityId: id,
      fields: ['ends_at'],
    });
    return undefined;
  });
}

/** Revokes the assignment `id`: it keeps its row, with when and by whom it was revoked. */
export async function revokeAssignment(
  target: Queryable | Pool<Queryable>,
  actor: Actor,
  request: { id: string },
  options: { now?: Date } = {},
): Promise<void> {
  const id = normalId(request.id);
  if (id === undefined) throw new RoleError('not-found');
  await withContext<undefined, Queryable>(target, granterContext(actor), async (client) => {
    const { granter, row, systemAdmins, now, defined } = await readForChange(
      client,
      actor,
      id,
      options.now,
    );
    hold(checkRevoke(granter, row, systemAdmins, now, defined));
    const result = await client.query(
      'update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1::uuid',
      [id, actor.person],
    );
    if (countOf(result) !== 1) throw new RoleError('not-found');
    await recordChange(client, {
      action: 'role_assignment.revoke',
      entity: 'role_assignment',
      entityId: id,
      fields: ['revoked_at', 'revoked_by'],
    });
    return undefined;
  });
}

/**
 * Activates the person's assignments that wait for a second factor: inactive, not revoked, not ended, of
 * a role the table of roles calls staff, so that a role added later is activated like the others. Runs
 * under the person's own context, or under the context of the identity provider's event. It does not ask whether the person has a second factor: its caller has the provider's answer.
 * Gives the ids it activated, so that the caller can tell the person and the granter.
 */
export async function activateWaiting(
  target: Queryable | Pool<Queryable>,
  via: { person: string } | { system: 'idp-webhook'; person: string },
): Promise<string[]> {
  const person = normalId(via.person);
  if (person === undefined) throw new RoleError('person');
  const context: Context =
    'system' in via ? { system: via.system } : { actor: ownContext({ person }) };
  return withContext<string[], Queryable>(target, context, async (client) => {
    await lock(client);
    const ids = rowsOf<{ id: string }>(
      await client.query(
        `update role_assignment a set active = true
         where a.person_id = $1::uuid
           and not a.active
           and a.revoked_at is null
           and (a.ends_at is null or a.ends_at > now())
           and exists (select 1 from role r where r.key = a.role and r.staff)
         returning a.id::text as id`,
        [person],
      ),
    )
      .map((row) => row.id)
      .sort();
    for (const id of ids) {
      await recordChange(client, {
        action: 'role_assignment.activate',
        entity: 'role_assignment',
        entityId: id,
        fields: ['active'],
      });
    }
    return ids;
  });
}

/**
 * The assignments within the actor's reach for `roles.assign`, of one season when `season` is given,
 * ordered by scope, role and start. `standing` gives those that stand or wait now; `all` adds the revoked
 * and the ended ones, the history.
 */
export async function listAssignments(
  target: Queryable | Pool<Queryable>,
  actor: Actor,
  filter: { season?: string; include: 'standing' | 'all' },
): Promise<AssignmentView[]> {
  const season = filter.season === undefined ? undefined : normalId(filter.season);
  if (filter.season !== undefined && season === undefined) throw new RoleError('scope');
  return withContext<AssignmentView[], Queryable>(target, granterContext(actor), async (client) => {
    const now = await momentOf(client, undefined);
    const records = rowsOf<ViewRecord>(
      await client.query(
        `select ${FACT_COLUMNS}, p.given_name, p.family_name,
             a.granted_by::text as granted_by, a.revoked_by::text as revoked_by, a.reason,
             a.delegated_from::text as delegated_from, a.permission,
             public.delegation_rests(a.id) as rests
           from role_assignment a
           left join person p on p.id = a.person_id
           where $1::uuid is null or (a.scope_type = 'season' and a.season_id = $1::uuid)
           order by a.scope_type, a.season_id nulls first, a.region_id nulls first, a.role,
             a.starts_at, a.id`,
        [season ?? null],
      ),
    );
    const views: AssignmentView[] = [];
    for (const record of records) {
      const facts = factsOf(record);
      const waits = waiting(facts, now);
      if (filter.include === 'standing' && !waits && !standing(facts, now)) continue;
      views.push({
        ...facts,
        // A person row the context cannot read leaves the names empty and keeps the assignment listed.
        givenName: record.given_name ?? '',
        familyName: record.family_name ?? '',
        grantedBy: record.granted_by,
        revokedBy: record.revoked_by,
        reason: record.reason,
        waiting: waits,
        delegatedFrom: record.delegated_from,
        permission: record.permission,
        rests: record.rests,
      });
    }
    return views;
  });
}
