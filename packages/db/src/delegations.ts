/**
 * Delegating a role or one permission of it, revoking a delegation, and what the delegation page lists
 * (docs/slices/P2-11.md, choices 1 to 5). Every function runs under the person's own context: a delegator
 * acts on what is theirs, and the database lets them write a delegation only from an assignment of theirs
 * that it can delegate (migrations/0042_delegation_roles.sql, `delegation_fits`).
 *
 * The rules are `checkDelegate` and `checkRevokeDelegation` of the core package; this module reads what they
 * need under the lock of every change of assignments, and writes the change and its audit entry in the
 * same transaction. A refusal is a `DelegationError` with its reason; anything else the database answers is
 * thrown on as it came.
 */
import { initialActive } from '@platform/core/access/assignments';
import { type Actor, ownContext } from '@platform/core/access/authorize';
import {
  checkDelegate,
  checkRevokeDelegation,
  type DelegationFacts,
  type DelegationRefusal,
  isDelegatingRole,
  maySource,
} from '@platform/core/access/delegation';
import { normalId, type Scope } from '@platform/core/access/scopes';

import { readActor } from './actor.ts';
import { type Pool, type Queryable, withContext } from './context.ts';
import { recordChange } from './records.ts';
import { FACT_COLUMNS, type FactRecord, factsOf, lock, readRoleDefinitions } from './roles.ts';

/**
 * The refusals of delegation, `person-unknown` for an id that names no person, and `suspended`, which the
 * database gives (0076: `role_assignment_suspended`) for a delegation to a suspended person.
 */
export type DelegationErrorReason =
  DelegationRefusal | 'person-unknown' | 'unknown-role' | 'suspended';

/** A delegation refused by the rules. The message names the reason and nothing that was given. */
export class DelegationError extends Error {
  readonly reason: DelegationErrorReason;

  constructor(reason: DelegationErrorReason) {
    super(`Refused (${reason}): the delegation does not hold`);
    this.name = 'DelegationError';
    this.reason = reason;
  }
}

/** An assignment the person may delegate from, with the permissions its role gives. */
export interface DelegationSource {
  id: string;
  role: string;
  scope: Scope;
  endsAt: Date | null;
  permissions: string[];
}

/** One delegation as the page lists it: its facts and the name of the other person. */
export type DelegationView = DelegationFacts & {
  /** The delegate's name on the list of the delegator, the delegator's on the list of the delegate. */
  givenName: string;
  familyName: string;
  /** It gives nothing for now: whoever gave it is suspended (0112). */
  rests: boolean;
};

interface DelegationRecord extends FactRecord {
  rests: boolean;
  delegated_from: string | null;
  permission: string | null;
  granted_by: string | null;
  given_name: string | null;
  family_name: string | null;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function countOf(result: unknown): number {
  return (result as { rowCount: number | null }).rowCount ?? 0;
}

function delegationOf(record: DelegationRecord): DelegationView {
  return {
    ...factsOf(record),
    delegatedFrom: record.delegated_from,
    permission: record.permission,
    grantedBy: record.granted_by,
    givenName: record.given_name ?? '',
    familyName: record.family_name ?? '',
    rests: record.rests,
  };
}

/** The columns of a delegation with the delegator, the source and whether it rests. */
const DELEGATION_COLUMNS = `${FACT_COLUMNS}, a.delegated_from::text as delegated_from, a.permission,
  a.granted_by::text as granted_by, public.delegation_rests(a.id) as rests`;

async function momentOf(client: Queryable, given: Date | undefined): Promise<Date> {
  if (given !== undefined) return given;
  const [row] = rowsOf<{ now: Date }>(await client.query('select now() as now'));
  if (row === undefined) throw new TypeError('The database gave no moment');
  return row.now;
}

/** The person as the database has them at the moment of the transaction, with the session's factor. */
async function actorNow(client: Queryable, actor: Actor): Promise<Actor> {
  const now = await readActor(client, actor.person, { secondFactor: actor.secondFactor });
  return now ?? { person: actor.person, secondFactor: actor.secondFactor, assignments: [] };
}

/** The person's own assignment `id`, read under their own context, or nothing. */
async function ownAssignment(client: Queryable, id: string): Promise<DelegationFacts | undefined> {
  const [record] = rowsOf<DelegationRecord>(
    await client.query(
      `select ${DELEGATION_COLUMNS}, null as given_name, null as family_name
         from role_assignment a
        where a.id = $1::uuid and a.person_id = public.ctx_person()`,
      [id],
    ),
  );
  return record === undefined ? undefined : delegationOf(record);
}

/**
 * What the person may delegate now, read on `client` inside a transaction under their own context: each
 * assignment of theirs `maySource` takes, with the permissions its role gives.
 */
export async function readDelegationSources(
  client: Queryable,
  actor: Actor,
): Promise<DelegationSource[]> {
  const now = await momentOf(client, undefined);
  const records = rowsOf<DelegationRecord>(
    await client.query(
      `select ${DELEGATION_COLUMNS}, null as given_name, null as family_name
         from role_assignment a
        where a.person_id = public.ctx_person() and a.delegated_from is null
        order by a.role, a.scope_type, a.season_id nulls first, a.region_id nulls first, a.id`,
    ),
  );
  const sources = records.map(delegationOf).filter((row) => maySource(actor, row, now).allowed);
  if (sources.length === 0) return [];
  const roles = await readRoleDefinitions(client, [...new Set(sources.map((row) => row.role))]);
  return sources.map((row) => ({
    id: row.id,
    role: row.role,
    scope: row.scope,
    endsAt: row.endsAt,
    permissions: (roles.get(row.role)?.grants ?? []).map((grant) => grant.permission),
  }));
}

/**
 * The delegations the person made (`by`) and those made to them (`to`), newest first, read on `client`
 * under their own context. Each names the other person.
 */
export async function readDelegations(
  client: Queryable,
): Promise<{ by: DelegationView[]; to: DelegationView[] }> {
  const by = rowsOf<DelegationRecord>(
    await client.query(
      `select ${DELEGATION_COLUMNS}, p.given_name, p.family_name
         from role_assignment a
         left join person p on p.id = a.person_id
        where a.delegated_from is not null and a.granted_by = public.ctx_person()
        order by a.created_at desc, a.id`,
    ),
  ).map(delegationOf);
  const to = rowsOf<DelegationRecord>(
    await client.query(
      `select ${DELEGATION_COLUMNS}, p.given_name, p.family_name
         from role_assignment a
         left join person p on p.id = a.granted_by
        where a.delegated_from is not null and a.person_id = public.ctx_person()
        order by a.created_at desc, a.id`,
    ),
  ).map(delegationOf);
  return { by, to };
}

/** Whether a database error is the refusal of the foreign key from an assignment to its person. */
function isUnknownPerson(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === '23503' && constraint === 'role_assignment_person_id_fkey';
}

/** Whether a database error is the refusal of a delegation to a suspended person (0076). */
function isSuspendedPerson(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === '23514' && constraint === 'role_assignment_suspended';
}

/**
 * Delegates from the person's assignment `source` to the person `to` the whole role (`permission` null) or
 * one permission of it, from `startsAt` (now when null) until `endsAt` (the source's end when null). A
 * staff role given to an account without a second factor (`secondFactor` false) waits, as a grant does.
 * What the person delegated to already holds is read as far as the delegator's own delegations show it.
 */
export async function delegate(
  target: Queryable | Pool<Queryable>,
  actor: Actor,
  request: {
    source: string;
    to: string;
    permission: string | null;
    startsAt: Date | null;
    endsAt: Date | null;
    secondFactor: boolean;
  },
  options: { now?: Date } = {},
): Promise<{ id: string; active: boolean; startsAt: Date; endsAt: Date | null }> {
  const source = normalId(request.source);
  if (source === undefined) throw new DelegationError('not-yours');
  const to = normalId(request.to);
  if (to === undefined) throw new DelegationError('person');
  return withContext(target, { actor: ownContext(actor) }, async (client) => {
    await lock(client);
    const delegator = await actorNow(client, actor);
    const now = await momentOf(client, options.now);
    const row = await ownAssignment(client, source);
    if (row === undefined) throw new DelegationError('not-yours');
    if (!isDelegatingRole(row.role)) throw new DelegationError('not-delegated');
    const role = (await readRoleDefinitions(client, [row.role])).get(row.role);
    if (role === undefined) throw new DelegationError('unknown-role');
    const held = rowsOf<DelegationRecord>(
      await client.query(
        `select ${DELEGATION_COLUMNS}, null as given_name, null as family_name
           from role_assignment a
          where a.person_id = $1::uuid and a.role = $2`,
        [to, row.role],
      ),
    ).map(delegationOf);
    const decision = checkDelegate(
      delegator,
      row,
      { to, permission: request.permission, startsAt: request.startsAt, endsAt: request.endsAt },
      role.grants.map((grant) => grant.permission),
      held,
      now,
    );
    if (!decision.allowed) throw new DelegationError(decision.reason);
    const active = initialActive(role, request.secondFactor);
    const { scope } = row;
    let inserted: { id: string; active: boolean } | undefined;
    try {
      [inserted] = rowsOf<{ id: string; active: boolean }>(
        await client.query(
          `insert into role_assignment
             (person_id, role, scope_type, season_id, region_id, starts_at, ends_at, granted_by,
              delegated_from, permission, active)
           values ($1, $2, $3, $4::uuid, $5::uuid, coalesce($6::timestamptz, now()), $7, $8, $9::uuid,
                   $10, $11)
           returning id::text as id, active`,
          [
            to,
            row.role,
            scope.type,
            scope.type === 'season' ? scope.id : null,
            scope.type === 'region' ? scope.id : null,
            // A delegation from now starts at the moment of the transaction, which a date of this
            // language would round below.
            request.startsAt === null ? null : decision.startsAt,
            decision.endsAt,
            actor.person,
            row.id,
            request.permission,
            active,
          ],
        ),
      );
    } catch (error) {
      if (isUnknownPerson(error)) throw new DelegationError('person-unknown');
      // The guard of the table refuses a delegation to a suspended person (0076); without this name the page
      // drew the refusal as a failure of the server.
      if (isSuspendedPerson(error)) throw new DelegationError('suspended');
      throw error;
    }
    if (inserted === undefined) throw new TypeError('The insert of a delegation gave no row');
    await recordChange(client, {
      action: 'role_assignment.delegate',
      entity: 'role_assignment',
      entityId: inserted.id,
      fields: [
        'person_id',
        'role',
        'scope_type',
        ...(scope.type === 'season' ? ['season_id'] : []),
        ...(scope.type === 'region' ? ['region_id'] : []),
        'starts_at',
        ...(decision.endsAt === null ? [] : ['ends_at']),
        'granted_by',
        'delegated_from',
        ...(request.permission === null ? [] : ['permission']),
        'active',
      ],
    });
    return {
      id: inserted.id,
      active: inserted.active,
      startsAt: decision.startsAt,
      endsAt: decision.endsAt,
    };
  });
}

/** Revokes a delegation the person made: it keeps its row, with when and by whom. */
export async function revokeDelegation(
  target: Queryable | Pool<Queryable>,
  actor: Actor,
  request: { id: string },
  options: { now?: Date } = {},
): Promise<void> {
  const id = normalId(request.id);
  if (id === undefined) throw new DelegationError('not-found');
  await withContext(target, { actor: ownContext(actor) }, async (client) => {
    await lock(client);
    const now = await momentOf(client, options.now);
    const [record] = rowsOf<DelegationRecord>(
      await client.query(
        `select ${DELEGATION_COLUMNS}, null as given_name, null as family_name
           from role_assignment a
          where a.id = $1::uuid and a.granted_by = public.ctx_person()
            and a.delegated_from is not null`,
        [id],
      ),
    );
    if (record === undefined) throw new DelegationError('not-found');
    const decision = checkRevokeDelegation(actor, delegationOf(record), now);
    if (!decision.allowed) throw new DelegationError(decision.reason);
    const result = await client.query(
      'update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1::uuid',
      [id, actor.person],
    );
    if (countOf(result) !== 1) throw new DelegationError('not-found');
    await recordChange(client, {
      action: 'role_assignment.revoke',
      entity: 'role_assignment',
      entityId: id,
      fields: ['revoked_at', 'revoked_by'],
    });
  });
}
