/**
 * The seasons a person took part in once they say thank you (docs/slices/P4-01.md; SEA-07, POR-07): those in
 * `thanks` or `archived` where the person's application is accepted or where they hold the Alumni role, each
 * with the season's thank-you when staff wrote one. Read in the person's own context: their applications and
 * roles by the tables' own policies, the thank-you by `season_thanks_member`. The reading of the applications
 * is recorded, as the dashboard records it.
 *
 * What stays open and what has closed is said here once, by the season's state, for the page to draw.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';

import { readOwnTeams } from '../teams/portal.ts';
import type { TeamFunction } from '../teams/input.ts';
import { namesOf, type Translated, translatedOf } from './thanks.ts';

/** The states a past season of the portal is in. */
export const PAST_STATES = ['thanks', 'archived'] as const;
export type PastState = (typeof PAST_STATES)[number];

function isPastState(value: unknown): value is PastState {
  return (PAST_STATES as readonly unknown[]).includes(value);
}

/** One season the person took part in, in `thanks` or `archived`. */
export interface PastSeason {
  id: string;
  slug: string;
  name: Record<string, string>;
  state: PastState;
  /** The first and last day (`YYYY-MM-DD`), or null without dates. */
  startsOn: string | null;
  endsOn: string | null;
  /** The season's thank-you to its participants, or null when staff wrote none. */
  thanks: { title: Translated; body: Translated } | null;
}

/**
 * What has closed in a past season, by its state: applying (registration is over); the travel form (closed
 * from `in_mission`, packages/apply/src/trip/travel.ts); and once archived, the ticks of the checklists
 * (0037), changes to the teams (0033) and new announcements (0039).
 */
export const CLOSED = ['applying', 'travel', 'checklists', 'teams', 'announcements'] as const;
export type Closed = (typeof CLOSED)[number];

export function closedIn(state: PastState): Closed[] {
  return state === 'archived' ? [...CLOSED] : ['applying', 'travel'];
}

/** The person's team in a past season, as the team page shows it. */
export interface PastTeam {
  team: string;
  name: string;
  function: TeamFunction;
}

/** One past season as its page draws it. */
export interface PastSeasonPage extends PastSeason {
  teams: PastTeam[];
  closed: Closed[];
}

interface Row {
  id: string;
  slug: string;
  name: unknown;
  state: string;
  starts_on: string | null;
  ends_on: string | null;
  title: unknown;
  body: unknown;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

const SELECT = `
  select s.id::text as id, s.slug, s.name, s.state, s.starts_on::text as starts_on,
         s.ends_on::text as ends_on, t.title, t.body
    from season s
    left join season_thanks t on t.season_id = s.id
   where s.state in ('thanks', 'archived')
     and (
       exists (
         select from application a
          where a.season_id = s.id and a.person_id = $1 and a.status = 'accepted'
       )
       or exists (
         select from role_assignment r
          where r.season_id = s.id
            and r.person_id = $1
            and r.role = 'alumni'
            and r.scope_type = 'season'
            and r.active
            and r.revoked_at is null
            and r.starts_at <= now()
            and (r.ends_at is null or r.ends_at > now())
       )
     )`;

function pastOf(row: Row): PastSeason | undefined {
  if (!isPastState(row.state)) return undefined;
  return {
    id: row.id,
    slug: row.slug,
    name: namesOf(row.name),
    state: row.state,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    thanks:
      row.title === null || row.body === null
        ? null
        : { title: translatedOf(row.title), body: translatedOf(row.body) },
  };
}

/**
 * The past seasons of `person`, the newest start first, in the person's own context. A text that is no id
 * has none.
 */
export async function readPastSeasons(client: Queryable, person: string): Promise<PastSeason[]> {
  if (!isId(person)) return [];
  const rows = rowsOf<Row>(
    await client.query(`${SELECT} order by s.starts_on desc nulls last, s.id`, [person]),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'application',
    filter: { person_id: person },
    rowCount: rows.length,
  });
  return rows.flatMap((row) => pastOf(row) ?? []);
}

/**
 * One past season of `person`, with their teams in it and what has closed; null when the person did not
 * take part in it, or it is not in `thanks` or `archived`.
 */
export async function readPastSeason(
  client: Queryable,
  person: string,
  season: string,
): Promise<PastSeasonPage | null> {
  if (!isId(person) || !isId(season)) return null;
  const [row] = rowsOf<Row>(await client.query(`${SELECT} and s.id = $2`, [person, season]));
  await recordAccess(client, {
    kind: 'read',
    subject: 'application',
    filter: { person_id: person, season_id: season },
    rowCount: row === undefined ? 0 : 1,
  });
  const past = row === undefined ? undefined : pastOf(row);
  if (past === undefined) return null;
  const teams = (await readOwnTeams(client, person))
    .filter((team) => team.season.id === past.id)
    .map((team) => ({ team: team.team, name: team.name, function: team.function }));
  return { ...past, teams, closed: closedIn(past.state) };
}
