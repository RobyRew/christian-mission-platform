/**
 * A person's actor, read from the database (docs/slices/P0-02c.md): the rows of the person's role
 * assignments and of the roles those name, given to `actorFrom`, which says what counts. The guard of a
 * route of `app` reads it, and so does the worker for a job that acts for a person.
 *
 * Nothing is kept between calls: a role revoked counts at the next one.
 */
import {
  type Actor,
  actorFrom,
  type AssignmentRow,
  type HeldGrant,
  ownContext,
  type RoleRecord,
} from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';

import { type Pool, type Queryable, withContext } from './context.ts';

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/**
 * The person an account of the identity provider is linked to, or nothing. It asks the one function that
 * may answer before a person is known (migrations/0009_account_lookup.sql), outside any context: the
 * function is the way in, and gives the id and nothing else.
 */
export async function findPerson(client: Queryable, sub: string): Promise<string | undefined> {
  const rows = rowsOf<{ id: string | null }>(
    await client.query('select public.person_of_account($1)::text as id', [sub]),
  );
  const id = rows[0]?.id;
  return id === null || id === undefined ? undefined : normalId(id);
}

interface AssignmentRecord {
  role: string;
  scope_type: string;
  season_id: string | null;
  region_id: string | null;
  team_id: string | null;
  /** The season of the team, for a role held in a team (docs/slices/P2-03.md). */
  team_season: string | null;
  starts_at: Date;
  ends_at: Date | null;
  revoked_at: Date | null;
  active: boolean;
  /** The one permission a delegation gives (docs/slices/P2-11.md); null for the whole role. */
  permission: string | null;
}

function assignmentOf(row: AssignmentRecord): AssignmentRow {
  return {
    role: row.role,
    scopeType: row.scope_type,
    // The id of the scope's own column: a season's, a region's (docs/slices/P1-01.md, decision 4) or a
    // team's, with the team's season (docs/slices/P2-03.md).
    scopeId:
      row.scope_type === 'region'
        ? row.region_id
        : row.scope_type === 'team'
          ? row.team_id
          : row.season_id,
    scopeSeason: row.scope_type === 'team' ? row.team_season : undefined,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    revokedAt: row.revoked_at,
    active: row.active,
    permission: row.permission,
  };
}

/**
 * The actor a person is at the moment of the transaction `client` is in, read on that connection, or
 * nothing for an id with no person and for a suspended person (docs/slices/P2-01.md, choice 3): a
 * suspension leaves no actor to act as, whoever asks for one by id (the import command, a job, the routes
 * that read the actor again after their lock). The transaction's context has to name the person, as their
 * own context does and as every context made for a permission of theirs does: the person's own policies
 * answer it. A change that depends on what its actor holds reads the actor this way inside its own
 * transaction, after its lock, so that a role revoked a moment before no longer counts
 * (docs/slices/P1-02.md, "After the review").
 *
 * A delegation whose giver is suspended is left out (0112): it rests until the suspension is lifted. The database
 * answers that by a function of its own, since a context made for a permission does not read the giver's record.
 *
 * With `waiting`, the assignments that wait for the second factor count as active: what the person would
 * hold after the step (the page of a refusal). An access is never decided on such an actor.
 */
export async function readActor(
  client: Queryable,
  id: string,
  options: { secondFactor: boolean; waiting?: boolean },
): Promise<Actor | undefined> {
  // The moment the assignments are compared with is the one their `starts_at` came from. A suspended
  // person's row gives none: `person_of_account` (0032) already gives no person for their account, and an
  // actor read by id (the import's `--as`, a job's person) was not checked against the suspension before.
  const [here] = rowsOf<{ now: Date }>(
    await client.query('select now() as now from person where id = $1 and suspended_at is null', [
      id,
    ]),
  );
  if (here === undefined) return undefined;

  const assignments = rowsOf<AssignmentRecord>(
    await client.query(
      `select role, scope_type, season_id::text as season_id, region_id::text as region_id,
              team_id::text as team_id, public.team_season(team_id)::text as team_season, starts_at,
              ends_at, revoked_at, active, permission
       from role_assignment
       where person_id = $1 and (delegated_from is null or not public.delegation_rests(id))`,
      [id],
    ),
  );
  const names = [...new Set(assignments.map((row) => row.role))];
  const roles = new Map<string, RoleRecord>();
  if (names.length > 0) {
    const known = rowsOf<{ key: string; staff: boolean }>(
      await client.query('select key, staff from role where key = any($1::text[])', [names]),
    );
    const given = rowsOf<{
      role: string;
      permission: string;
      conditions: string[];
      reach: string;
    }>(
      await client.query(
        `select role, permission, conditions, reach
         from role_permission
         where role = any($1::text[])`,
        [names],
      ),
    );
    for (const role of known) {
      roles.set(role.key, {
        staff: role.staff,
        // As the tables hold them: `actorFrom` leaves out a grant whose condition or reach it does not
        // know.
        grants: given
          .filter((row) => row.role === role.key)
          .map((row) => ({
            permission: row.permission,
            conditions: row.conditions as HeldGrant['conditions'],
            reach: row.reach as HeldGrant['reach'],
          })),
      });
    }
  }
  return actorFrom({
    person: id,
    secondFactor: options.secondFactor,
    assignments: assignments
      .map(assignmentOf)
      .map((row) => (options.waiting === true ? { ...row, active: true } : row)),
    roles,
    now: here.now,
  });
}

/**
 * The actor a person is now, or nothing for a text that is no id, for an id with no person and for a
 * suspended person (`readActor`). Read in one transaction under a context that names the person and
 * nothing more, which the person's own policies answer: the moment of the database, the person's
 * assignments, and what the roles those name are and give. `secondFactor` is the caller's to say: a
 * session's, or a job's (docs/slices/P0-02c.md, decision 14). `waiting` is `readActor`'s.
 */
export async function loadActor(
  target: Queryable | Pool<Queryable>,
  person: string,
  options: { secondFactor: boolean; waiting?: boolean },
): Promise<Actor | undefined> {
  const id = normalId(person);
  if (id === undefined) return undefined;
  return withContext<Actor | undefined, Queryable>(
    target,
    { actor: ownContext({ person: id }) },
    (client) => readActor(client, id, options),
  );
}
