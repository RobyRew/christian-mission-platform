/**
 * The one place that says whether someone may do something (docs/plan/02-architecture.md §3,
 * docs/slices/P0-02b.md): `authorize(actor, permission, target)`. A route's guard calls it; nothing else
 * decides access.
 *
 * It reads no database and no clock. An actor is made from the rows of a person's role assignments by
 * `actorFrom`; what `authorize` allows is then a question of the roles the actor holds, where, how far each
 * permission reaches, and with what conditions.
 */
import { type Condition, CONDITIONS } from './catalogue.ts';
import {
  isId,
  isScopeType,
  REACHES,
  type Reach,
  reaches,
  type Scope,
  type ScopeType,
  type Target,
} from './scopes.ts';

/** A permission a role holds, by its key as the database gives it. */
export interface HeldGrant {
  permission: string;
  conditions: readonly Condition[];
  /** How far the permission reaches from the scope the role is held in. */
  reach: Reach;
}

/** One role a person holds now, in a scope. */
export interface Assignment {
  role: string;
  /** Staff roles count only in a session with a second factor. */
  staff: boolean;
  scope: Scope;
  grants: readonly HeldGrant[];
  /**
   * The one permission a delegation gives (docs/slices/P2-11.md, choice 1); absent for an assignment of the
   * whole role. A delegation is not its role anywhere a role is asked for by name (the table of who grants
   * what, `mayGrant`).
   */
  delegated?: string;
}

/** Who acts: a signed-in person and the roles they hold now. */
export interface Actor {
  person: string;
  /** Whether the session's account has a second factor enrolled (docs/plan/03-data-and-permissions.md §4). */
  secondFactor: boolean;
  assignments: readonly Assignment[];
}

/** One way in which the actor holds the permission for the target. */
export interface Alternative {
  role: string;
  scope: Scope;
  reach: Reach;
  /** What the caller has to find true before it acts on this way; none when the way is plain. */
  conditions: readonly Condition[];
}

/**
 * - `no-permission`: no role of the actor gives the permission for the target.
 * - `second-factor`: a staff role would, and the session has no second factor.
 */
export type Refusal = 'no-permission' | 'second-factor';

export type Decision =
  | {
      allowed: true;
      /** Every way the actor holds the permission for the target, the plainest first. */
      alternatives: readonly Alternative[];
    }
  | { allowed: false; reason: Refusal };

/** The ways the actor holds the permission, for a target or for any, and whether a missing second factor shut some out. */
function waysOf(
  actor: Actor,
  permission: string,
  target: Target | undefined,
): { ways: Alternative[]; shutOut: boolean } {
  const ways: Alternative[] = [];
  let shutOut = false;
  for (const assignment of actor.assignments) {
    for (const grant of assignment.grants) {
      if (grant.permission !== permission) continue;
      if (target !== undefined && !reaches(assignment.scope, grant.reach, target)) continue;
      if (assignment.staff && !actor.secondFactor) {
        shutOut = true;
        continue;
      }
      ways.push({
        role: assignment.role,
        scope: assignment.scope,
        reach: grant.reach,
        conditions: grant.conditions,
      });
    }
  }
  ways.sort((one, other) => one.conditions.length - other.conditions.length);
  return { ways, shutOut };
}

/**
 * Whether the actor may use the permission on the target. An allowed decision lists every way the actor
 * holds it. A way with conditions is not yet a yes: the caller acts only once it has found the conditions of
 * one way true, and a caller that knows nothing of a condition treats that way as closed.
 */
export function authorize(actor: Actor, permission: string, target: Target): Decision {
  const { ways, shutOut } = waysOf(actor, permission, target);
  if (ways.length > 0) return { allowed: true, alternatives: ways };
  return { allowed: false, reason: shutOut ? 'second-factor' : 'no-permission' };
}

/**
 * Whether the actor may use the permission in some place: every way they hold it, whatever its scope
 * (docs/slices/P1-13.md, decision 3). For the guard of a page whose address names no target and whose rows the
 * database gives by the reader's own reach; nothing else asks it, since a yes here says nothing of a season, a
 * region or the organisation.
 */
export function authorizeAnywhere(actor: Actor, permission: string): Decision {
  const { ways, shutOut } = waysOf(actor, permission, undefined);
  if (ways.length > 0) return { allowed: true, alternatives: ways };
  return { allowed: false, reason: shutOut ? 'second-factor' : 'no-permission' };
}

/** Whether a decision is a plain yes: allowed through a way that carries no condition. */
export function isPlain(decision: Decision): boolean {
  return decision.allowed && decision.alternatives.some((way) => way.conditions.length === 0);
}

/** A person's role assignment as the table holds it. */
export interface AssignmentRow {
  role: string;
  scopeType: string;
  /** The id of the season, the region or the team; nothing for the organisation. */
  scopeId: string | null;
  /** For a team: the id of the season the team is of. */
  scopeSeason?: string | null | undefined;
  startsAt: Date;
  endsAt: Date | null;
  revokedAt: Date | null;
  /** False while a staff role waits for the person's second factor. */
  active: boolean;
  /**
   * The one permission of its role a delegation gives (docs/slices/P2-11.md, choice 1); nothing for an
   * assignment of the whole role.
   */
  permission?: string | null | undefined;
}

/** A role as the tables hold it: whether it is a staff role, and what it gives. */
export interface RoleRecord {
  staff: boolean;
  grants: readonly HeldGrant[];
}

function scopeOf(row: AssignmentRow): Scope | undefined {
  if (!isScopeType(row.scopeType)) return undefined;
  const type: ScopeType = row.scopeType;
  if (type === 'org') return row.scopeId === null ? { type } : undefined;
  if (!isId(row.scopeId)) return undefined;
  if (type === 'team') {
    return isId(row.scopeSeason) ? { type, id: row.scopeId, season: row.scopeSeason } : undefined;
  }
  return { type, id: row.scopeId };
}

/** A grant as the tables hold it, when it is one this code knows how to read; nothing otherwise. */
function readable(grant: HeldGrant): boolean {
  return (
    (REACHES as readonly string[]).includes(grant.reach) &&
    grant.conditions.every((condition) => (CONDITIONS as readonly string[]).includes(condition))
  );
}

/**
 * The actor a person is at a moment: of their assignments, those that are active, not revoked, begun and
 * not ended, of a role that exists, in a scope that is whole. A row that fails any of these gives nothing,
 * and so does one that cannot be read: a moment that is no moment (the database's `infinity` reaches this
 * code as one), a kind of scope that is none, an id that is no id. A grant with a condition or a reach this
 * code does not know is left out: it could not be held to what it does not know. None is repaired.
 */
export function actorFrom(input: {
  person: string;
  secondFactor: boolean;
  assignments: readonly AssignmentRow[];
  roles: ReadonlyMap<string, RoleRecord>;
  now: Date;
}): Actor {
  const moment = input.now.getTime();
  const assignments: Assignment[] = [];
  // Without a moment to compare with, no row can be said to have begun.
  if (!Number.isNaN(moment) && isId(input.person)) {
    for (const row of input.assignments) {
      if (!row.active || row.revokedAt !== null) continue;
      const begins = row.startsAt.getTime();
      if (Number.isNaN(begins) || begins > moment) continue;
      if (row.endsAt !== null) {
        const ends = row.endsAt.getTime();
        if (Number.isNaN(ends) || ends <= moment) continue;
      }
      const role = input.roles.get(row.role);
      const scope = scopeOf(row);
      if (role === undefined || scope === undefined) continue;
      // A delegation of one permission gives that permission of its role, and nothing else of it.
      const only = row.permission ?? null;
      assignments.push({
        role: row.role,
        staff: role.staff,
        scope,
        grants: role.grants.filter(
          (grant) => readable(grant) && (only === null || grant.permission === only),
        ),
        ...(only === null ? {} : { delegated: only }),
      });
    }
  }
  return { person: input.person, secondFactor: input.secondFactor, assignments };
}

/**
 * What a transaction is told about the actor before it reads or writes rows under row security
 * (docs/plan/03-data-and-permissions.md §3): the same shape `withContext` of the database package takes.
 */
export interface AccessContext {
  person: string;
  /**
   * The permission this context was made for; empty for a context in which a person reads or changes what
   * is their own. A policy over the rows of a season, a region or a team asks for it beside the place, so
   * that a context made for one permission opens no row of another in the same place.
   */
  purpose: string;
  /** The permission, when the actor holds it for the whole organisation. */
  permissions: string[];
  regions: string[];
  seasons: string[];
  teams: string[];
  /**
   * What limits everything this context opens. The database answers a policy that does not say it holds
   * these conditions as if the context opened nothing.
   */
  conditions: string[];
  /** The id of the recorded reason, when a way through the reason step was counted. */
  reason?: string;
}

function emptyContext(person: string, purpose: string, conditions: string[]): AccessContext {
  return { person, purpose, permissions: [], regions: [], seasons: [], teams: [], conditions };
}

/**
 * The contexts of a transaction that uses one permission, one for each set of conditions the actor holds it
 * under, the plain one first. Each names the permission where the actor holds it for the organisation, and
 * the seasons, regions and teams where they hold it, under that set of conditions. Scopes in which the
 * actor holds only other things are left out, so that a role held for one purpose opens no row for another.
 *
 * A way that is limited is kept apart from one that is not: a Treasurer's inbox, limited to the messages
 * addressed to them, is not the Director's. The conditions go into the context, and the database gives a
 * policy the context's permissions and places only when the policy names every one of them as held
 * (packages/db/migrations/0007_access.sql). The reason step is the exception: a way through it counts only
 * when the id of a recorded reason is given, and is then as plain as the rest.
 *
 * A transaction uses one context. Code that serves two of these runs once under each.
 */
export function contextsFor(
  actor: Actor,
  permission: string,
  options: { reason?: string | undefined } = {},
): AccessContext[] {
  const reason = isId(options.reason) ? options.reason : undefined;
  const contexts = new Map<string, AccessContext>();
  for (const way of waysOf(actor, permission, undefined).ways) {
    const needsReason = way.conditions.includes('reason');
    if (needsReason && reason === undefined) continue;
    const conditions = way.conditions.filter((condition) => condition !== 'reason').sort();
    const key = conditions.join(',');
    const context = contexts.get(key) ?? emptyContext(actor.person, permission, conditions);
    contexts.set(key, context);
    if (needsReason && reason !== undefined) context.reason = reason;
    const { scope } = way;
    if (way.reach === 'org' || scope.type === 'org') {
      if (!context.permissions.includes(permission)) context.permissions.push(permission);
    } else if (way.reach === 'season' && scope.type === 'team') {
      if (!context.seasons.includes(scope.season)) context.seasons.push(scope.season);
    } else {
      const list =
        scope.type === 'season'
          ? context.seasons
          : scope.type === 'region'
            ? context.regions
            : context.teams;
      if (!list.includes(scope.id)) list.push(scope.id);
    }
  }
  const all = [...contexts.values()];
  for (const context of all) {
    context.regions.sort();
    context.seasons.sort();
    context.teams.sort();
  }
  return all.sort((one, other) => one.conditions.length - other.conditions.length);
}

/**
 * The context of a transaction that uses one permission and holds no condition: where the actor holds the
 * permission plainly. An actor who holds it only under conditions, or not at all, gets the context of their own that
 * names no permission: the database asks most of its rules of the name a context was made for (`ctx_for`), so one that
 * named it and reached nothing was taken for somebody who holds it.
 */
export function plainContext(
  actor: Actor,
  permission: string,
  options: { reason?: string | undefined } = {},
): AccessContext {
  const [first] = contextsFor(actor, permission, options);
  return first?.conditions.length === 0 ? first : ownContext(actor);
}

/**
 * The context of a transaction in which a person reads or changes what is their own, and nothing else. It
 * takes whoever has a person: an actor, or a route that knows the person of its session and no more.
 */
export function ownContext(actor: { person: string }): AccessContext {
  return emptyContext(actor.person, '', []);
}
