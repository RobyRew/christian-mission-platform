/**
 * The refusals of the teams of a season (docs/slices/P2-03.md). A message names its code and fields, never a
 * value a person typed.
 *
 * - `not_found`: no such season, location, team, member or person within reach, or a change no context made
 *   for `teams.manage` reaches (a person's row but their level, a team role by hand).
 * - `invalid`: the input does not pass; `fields` says which.
 * - `stale`: the location, the team or the opening of the season's teams changed since the caller read it.
 * - `taken`: the name is another location's or another team's of the season, or the location already has a
 *   team in the season; `fields` says which.
 * - `not_candidate`: the person is not accepted for the season.
 * - `self`: nobody places themselves, chooses their own function or sets their own level.
 * - `archived`: the teams of an archived season do not change.
 * - `in_use`: a team that has people, or once gave a role, is not removed.
 * - `known`: somebody knows their team already, so it is not closed again (docs/slices/P1-24.md, section 4).
 */

export type TeamErrorCode =
  | 'not_found'
  | 'invalid'
  | 'stale'
  | 'taken'
  | 'not_candidate'
  | 'self'
  | 'archived'
  | 'in_use'
  | 'known';

const MESSAGES: Readonly<Record<TeamErrorCode, string>> = {
  not_found: 'There is no such season, location, team or person within reach',
  invalid: 'The input does not pass',
  stale: 'The location or the team has changed since it was read',
  taken: 'The name or the location is taken',
  not_candidate: 'The person is not accepted for the season',
  self: 'Nobody places themselves or sets their own level',
  archived: 'The teams of an archived season do not change',
  in_use: 'The team has people, or gave a role',
  known: 'Somebody knows their team: it is not closed again',
};

export class TeamError extends Error {
  readonly code: TeamErrorCode;
  readonly fields?: string[];

  constructor(code: TeamErrorCode, fields?: string[]) {
    super(MESSAGES[code]);
    this.name = 'TeamError';
    this.code = code;
    if (fields !== undefined) this.fields = fields;
  }
}

/** What the driver says of a refused statement: its SQLSTATE and the constraint it names. */
interface DatabaseRefusal {
  code?: unknown;
  constraint?: unknown;
}

/** The field of the form a unique constraint or index of 0033_teams.sql stands for. */
const TAKEN: Readonly<Record<string, string>> = {
  location_name: 'name',
  team_name: 'name',
  team_location_once: 'location',
  team_member_once: 'person',
  team_member_one_team: 'person',
};

/** The refusal each named guard of 0033_teams.sql and 0066_team_access.sql stands for. */
const GUARDS: Readonly<Record<string, TeamErrorCode>> = {
  team_member_self: 'self',
  team_member_candidate: 'not_candidate',
  team_member_archived: 'archived',
  person_experience_guard: 'self',
  // 0066 (hardening review H2, P4-01): a team or, from 0089 on, an opening of an archived season.
  team_archived: 'archived',
  // 0089: an opening read before somebody else changed it, and one that would close a team somebody knows.
  team_opening_stale: 'stale',
  team_opening_known: 'known',
  // 0066 (P2-03.1 and P2-03.5): a change that is out of every hand's reach under teams.manage, as row
  // security keeps a row out of reach: a column of a person but the level, the level but through
  // `team_set_level`, and a team role but through the sync of its team. Unnamed, they were `invalid`, which
  // the pages tell as fields to correct.
  person_team_guard: 'not_found',
  role_assignment_team: 'not_found',
};

/** The field of an opening's form a named check of 0089_team_opening.sql stands for. */
const FIELDS: Readonly<Record<string, string>> = {
  team_opening_hour: 'opensAt',
  team_opening_way: 'way',
  team_opening_leaders_hour: 'leadersAt',
};

/**
 * The refusal a database error stands for, or nothing for one this module does not name: a unique name or
 * place (`taken`), a named guard of 0033, 0066 or 0089 (`self`, `not_candidate`, `archived`, `stale`, `known`,
 * `not_found`), another check (`invalid`), a
 * foreign key (`not_found` for a member's team or person, `in_use` for what still refers to a row), row
 * security (`not_found`: what the context does not reach is not there for it), and a value the database
 * cannot read (`invalid`). The driver's message is never passed on.
 */
export function teamRefusalOf(error: unknown): TeamError | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, constraint } = error as DatabaseRefusal;
  const name = typeof constraint === 'string' ? constraint : '';
  switch (code) {
    case '23505': {
      const field = TAKEN[name];
      return new TeamError('taken', field === undefined ? undefined : [field]);
    }
    case '23514': {
      const guard = GUARDS[name];
      const field = FIELDS[name];
      return new TeamError(guard ?? 'invalid', field === undefined ? undefined : [field]);
    }
    case '23503':
      return new TeamError(name.startsWith('team_member') ? 'not_found' : 'in_use');
    case '42501':
      return new TeamError('not_found');
    default:
      return typeof code === 'string' && code.startsWith('22')
        ? new TeamError('invalid')
        : undefined;
  }
}

/**
 * Runs `work` and turns a refusal of the database into a `TeamError`; anything else is thrown on as it came.
 * The caller's transaction is rolled back by whoever opened it.
 */
export async function refusing<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw teamRefusalOf(error) ?? error;
  }
}
