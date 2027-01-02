/**
 * The day of a leader's own team as its page reads it (docs/slices/P1-22.md, question 7), under `programme.manage` whose
 * condition the route holds: the database gives the leader's teams once each is open for its members, and what their
 * day reads, never another team's own.
 */
import {
  type Actor,
  authorize,
  contextsFor,
  isPlain,
  plainContext,
} from '@platform/core/access/authorize';
import { dayIn } from '@platform/core/season/time';
import { withContext } from '@platform/db/context';
import { EventError } from '@platform/season/events/errors';
import {
  type ProgrammeTeam,
  programmeTeams,
  readTeamDay,
  type TeamHour,
} from '@platform/season/events/programme';
import type pg from 'pg';

import { withQuery } from '../staff/paths.ts';

import type { Opens } from './office.ts';
import { TEAM_DAY_PATH } from './paths.ts';

/**
 * Runs `work` in the context a Team Leader's role gives for `programme.manage`, found by its one condition, as the
 * leader's other reads are (../leader/load.ts): it reaches their own teams and nothing of any other role they hold.
 * `asStaffHolding` takes only a permission held for the whole organisation, which no leader's is. Whoever leads none and
 * holds the permission plainly, by a role made for it, has the teams of that role; anybody else a context that opens
 * nothing.
 */
export function asLeader<T>(
  pool: pg.Pool,
  actor: Actor,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const context =
    contextsFor(actor, 'programme.manage').find(
      ({ conditions }) => conditions.join(',') === 'assignments_published',
    ) ?? plainContext(actor, 'programme.manage');
  return withContext<T, pg.PoolClient>(pool, { actor: context }, work);
}

export interface TeamDay {
  teams: ProgrammeTeam[];
  /** The team whose day it is; none before a team of theirs is open. */
  team: ProgrammeTeam | undefined;
  day: string;
  today: string;
  hours: TeamHour[];
}

/** The day a team's page opens at: today while the mission is on, else its first day, else today. */
function firstDay(team: ProgrammeTeam, today: string): string {
  const { startsOn, endsOn } = team;
  if (startsOn === null || endsOn === null) return today;
  return today < startsOn || today > endsOn ? startsOn : today;
}

/** The day `day` of the team `team`, or of the first that is open to its leader. */
export async function loadTeamDay(
  pool: pg.Pool,
  actor: Actor,
  asked: { team: string | undefined; day: string | undefined },
  now: Date,
): Promise<TeamDay> {
  return asLeader(pool, actor, async (client) => {
    const teams = await programmeTeams(client);
    const team = teams.find((each) => each.id === asked.team) ?? teams[0];
    const today =
      (team === undefined ? null : dayIn(now, team.timeZone)) ?? now.toISOString().slice(0, 10);
    const day = asked.day ?? (team === undefined ? today : firstDay(team, today));
    return {
      teams,
      team,
      day,
      today,
      hours: team === undefined ? [] : await readTeamDay(client, { team: team.id, day }),
    };
  });
}

/**
 * Whether `keeper`, who keeps events somewhere, changes this day in the office's calendar and not here: when they keep
 * those of the team's season, or lead no team that is open. A Regional Coordinator and the Coordinator of another season
 * do not reach the programme of the team they lead there.
 */
export function keptInCalendar(keeper: Actor, team: ProgrammeTeam | undefined): boolean {
  return team === undefined || isPlain(authorize(keeper, 'events.manage', { season: team.season }));
}

/**
 * The team a post of the page is for: the one its address names, which has to be one of the leader's, or the only one
 * they have. A page drawn for one team never writes in the day of another.
 */
export function teamPosted(
  { teams, team }: Pick<TeamDay, 'teams' | 'team'>,
  asked: string | undefined,
): ProgrammeTeam {
  const named = asked === undefined ? teams.length === 1 : team?.id === asked;
  if (!named || team === undefined) throw new EventError('not_found');
  return team;
}

/** An address of the page: the day, the team it is of, and what it opens. */
export function teamDayPath(
  url: URL,
  { team, day }: Pick<TeamDay, 'team' | 'day'>,
  opens: Opens = {},
): string {
  return withQuery(TEAM_DAY_PATH, url, {
    ...(team === undefined ? {} : { team: team.id }),
    day,
    ...opens,
  });
}
