/**
 * What only the leader of a team reads of it (docs/slices/P1-22.md, 3.11 and 3.13): the numbers of their people, the
 * notes of the days, and the health needs of the team, which are read by a press alone and never as the page is opened.
 *
 * The numbers and the health are read in the context the Team Leader's role gives for them, found by its one condition:
 * somebody who leads a team and works in the office besides reads their own team here as its leader, and nothing by their
 * other role. What the context opens is said by the database again (0100_leader_day.sql).
 */
import { readTeamHealth, type TeamHealth } from '@platform/apply/staff/sensitive';
import { type AccessContext, type Actor, contextsFor } from '@platform/core/access/authorize';
import type { Condition, PermissionKey } from '@platform/core/access/catalogue';
import type { SeasonState } from '@platform/core/season/states';
import { withContext } from '@platform/db/context';
import { type DayNote, readOwnDays, readTeamDays, type TeamDays } from '@platform/season/teams/day';
import { readTeamPhones } from '@platform/season/teams/phones';
import type { OwnTeam } from '@platform/season/teams/portal';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { appKeyRing } from '../../keys.ts';
import type { AppSettings } from '../../settings.ts';
import { asStaff } from '../../staff.ts';
import { failure } from '../staff/refusal.ts';

/** The team as its leader's reads name it. */
type Led = Pick<OwnTeam, 'team' | 'season' | 'function' | 'secret' | 'leaderWaits'>;

/** The leader of a team that is open for its members, whose role waits for nothing. */
function leads(team: Led): boolean {
  return team.function === 'leader' && !team.secret && !team.leaderWaits;
}

/** The context in which the actor holds `permission` for the team by `condition` alone; none when they do not. */
function contextOf(
  actor: Actor | undefined,
  permission: PermissionKey,
  condition: Condition,
  team: Led,
): AccessContext | undefined {
  if (actor === undefined || !leads(team)) return undefined;
  return contextsFor(actor, permission).find(
    (each) => each.conditions.join(',') === condition && each.teams.includes(team.team),
  );
}

/** The number of each person of the team who gave one, by the person; none for anybody but its leader. */
export async function loadTeamPhones(
  pool: pg.Pool,
  actor: Actor | undefined,
  team: OwnTeam,
): Promise<ReadonlyMap<string, string>> {
  const context = contextOf(actor, 'applications.read', 'assignments_published', team);
  if (context === undefined) return new Map();
  return withContext<Map<string, string>, pg.PoolClient>(pool, { actor: context }, (client) =>
    readTeamPhones(client, team.team),
  );
}

/** The notes of the team for its leader, and the day that may be written of now; nothing for anybody else. */
export async function loadOwnDays(
  pool: pg.Pool,
  person: string,
  team: OwnTeam,
): Promise<TeamDays | undefined> {
  if (!leads(team)) return undefined;
  return asOwn(pool, person, (client) => readOwnDays(client, team.team));
}

/** The same by the id of the team, for Today, which knows that the person leads it. */
export function loadEvening(pool: pg.Pool, person: string, team: string): Promise<TeamDays> {
  return asOwn(pool, person, (client) => readOwnDays(client, team));
}

/** The same with the clock of the season, for the card alone, which a refused note is drawn on; nothing for another team. */
export function loadDayAgain(
  pool: pg.Pool,
  person: string,
  team: string,
): Promise<{ days: TeamDays; timeZone: string; now: Date } | undefined> {
  return asOwn(pool, person, async (client) => {
    const { rows } = await client.query<{ time_zone: string; at: Date }>(
      `select s.time_zone, now() as at
         from own_teams() o join season s on s.id = o.season
        where o.team::text = $1 and o.function = 'leader'`,
      [team],
    );
    const [season] = rows;
    if (season === undefined) return undefined;
    return { days: await readOwnDays(client, team), timeZone: season.time_zone, now: season.at };
  });
}

/**
 * The notes of a team for whoever reads the season's teams, in a transaction of its own; the page of the team is drawn
 * without them when they cannot be read.
 */
export async function loadTeamDays(
  pool: pg.Pool,
  actor: Actor,
  team: string,
  requestId: string,
): Promise<DayNote[]> {
  try {
    return await asStaff(pool, actor, 'teams.read', (client) => readTeamDays(client, team));
  } catch (error) {
    failure(error, 'days of a team not read', { requestId, page: 'teams.team' });
    return [];
  }
}

/** What the page of an open team has for its leader alone, beside what every member reads. */
export interface LeaderPart {
  phones: ReadonlyMap<string, string>;
  days: TeamDays | undefined;
  /** The page has the row of the team's health. */
  health: boolean;
}

export const NO_LEADER_PART: LeaderPart = { phones: new Map(), days: undefined, health: false };

/**
 * The same for the page of `team`: nothing for anybody but its leader. The team is drawn without the numbers or without
 * the notes when they cannot be read, and the failure is logged.
 */
export async function loadLeaderPart(
  pool: pg.Pool,
  person: string,
  actor: Actor | undefined,
  team: OwnTeam,
  where: { requestId: string; page: string },
): Promise<LeaderPart> {
  if (!leads(team)) return NO_LEADER_PART;
  const without = <T>(label: string, empty: T, read: Promise<T>): Promise<T> =>
    read.catch((error: unknown) => {
      failure(error, label, where);
      return empty;
    });
  return {
    phones: await without<ReadonlyMap<string, string>>(
      'phones of a team not read',
      new Map<string, string>(),
      loadTeamPhones(pool, actor, team),
    ),
    days: await without('days of a team not read', undefined, loadOwnDays(pool, person, team)),
    health: mayOpenHealth(actor, team),
  };
}

/** The states of a season in which a leader opens the health of their team. */
const HEALTH_STATES: ReadonlySet<SeasonState> = new Set(['preparation', 'in_mission']);

function healthContext(actor: Actor | undefined, team: Led): AccessContext | undefined {
  if (!HEALTH_STATES.has(team.season.state)) return undefined;
  return contextOf(actor, 'applications.read_medical', 'season_in_preparation_or_mission', team);
}

/**
 * Whether the page of the team has the row of its health. It says who asks and nothing of the answers: the row is the
 * same for a team without a need.
 */
export function mayOpenHealth(actor: Actor | undefined, team: Led): boolean {
  return healthContext(actor, team) !== undefined;
}

/** The health of the team as a press opened it: `refused` when it may not be, `failed` when it could not be read. */
export type OpenedHealth =
  { state: 'open'; people: readonly TeamHealth[] } | { state: 'refused' } | { state: 'failed' };

/**
 * Opens the health of the team for its leader. The ring of keys is loaded before the transaction begins, as every read
 * of a sealed answer has it (docs/slices/P1-12.md, ruling 31); a line of the record is written for each person opened,
 * in the same transaction as the reading.
 */
export async function openTeamHealth(
  pool: pg.Pool,
  settings: Pick<AppSettings, 'database' | 'masterKey'>,
  actor: Actor | undefined,
  team: OwnTeam,
  where: { requestId: string; page: string },
): Promise<OpenedHealth> {
  const context = healthContext(actor, team);
  if (context === undefined) return { state: 'refused' };
  try {
    const holder = appKeyRing(settings);
    if (holder === undefined) throw new Error('The deployment holds no master key');
    const ring = await holder.ring();
    const people = await withContext<TeamHealth[], pg.PoolClient>(
      pool,
      { actor: context },
      (client) => readTeamHealth(client, ring, team.team),
    );
    return { state: 'open', people };
  } catch (error) {
    failure(error, 'health of a team not opened', where);
    return { state: 'failed' };
  }
}
