/**
 * What the teams' pages read (docs/slices/P2-03.md), each in one transaction under the context of a permission of the
 * reader's: for the teams of a season and for one of them `teams.manage` where they hold it, else `teams.read`, by which
 * their routes are guarded and which is not told whether a parent has agreed (`team_people` of 0093_team_places.sql);
 * `teams.manage` for the locations, the person's own context for their team page. The rules are
 * `@platform/season/teams/*`; nothing here decides access beyond saying whether the reader may also change
 * what they read, which only decides whether a form is drawn: the post is guarded on its own. A team's tasks and its
 * cash are read each under its own permission, and left out where the reader does not hold it (`loadTeamWork`).
 */
import { type Actor, authorize, contextsFor, isPlain } from '@platform/core/access/authorize';
import { type Board, type BoardTeam, readBoard } from '@platform/season/teams/board';
import { TeamError } from '@platform/season/teams/errors';
import {
  listLocations,
  type Location,
  type PlaceSeason,
  seasonsOfLocations,
} from '@platform/season/teams/locations';
import { placesBefore } from '@platform/season/teams/make';
import { readOpening, type TeamOpening } from '@platform/season/teams/opening';
import { type OwnTeam, readOwnTeams } from '@platform/season/teams/portal';
import { listTeams, seasonFacts, type Team } from '@platform/season/teams/teams';
import { type OpeningDays, readOpeningDays } from '@platform/season/teams/when';
import { type ListedTask, listTasks } from '@platform/season/tasks/tasks';
import { listAdvances } from '@platform/season/finance/advances';
import { listExpenses } from '@platform/season/finance/expenses';
import { type Cash, cashOf } from '@platform/season/finance/summary';
import { readTeamTravel, type TravelDetails } from '@platform/apply/trip/travel';
import { withContext } from '@platform/db/context';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';
import { failure } from '../staff/refusal.ts';
import { loadTshirtsPage, type TshirtsPage } from '../trip/load.ts';

/** Whether the actor holds `teams.manage` plainly for the season. */
export function managesSeason(actor: Actor, season: string): boolean {
  return isPlain(authorize(actor, 'teams.manage', { season }));
}

/** The permission the reader sees the teams by. */
function readingAs(actor: Actor, season: string): 'teams.manage' | 'teams.read' {
  return managesSeason(actor, season) ? 'teams.manage' : 'teams.read';
}

export interface TeamsPage {
  board: Board;
  /** Whether the teams are a secret still, and how many have opened theirs. */
  opening: TeamOpening;
  /** The season's clock and the days its opening is planned by. */
  days: OpeningDays;
  locations: Location[];
  manage: boolean;
}

/** The teams of a season, its people and its opening. */
export async function loadTeamsPage(
  pool: pg.Pool,
  actor: Actor,
  season: string,
): Promise<TeamsPage> {
  return asStaff(pool, actor, readingAs(actor, season), async (client) => ({
    board: await readBoard(client, season),
    opening: await readOpening(client, season),
    days: await readOpeningDays(client, season),
    locations: await listLocations(client),
    manage: managesSeason(actor, season),
  }));
}

/**
 * Whether the teams are out, by the words of the opening: everybody may know theirs, or a page that is not of the teams
 * may name one beside a person (docs/slices/P1-24.md, rule 5).
 */
export function isOut(opening: TeamOpening): boolean {
  return (
    opening.participants === 'placed' ||
    (opening.opensAt !== null && opening.opensAt <= opening.now) ||
    opening.endedAt !== null ||
    (opening.teams > 0 && opening.teamsOut === opening.teams)
  );
}

/** The teams somebody can be moved to, as a page that is not theirs draws them. */
export interface MoveTargets {
  teams: Team[];
  /** The leaders of each team by name, and only once the teams are out. */
  leaders: ReadonlyMap<string, string[]>;
  out: boolean;
  archived: boolean;
}

/** The leaders of each team, by the id of the team. */
export function leadersOf(teams: readonly BoardTeam[]): Map<string, string[]> {
  return new Map(
    teams.map((team) => [
      team.id,
      team.members
        .filter((person) => person.member?.function === 'leader')
        .map((person) =>
          [person.givenName, person.familyName].filter((part) => part !== '').join(' '),
        ),
    ]),
  );
}

/**
 * The teams of a season for the list of people, under `teams.manage`. Who leads is read, and so recorded, only once the
 * teams are out: before that the page says how many places are left and nobody's name.
 */
export async function loadMoveTargets(
  pool: pg.Pool,
  actor: Actor,
  season: string,
): Promise<MoveTargets> {
  return asStaff(pool, actor, 'teams.manage', async (client) => {
    const facts = await seasonFacts(client, season);
    const out = isOut(await readOpening(client, season));
    const archived = facts.state === 'archived';
    if (!out) return { teams: await listTeams(client, season), leaders: new Map(), out, archived };
    const board = await readBoard(client, season);
    return { teams: board.teams, leaders: leadersOf(board.teams), out, archived };
  });
}

/** The most places of last year a season without a team offers. */
const MOST_BEFORE = 12;

/**
 * Where a team was in the season before, for one that has none yet, under `teams.manage`. The page is drawn without them
 * when they cannot be read.
 */
export async function loadPlacesBefore(
  pool: pg.Pool,
  actor: Actor,
  season: string,
  requestId: string,
): Promise<{ id: string; name: string }[]> {
  try {
    return await asStaff(pool, actor, 'teams.manage', (client) =>
      placesBefore(client, season, MOST_BEFORE),
    );
  } catch (error) {
    failure(error, 'places before not read', { requestId, page: 'teams' });
    return [];
  }
}

/** The T-shirts to order, for their sheet over the teams; nothing when they cannot be read. */
export async function loadShirts(
  pool: pg.Pool,
  actor: Actor,
  season: string,
  requestId: string,
): Promise<TshirtsPage | undefined> {
  try {
    return await loadTshirtsPage(pool, actor, season);
  } catch (error) {
    failure(error, 'T-shirts not read', { requestId, page: 'teams' });
    return undefined;
  }
}

export interface TeamPage {
  board: Board;
  team: BoardTeam;
  /** What a paper of the page says first (docs/slices/P1-24.md, rule 5). */
  opening: TeamOpening;
  days: OpeningDays;
  locations: Location[];
  manage: boolean;
}

/** One team of a season with its people; `not_found` for a team of no such season. */
export async function loadTeamPage(
  pool: pg.Pool,
  actor: Actor,
  season: string,
  team: string,
): Promise<TeamPage> {
  return asStaff(pool, actor, readingAs(actor, season), async (client) => {
    const board = await readBoard(client, season);
    const found = board.teams.find((each) => each.id === team);
    if (found === undefined) throw new TeamError('not_found');
    return {
      board,
      team: found,
      opening: await readOpening(client, season),
      days: await readOpeningDays(client, season),
      locations: await listLocations(client),
      manage: managesSeason(actor, season),
    };
  });
}

/** What a team's page says of its work beside its people. */
export interface TeamWork {
  /** Its tasks, for whoever gives those of the season (`tasks.manage`); nothing for anybody else. */
  tasks: ListedTask[] | undefined;
  /** Its cash by currency and who was handed it, for whoever reads the season's money (`money.view`). */
  cash: { lines: Cash[]; holders: string[] } | undefined;
}

/**
 * The tasks and the cash of a team, each under its own permission and in a transaction of its own
 * (docs/slices/P1-22.md, 3.5). A part that cannot be read is left out and written down: the people of the team are drawn
 * without it.
 */
export async function loadTeamWork(
  pool: pg.Pool,
  actor: Actor,
  { season, team }: { season: string; team: string },
  requestId: string,
): Promise<TeamWork> {
  const read = async <T>(
    permission: 'tasks.manage' | 'money.view',
    work: (client: pg.PoolClient) => Promise<T>,
  ): Promise<T | undefined> => {
    if (!isPlain(authorize(actor, permission, { season }))) return undefined;
    try {
      return await asStaff(pool, actor, permission, work);
    } catch (error) {
      failure(error, 'work of a team not read', { requestId, page: 'teams.team' });
      return undefined;
    }
  };
  return {
    tasks: await read('tasks.manage', (client) =>
      listTasks(client, { season, team }, actor.person),
    ),
    cash: await read('money.view', async (client) => {
      const advances = await listAdvances(client, season, team);
      const holds = advances.filter((each) => each.confirmedAt !== null && each.voidedAt === null);
      return {
        lines: cashOf(advances, await listExpenses(client, season, { team })),
        holders: [...new Set(holds.map((each) => each.leader))],
      };
    }),
  };
}

/** A place of the settings, with the seasons it had a team in, the latest first. */
export interface PlaceRow extends Location {
  seasons: readonly PlaceSeason[];
}

/** The places the teams go to, under `teams.manage` where the actor holds it. */
export async function loadPlaces(pool: pg.Pool, actor: Actor): Promise<PlaceRow[]> {
  return asStaff(pool, actor, 'teams.manage', async (client) => {
    const seasons = await seasonsOfLocations(client);
    return (await listLocations(client)).map((place) => ({
      ...place,
      seasons: seasons.get(place.id) ?? [],
    }));
  });
}

/** The person's own teams that are open to them, in their own context. */
export async function loadOwnTeams(pool: pg.Pool, person: string): Promise<OwnTeam[]> {
  return asOwn(pool, person, (client) => readOwnTeams(client, person));
}

/**
 * Whether the actor reads the travel of a team's members (docs/slices/P2-15.md, choices 3 and 4): they hold
 * `applications.read` for the team plainly or under `assignments_published` alone, which the database finds
 * true itself (policy `travel_details_team`).
 */
export function readsTeamTravel(
  actor: Actor | undefined,
  team: { season: string; team: string },
): boolean {
  if (actor === undefined) return false;
  const decision = authorize(actor, 'applications.read', { season: team.season, team: team.team });
  return (
    decision.allowed &&
    decision.alternatives.some((way) =>
      way.conditions.every((condition) => condition === 'assignments_published'),
    )
  );
}

/**
 * The travel of the members of each team the actor reads it for, by team and then by person. A team is read
 * under the context of the way the actor holds `applications.read` for it (docs/slices/P2-15.md, choice 4):
 * the plain context where they hold it plainly for the team, else the context held under
 * `assignments_published`, which carries the teams their Team Leader role names. One transaction for each
 * of the two that is needed. A team the actor does not read it for is not in the map; a member without
 * travel details is not in their team's.
 *
 * The read used to run under the first context of `contextsFor` that fitted `assignments_published`, which
 * is the plain one whenever the actor holds the permission plainly anywhere: a Regional Coordinator leading a
 * team then read the team's travel under their region alone, and members of other regions were drawn as
 * having given none (hardening review H2, P2-04.3).
 */
export async function loadTeamTravel(
  pool: pg.Pool,
  actor: Actor | undefined,
  teams: readonly OwnTeam[],
): Promise<Map<string, Map<string, TravelDetails>>> {
  const found = new Map<string, Map<string, TravelDetails>>();
  if (actor === undefined) return found;
  const byConditions = new Map<string, OwnTeam[]>();
  for (const team of teams) {
    const key = travelWayOf(actor, { season: team.season.id, team: team.team });
    if (key === undefined) continue;
    byConditions.set(key, [...(byConditions.get(key) ?? []), team]);
  }
  const contexts = contextsFor(actor, 'applications.read');
  for (const [key, led] of byConditions) {
    const context = contexts.find((candidate) => candidate.conditions.join(',') === key);
    if (context === undefined) continue;
    const read = await withContext<[string, Map<string, TravelDetails>][], pg.PoolClient>(
      pool,
      { actor: context },
      async (client) => {
        const travels: [string, Map<string, TravelDetails>][] = [];
        for (const team of led) {
          const members = team.roster.map((entry) => entry.person);
          travels.push([team.team, await readTeamTravel(client, team.season.id, members)]);
        }
        return travels;
      },
    );
    for (const [team, travel] of read) found.set(team, travel);
  }
  return found;
}

/**
 * The conditions, joined as `contextsFor` keys its contexts, of the way the actor reads a team's travel:
 * '' for a plain way, 'assignments_published' for the Team Leader's; nothing when they read it by neither.
 */
function travelWayOf(actor: Actor, team: { season: string; team: string }): string | undefined {
  const decision = authorize(actor, 'applications.read', { season: team.season, team: team.team });
  if (!decision.allowed) return undefined;
  const keys = decision.alternatives
    .filter((way) => way.conditions.every((condition) => condition === 'assignments_published'))
    .map((way) => [...new Set(way.conditions)].sort().join(','));
  return keys.includes('') ? '' : keys[0];
}
