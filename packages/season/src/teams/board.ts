/**
 * The assignment board of a season (docs/slices/P2-03.md, TEA-02 to TEA-04): the people accepted for it, the
 * team and function of each, and what each team holds by function, age, language, level and wish. The reader
 * runs in a context made for `teams.read` or `teams.manage` that reaches the season; the writer in one made
 * for `teams.manage`. Raw SQL with bound values only. A drawing of the board records one read of personal
 * data; a change records the names of the fields it wrote.
 *
 * The database holds what a bug here must not break (0033_teams.sql, 0089_team_opening.sql): only an accepted
 * person is placed, once a season, never by themselves; an archived season does not change; whoever is moved has a
 * secret again; the roles of TEA-06 follow the functions of the teams that are open to their people.
 */
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';

import { refusing, TeamError } from './errors.ts';
import { FUNCTIONS, type Level, type TeamFunction } from './input.ts';
import { listTeams, type SeasonFacts, seasonFacts, type Team } from './teams.ts';

/** A person accepted for the season, with their place on the board. */
export interface Candidate {
  person: string;
  /** Their application for the season, by which a card leads to their own page. */
  application: string;
  givenName: string;
  familyName: string;
  /** Full years on the season's first day; null while either day is unknown. */
  age: number | null;
  minor: boolean;
  /**
   * Under 18, and no agreement of a parent stands: the server places nobody without one (0093_team_places.sql). Null for
   * whoever only reads the teams.
   */
  consentMissing: boolean | null;
  /** Keys of the application's list of languages. */
  languages: string[];
  otherLanguage: string | null;
  /** The region's id; null for a country of no region. */
  region: string | null;
  level: Level | null;
  serveWith: string | null;
  preferredLocation: string | null;
  returning: boolean;
  /** Their membership in the season: none until placed. */
  member: { id: string; team: string; function: TeamFunction; told: boolean } | null;
}

/** What a team holds, for the board's eye (TEA-03). */
export interface TeamStats {
  members: number;
  youngest: number | null;
  oldest: number | null;
  minors: number;
  /** How many speak each language, the most spoken first. */
  languages: { language: string; count: number }[];
  /** How many have each level, and how many none. */
  levels: Record<'1' | '2' | '3' | 'none', number>;
  /** The "serve with" wishes of its people. */
  wishes: { person: string; name: string; text: string }[];
}

export interface BoardTeam extends Team {
  members: Candidate[];
  stats: TeamStats;
}

export interface Board {
  season: SeasonFacts;
  teams: BoardTeam[];
  /** The accepted people in no team, by name. */
  unassigned: Candidate[];
  /** The members nobody has written to about their team: all before the opening, the changes after. */
  untold: number;
  regions: { id: string; key: string; name: Record<string, string> }[];
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

interface CandidateRow {
  person: string;
  application: string;
  consent_missing: boolean | null;
  given_name: string;
  family_name: string;
  age: number | null;
  minor: boolean;
  languages: string[];
  other_language: string | null;
  region: string | null;
  experience_level: number | null;
  serve_with: string | null;
  preferred_location: string | null;
  returnee: boolean;
  member: string | null;
  team: string | null;
  function: TeamFunction | null;
  notified_at: Date | null;
}

function levelOf(value: number | null): Level | null {
  return value === 1 || value === 2 || value === 3 ? value : null;
}

function candidateOf(row: CandidateRow): Candidate {
  return {
    person: row.person,
    application: row.application,
    givenName: row.given_name,
    familyName: row.family_name,
    age: row.age,
    minor: row.minor,
    consentMissing: row.consent_missing,
    languages: row.languages,
    otherLanguage: row.other_language,
    region: row.region,
    level: levelOf(row.experience_level),
    serveWith: row.serve_with,
    preferredLocation: row.preferred_location,
    returning: row.returnee,
    member:
      row.member === null || row.team === null || row.function === null
        ? null
        : {
            id: row.member,
            team: row.team,
            function: row.function,
            told: row.notified_at !== null,
          },
  };
}

/** What a team's members hold, counted. */
export function statsOf(members: readonly Candidate[]): TeamStats {
  const ages = members.map((member) => member.age).filter((age): age is number => age !== null);
  const languages = new Map<string, number>();
  for (const member of members) {
    for (const language of member.languages) {
      languages.set(language, (languages.get(language) ?? 0) + 1);
    }
  }
  const levels: TeamStats['levels'] = { '1': 0, '2': 0, '3': 0, none: 0 };
  for (const member of members) {
    levels[member.level === null ? 'none' : (String(member.level) as '1' | '2' | '3')] += 1;
  }
  return {
    members: members.length,
    youngest: ages.length === 0 ? null : Math.min(...ages),
    oldest: ages.length === 0 ? null : Math.max(...ages),
    minors: members.filter((member) => member.minor).length,
    languages: [...languages]
      .map(([language, count]) => ({ language, count }))
      .sort((one, other) => other.count - one.count || one.language.localeCompare(other.language)),
    levels,
    wishes: members.flatMap((member) =>
      member.serveWith === null
        ? []
        : [
            {
              person: member.person,
              name: `${member.givenName} ${member.familyName}`,
              text: member.serveWith,
            },
          ],
    ),
  };
}

/** The order of a roster: by function, then by family and given name. */
function byFunctionAndName(one: Candidate, other: Candidate): number {
  const rank = (candidate: Candidate): number =>
    candidate.member === null ? FUNCTIONS.length : FUNCTIONS.indexOf(candidate.member.function);
  return (
    rank(one) - rank(other) ||
    one.familyName.localeCompare(other.familyName) ||
    one.givenName.localeCompare(other.givenName)
  );
}

/**
 * The board of a season: its facts, its teams with their members and what they hold, the people in no
 * team, how many changes are not yet told, and the regions for the list of each region. `not_found` for a
 * season that is not there. Records one read of `team_candidate` with the season and the number of people.
 */
export async function readBoard(client: Queryable, season: string): Promise<Board> {
  const facts = await seasonFacts(client, season);
  const teams = await listTeams(client, season);
  const people = rowsOf<CandidateRow>(
    await client.query(
      `select c.person::text as person, c.given_name, c.family_name, c.age, c.minor, c.languages,
              c.other_language, c.region::text as region, c.experience_level, c.serve_with,
              c.preferred_location, c.returnee, more.application::text as application, more.consent_missing,
              m.id::text as member, m.team_id::text as team, m.function, m.notified_at
         from team_candidates($1) c
         join team_people($1) more on more.person = c.person
         left join team_member m on m.person_id = c.person and m.season_id = $1
        order by fold_text(c.family_name), fold_text(c.given_name), c.person`,
      [season],
    ),
  ).map(candidateOf);
  const regions = rowsOf<{ id: string; key: string; name: Record<string, string> }>(
    await client.query(`select id::text as id, key, name from region order by position, key`),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'team_candidate',
    filter: { season },
    rowCount: people.length,
  });

  const boardTeams = teams.map((team) => {
    const members = people
      .filter((person) => person.member?.team === team.id)
      .sort(byFunctionAndName);
    return { ...team, members, stats: statsOf(members) };
  });
  return {
    season: facts,
    teams: boardTeams,
    unassigned: people.filter((person) => person.member === null),
    untold: people.filter((person) => person.member !== null && !person.member.told).length,
    regions,
  };
}

/**
 * Sets the experience level of a person accepted for the season, or clears it (TEA-02). A person the
 * context does not reach for the teams is `not_found`; the actor themselves is `self`.
 */
export async function setLevel(
  client: Queryable,
  change: { person: string; level: Level | null },
): Promise<void> {
  // Through the owner's function of 0066: a context made for teams.manage reads and writes no column of a
  // person itself, so that it changes the level and nothing else.
  const [changed] = rowsOf<{ changed: boolean }>(
    await refusing(() =>
      client.query(`select team_set_level($1::uuid, $2::smallint) as changed`, [
        change.person,
        change.level,
      ]),
    ),
  );
  if (changed?.changed !== true) throw new TeamError('not_found');
  await recordChange(client, {
    action: 'person.level',
    entity: 'person',
    entityId: change.person,
    fields: ['experience_level'],
  });
}
