/**
 * The two locks of a season's teams (docs/slices/P1-24.md, sections 2 and 4): the office opens, then each person opens
 * their own. What a person may know is decided by `team_open_to` of 0089_team_opening.sql and by nothing here: these
 * functions carry a question to the database, or an act of the office, and give what came back.
 *
 * The readers of a person's own (`readOwnDoors`, `openOwnTeam`) run in a context of their own, made for no permission;
 * the acts of the office in one made for `teams.manage` that reaches the season. Raw SQL with bound values only.
 */
import { normalId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';

import { refusing, TeamError } from './errors.ts';
import type { TeamFunction } from './input.ts';
import { seasonFacts } from './teams.ts';

/** What a person is told of their team in a season they are accepted for. */
export interface TeamDoor {
  season: string;
  /** `none` once the hour has come and they have no team; until then they are `closed`, as everybody is. */
  state: 'closed' | 'ready' | 'open' | 'none';
  /** The hour, only while it is ahead and the office shows it. */
  opensAt: Date | null;
  /** The clock of the database, by which the hour counts. */
  now: Date;
}

/** Who among the participants may know, and who among the leaders and assistants (section 2.1). */
export type ParticipantsKnow = 'secret' | 'placed';
export type LeadersKnow = 'with_all' | 'before' | 'placed';
/** How the office opens the teams: at an hour, now, or one by one on a big screen. */
export type OpeningWay = 'hour' | 'now' | 'room';

/** The opening of a season, with what the office's page says of it. The counts name nobody. */
export interface TeamOpening {
  participants: ParticipantsKnow;
  leaders: LeadersKnow;
  /** Null while nothing is planned. */
  way: OpeningWay | null;
  opensAt: Date | null;
  countdown: boolean;
  leadersAt: Date | null;
  endedAt: Date | null;
  /** Teams are being opened one by one, and the evening has not been ended. */
  evening: boolean;
  /** Given back with the next change; 0 for a season nobody has planned anything for. */
  version: number;
  now: Date;
  /** Until when an Undo leaves no trace: the thirty seconds of "now", or of the last team opened by hand. */
  undoUntil: Date | null;
  /** Whether a closing would be taken: nobody knows a team it would close; leaders who knew before the others keep it. */
  closable: boolean;
  /** The accepted people in no team. */
  waiting: number;
  people: number;
  opened: number;
  told: number;
  teams: number;
  /** The teams that are open for everybody. */
  teamsOut: number;
  /** The teams without a leader, and the memberships of people without a verified address. */
  leaderless: string[];
  unreachable: string[];
}

/** A person of a team, and whether they have opened it, for whoever manages the teams. */
export interface OpeningOf {
  member: string;
  person: string;
  givenName: string;
  familyName: string;
  team: string;
  function: TeamFunction;
  state: 'closed' | 'ready' | 'open';
  openedAt: Date | null;
  /** By their own press, or by the morning after the season's first day in its place. */
  how: 'pressed' | 'day' | null;
  toldAt: Date | null;
  /** When they had opened it before it was closed again. */
  knewAt: Date | null;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The person's own seasons with the word for each, the newest first, in their own context. */
export async function readOwnDoors(client: Queryable): Promise<TeamDoor[]> {
  return rowsOf<{ season: string; state: TeamDoor['state']; opens_at: Date | null; at: Date }>(
    await client.query(`select season::text as season, state, opens_at, at from own_team_doors()`),
  ).map((row) => ({ season: row.season, state: row.state, opensAt: row.opens_at, now: row.at }));
}

/**
 * The press: opens the person's own team of the season, in their own context, and says whether it is open. The answer
 * is the same for an hour that has not come, for no team and for a text that is no season; nothing is written then.
 */
export async function openOwnTeam(client: Queryable, season: string): Promise<boolean> {
  const id = normalId(season);
  if (id === undefined) return false;
  const [row] = rowsOf<{ open: boolean }>(
    await client.query('select team_open_mine($1) as open', [id]),
  );
  return row?.open === true;
}

/** The opening of the season, in a context made for `teams.read` or `teams.manage`; `not_found` out of its reach. */
export async function readOpening(client: Queryable, season: string): Promise<TeamOpening> {
  const [row] = rowsOf<{
    participants: ParticipantsKnow;
    leaders: LeadersKnow;
    way: OpeningWay | null;
    opens_at: Date | null;
    countdown: boolean;
    leaders_at: Date | null;
    ended_at: Date | null;
    evening: boolean;
    version: number;
    at: Date;
    undo_until: Date | null;
    closable: boolean;
    waiting: number;
    people: number;
    opened: number;
    told: number;
    teams: number;
    teams_out: number;
    leaderless: string[];
    unreachable: string[];
  }>(
    await client.query(
      `select participants, leaders, way, opens_at, countdown, leaders_at, ended_at, evening, version, at, undo_until,
              closable, waiting, people, opened, told, teams, teams_out, leaderless::text[] as leaderless,
              unreachable::text[] as unreachable
         from team_opening_read($1)`,
      [season],
    ),
  );
  if (row === undefined) throw new TeamError('not_found');
  return {
    participants: row.participants,
    leaders: row.leaders,
    way: row.way,
    opensAt: row.opens_at,
    countdown: row.countdown,
    leadersAt: row.leaders_at,
    endedAt: row.ended_at,
    evening: row.evening,
    version: row.version,
    now: row.at,
    undoUntil: row.undo_until,
    closable: row.closable,
    waiting: row.waiting,
    people: row.people,
    opened: row.opened,
    told: row.told,
    teams: row.teams,
    teamsOut: row.teams_out,
    leaderless: row.leaderless,
    unreachable: row.unreachable,
  };
}

/** What the sheet of an opening asks. */
export interface OpeningPlan {
  season: string;
  way: OpeningWay;
  /** The hour of `hour`; ignored by the other two. */
  opensAt?: Date | null;
  countdown?: boolean;
  /**
   * An hour of the leaders and assistants before the others: it lets them know first in this season. Left out, theirs
   * is taken off the plan, unless it has come and one of them has opened their team.
   */
  leadersAt?: Date | null;
  /** The version the page was drawn from (`readOpening`). */
  version: number;
}

/** Whether the season is there and not archived: the refusal is said before anything is written. */
async function refuseClosedSeason(client: Queryable, season: string): Promise<void> {
  if ((await seasonFacts(client, season)).state === 'archived') throw new TeamError('archived');
}

/**
 * Plans an opening, moves its hour, or opens the teams now, which is in thirty seconds, and gives the new version. An
 * hour that is not ahead by the clock of the database is `invalid` on `opensAt`, leaders after the others `invalid` on
 * `leadersAt`, a plan somebody changed meanwhile `stale`, and one that closes a team somebody knows `known`.
 *
 * An hour of the leaders that was chosen less than thirty seconds ahead is held to the microsecond, and a `Date` has
 * milliseconds. Given back as it was read it was another hour: moving the others' closed the leaders again, or was
 * refused once one of them had opened. So the hour that is held is given back when it is the same millisecond.
 */
export async function planOpening(client: Queryable, plan: OpeningPlan): Promise<number> {
  await refuseClosedSeason(client, plan.season);
  const [row] = rowsOf<{ version: number }>(
    await refusing(() =>
      client.query(
        `select team_opening_set($1, $2, $3, $4,
                  coalesce((select o.leaders_at from team_opening o
                             where o.season_id = $1
                               and abs(extract(epoch from o.leaders_at - $5::timestamptz)) < 0.001), $5), $6) as version`,
        [
          plan.season,
          plan.way,
          plan.way === 'hour' ? (plan.opensAt ?? null) : null,
          plan.countdown ?? false,
          plan.leadersAt ?? null,
          plan.version,
        ],
      ),
    ),
  );
  await recordChange(client, {
    action: plan.way === 'now' ? 'team_opening.open' : 'team_opening.plan',
    entity: 'team_opening',
    entityId: plan.season,
    fields: ['way', 'opens_at', 'countdown', 'leaders_at'],
  });
  return row?.version ?? plan.version;
}

/**
 * Sets the two choices of the season, in a context made for `teams.manage` or `seasons.manage`, and gives the version.
 * Back to a secret is `known` once somebody has been told.
 */
export async function chooseWhoKnows(
  client: Queryable,
  choice: {
    season: string;
    participants: ParticipantsKnow;
    leaders: LeadersKnow;
    version: number;
  },
): Promise<number> {
  await refuseClosedSeason(client, choice.season);
  const [row] = rowsOf<{ version: number }>(
    await refusing(() =>
      client.query(`select team_opening_choose($1, $2, $3, $4) as version`, [
        choice.season,
        choice.participants,
        choice.leaders,
        choice.version,
      ]),
    ),
  );
  const version = row?.version ?? choice.version;
  if (version !== choice.version) {
    await recordChange(client, {
      action: 'team_opening.choose',
      entity: 'team_opening',
      entityId: choice.season,
      fields: ['participants', 'leaders'],
    });
  }
  return version;
}

/** The record of a team opened by itself. */
function recordTeam(client: Queryable, team: string): Promise<void> {
  return recordChange(client, {
    action: 'team.open',
    entity: 'team',
    entityId: team,
    fields: ['opened_at'],
  });
}

/** Opens one team for its people; false when it was open for everybody already. */
export async function openTeam(client: Queryable, team: string): Promise<boolean> {
  const [row] = rowsOf<{ opened: boolean }>(
    await refusing(() => client.query(`select team_open($1) as opened`, [team])),
  );
  if (row?.opened !== true) return false;
  await recordTeam(client, team);
  return true;
}

/**
 * The next team of an evening on the big screen: the database opens one, by chance, of the teams with people that are
 * not open yet, and this gives its id; null when none is left. `out` is how many were open when the page was drawn
 * (`teamsOut`): with another number a press sent twice is `stale` and opens nothing.
 */
export async function openNextTeam(
  client: Queryable,
  season: string,
  out: number,
): Promise<string | null> {
  const [row] = rowsOf<{ team: string | null }>(
    await refusing(() =>
      client.query(`select team_open_next($1, $2)::text as team`, [season, out]),
    ),
  );
  const team = row?.team ?? null;
  if (team !== null) await recordTeam(client, team);
  return team;
}

/** Ends the evening: its emails and notices leave from here on. False when none was going on. */
export async function endEvening(client: Queryable, season: string): Promise<boolean> {
  const [row] = rowsOf<{ ended: boolean }>(
    await refusing(() => client.query(`select team_opening_end($1) as ended`, [season])),
  );
  if (row?.ended !== true) return false;
  await recordChange(client, {
    action: 'team_opening.end',
    entity: 'team_opening',
    entityId: season,
    fields: ['ended_at'],
  });
  return true;
}

/**
 * Takes an opening back, of the season or of one team. Once somebody has opened theirs it is `known` and nothing
 * changes; only within thirty seconds of a team opened by hand it closes that team for them too, and gives who they
 * are: they know it, and the office is told so. Leaders who opened theirs before the others keep it, and refuse nothing.
 */
export async function closeOpening(
  client: Queryable,
  closing: { season: string; team?: string | undefined },
): Promise<OpeningOf[]> {
  const { season, team } = closing;
  await refuseClosedSeason(client, season);
  const [row] = rowsOf<{ quicker: string[] }>(
    await refusing(() =>
      client.query(`select team_opening_close($1, $2)::text[] as quicker`, [season, team ?? null]),
    ),
  );
  await recordChange(client, {
    action: 'team_opening.close',
    entity: team === undefined ? 'team_opening' : 'team',
    entityId: team ?? season,
    fields: team === undefined ? ['way', 'opens_at', 'leaders_at'] : ['opened_at'],
  });
  const quicker = new Set(row?.quicker ?? []);
  if (quicker.size === 0) return [];
  return (await readOpenings(client, season)).filter((each) => quicker.has(each.member));
}

/** Who has opened their team and who has not, by name, in a context made for `teams.manage`. Records one read. */
export async function readOpenings(client: Queryable, season: string): Promise<OpeningOf[]> {
  const rows = rowsOf<{
    member: string;
    person: string;
    given_name: string;
    family_name: string;
    team: string;
    function: TeamFunction;
    state: OpeningOf['state'];
    opened_at: Date | null;
    opened_how: OpeningOf['how'];
    told_at: Date | null;
    knew_at: Date | null;
  }>(
    await client.query(
      `select member::text as member, person::text as person, given_name, family_name, team::text as team, function,
              state, opened_at, opened_how, told_at, knew_at
         from team_openings($1)`,
      [season],
    ),
  );
  if (rows.length > 0) {
    await recordAccess(client, {
      kind: 'read',
      subject: 'team_member',
      filter: { season_id: season, openings: true },
      rowCount: rows.length,
    });
  }
  return rows.map((row) => ({
    member: row.member,
    person: row.person,
    givenName: row.given_name,
    familyName: row.family_name,
    team: row.team,
    function: row.function,
    state: row.state,
    openedAt: row.opened_at,
    how: row.opened_how,
    toldAt: row.told_at,
    knewAt: row.knew_at,
  }));
}
