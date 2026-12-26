/**
 * What the page of the team reads (docs/slices/P1-24.md, section 3), in the person's own context: the state of each of
 * their seasons, which `own_team_doors` alone says, and the season's own name, days and colour. A team is read once its
 * season's door is open and not before: until then nothing of it reaches the page, and nothing on the page says that
 * there is one.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { SeasonState } from '@platform/core/season/states';
import type { TravelDetails } from '@platform/apply/trip/travel';
import { readOwnDoors, type TeamDoor } from '@platform/season/teams/opening';
import { type OwnTeam, readOwnTeams } from '@platform/season/teams/portal';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { type SeasonColour, yearColours } from '../../shell/course.ts';
import { loadOwnCalendar } from '../events/load.ts';
import { loadMore } from '../portal/load.ts';
import { loadTeamTravel } from '../teams/load.ts';

/** A season somebody goes with, and where its team stands for them. */
export interface OwnDoor {
  id: string;
  slug: string;
  name: Record<string, string>;
  timeZone: string;
  startsOn: string | null;
  endsOn: string | null;
  /** The season is over. */
  over: boolean;
  colour: SeasonColour;
  state: TeamDoor['state'];
  opensAt: Date | null;
  now: Date;
}

/** The next time a team meets. */
export interface Meeting {
  id: string;
  place: string | null;
  startsAt: Date;
  timeZone: string;
  allDay: boolean;
  /** No meeting of the team has gone by. */
  first: boolean;
}

export interface TeamPage {
  doors: OwnDoor[];
  /** The door the page draws; none for whoever goes with no season. */
  door: OwnDoor | undefined;
  /** The teams of that season, only when it is open. */
  teams: OwnTeam[];
  actor: Actor | undefined;
  travel: ReadonlyMap<string, ReadonlyMap<string, TravelDetails>>;
  meeting: Meeting | undefined;
}

interface SeasonRow {
  id: string;
  slug: string;
  name: Record<string, string>;
  state: SeasonState;
  time_zone: string;
  starts_on: string | null;
  ends_on: string | null;
  /** The person has an open team in it. */
  open: boolean;
}

const OVER: ReadonlySet<SeasonState> = new Set(['thanks', 'archived']);

/** The seasons of the person with their doors, the newest first. */
export async function readDoors(client: pg.PoolClient): Promise<OwnDoor[]> {
  const said = new Map((await readOwnDoors(client)).map((door) => [door.season, door]));
  const { rows } = await client.query<SeasonRow & { at: Date }>(
    `select s.id::text as id, s.slug, s.name, s.state, s.time_zone, s.starts_on::text as starts_on,
            s.ends_on::text as ends_on, exists (select from own_teams() o where o.season = s.id) as open, now() as at
       from season s
      order by s.starts_on desc nulls first, s.id`,
  );
  const colours = yearColours(
    rows.map((row) => ({ id: row.id, days: { starts_on: row.starts_on } })),
  );
  return rows.flatMap((row): OwnDoor[] => {
    // Somebody may be of a team without an application of that season: their open team is told by `own_teams`.
    const door =
      said.get(row.id) ??
      (row.open ? { state: 'open' as const, opensAt: null, now: row.at } : undefined);
    if (door === undefined) return [];
    return [
      {
        id: row.id,
        slug: row.slug,
        name: row.name,
        timeZone: row.time_zone,
        startsOn: row.starts_on,
        endsOn: row.ends_on,
        over: OVER.has(row.state),
        colour: colours.get(row.id) ?? 'orange',
        state: door.state,
        opensAt: door.opensAt,
        now: door.now,
      },
    ];
  });
}

/** The door the page draws: the one its address names, then one that waits to be opened, then the season at hand. */
export function doorAt(doors: readonly OwnDoor[], named: string | null): OwnDoor | undefined {
  return (
    doors.find((door) => door.slug === named) ??
    doors.find((door) => door.state === 'ready') ??
    [...doors].reverse().find((door) => !door.over) ??
    doors[0]
  );
}

const DAY_MS = 86_400_000;

/** The next meeting of the person's team of the season, among the dates their calendar holds. */
async function nextMeeting(
  pool: pg.Pool,
  person: string,
  door: OwnDoor,
): Promise<Meeting | undefined> {
  const from = new Date(door.now.getTime() - 366 * DAY_MS);
  const to = new Date(door.now.getTime() + 366 * DAY_MS);
  const meetings = (await loadOwnCalendar(pool, person, { from, to })).flatMap((event) =>
    'visibility' in event &&
    event.visibility === 'team' &&
    event.kind === 'meeting' &&
    event.season === door.id &&
    !event.cancelled
      ? [event]
      : [],
  );
  const next = meetings.find((event) => event.endsAt.getTime() > door.now.getTime());
  if (next === undefined) return undefined;
  return {
    id: next.id,
    place: next.place,
    startsAt: next.startsAt,
    timeZone: next.timeZone,
    allDay: next.allDay,
    first: meetings[0] === next,
  };
}

/**
 * The page at the season the address names. `more` is what an open team's page has beside the team, which the morning
 * itself does not draw and does not read.
 */
export async function loadTeamDoor(
  pool: pg.Pool,
  person: string,
  named: string | null,
  { more }: { more: boolean },
): Promise<TeamPage> {
  const read = await asOwn(pool, person, async (client) => {
    const look = async (): Promise<Pick<TeamPage, 'doors' | 'door' | 'teams'>> => {
      const doors = await readDoors(client);
      const door = doorAt(doors, named);
      const teams =
        door?.state === 'open'
          ? (await readOwnTeams(client, person)).filter((team) => team.season.id === door.id)
          : [];
      return { doors, door, teams };
    };
    let seen = await look();
    // The door and the team are two questions, and the office may move the person between them: no team is open to them
    // then, though the door said so. Asked again, the door says where they stand now.
    if (seen.door?.state === 'open' && seen.teams.length === 0) seen = await look();
    const { actor } = await loadMore(client, person);
    return { ...seen, actor };
  });
  const { door, teams, actor } = read;
  if (!more || door === undefined || teams.length === 0) {
    return { ...read, travel: new Map(), meeting: undefined };
  }
  const early = teams.some((team) => team.secret);
  return {
    ...read,
    // Whoever knows first reads who leads with them, and no travel of people whose names they are not told.
    travel: early ? new Map() : await loadTeamTravel(pool, actor, teams),
    meeting: early ? undefined : await nextMeeting(pool, person, door),
  };
}
