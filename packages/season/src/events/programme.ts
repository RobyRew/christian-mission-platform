/**
 * The programme of a day (docs/slices/P1-22.md, 3.3 and question 7; 0101_day_programme.sql): events of the kind
 * `programme`, each an hour with a title and a place, written once for the whole season or for some of its teams.
 *
 * - The office writes them with the store of the events (./events.ts), in a context made for `events.manage`, and takes
 *   the programme of one day for another here.
 * - A Team Leader changes the day of their own team, in a context made for `programme.manage` whose condition
 *   `assignments_published` the caller holds: the database gives the teams (`programme_teams`), and none before they are
 *   out for their members (docs/slices/P1-24.md, rule 3). What was written for more teams than theirs is never
 *   changed: their row stands in its place for their team, and `takeBack` takes it away again.
 *
 * Raw SQL with bound values only; the instants are made by the database in the zone of the event. A change names the
 * version the caller read; each records the names of the fields it wrote, never a value.
 */
import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';

import type { CalendarEvent } from './calendar.ts';
import { EventError, refusing } from './errors.ts';
import { inOpenSeason } from './season.ts';
import type { HourValues, Words } from './input.ts';

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

// ---------------------------------------------------------------------------------------------------------
// The office
// ---------------------------------------------------------------------------------------------------------

/**
 * What the rows teams have in the place of a programme do when it changes: they go along by as many days as it moved
 * from `before`, and go away where their team no longer reads it.
 */
export async function programmeFollows(
  client: Queryable,
  id: string,
  before: string,
): Promise<void> {
  await refusing(() =>
    client.query(
      `delete from event r
        using event w
        where w.id = $1 and r.replaces = w.id
          and not (w.kind = 'programme' and w.season_id = r.season_id
                   and (w.visibility = 'season' or r.team_id = any (w.teams)))`,
      [id],
    ),
  );
  await refusing(() =>
    client.query(
      `with moved as (
         select (w.starts_at at time zone w.time_zone)::date - $2::date as days from event w where w.id = $1
       )
       update event r
          set starts_at = ((r.starts_at at time zone r.time_zone) + make_interval(days => moved.days))
                          at time zone r.time_zone,
              ends_at = ((r.ends_at at time zone r.time_zone) + make_interval(days => moved.days))
                        at time zone r.time_zone,
              version = version + 1, updated_at = now()
         from moved
        where r.replaces = $1 and moved.days <> 0`,
      [id, before],
    ),
  );
}

/** The days of a season that have a programme, soonest first, with how many things each holds. */
export async function programmeDays(
  client: Queryable,
  season: string,
): Promise<{ day: string; count: number }[]> {
  return rowsOf<{ day: string; count: number }>(
    await client.query(
      `select to_char(e.starts_at at time zone e.time_zone, 'YYYY-MM-DD') as day, count(*)::integer as count
         from event e
        where e.season_id = $1 and e.kind = 'programme' and e.replaces is null and not e.cancelled
        group by 1
        order by 1`,
      [season],
    ),
  );
}

/**
 * Takes the programme of the day `from` for the day `to` of the same season, each thing with its hours, its place and
 * the teams it is for, and gives how many were taken. What is cancelled, what one team has changed for itself, and what
 * the other day holds already at the same hour under the same title are left out. Two takings of one season wait for one
 * another, so that the second reads what the first wrote: a button pressed twice took the day twice.
 */
export async function takeDay(
  client: Queryable,
  { season, from, to }: { season: string; from: string; to: string },
): Promise<number> {
  if (from === to) return 0;
  await inOpenSeason(client, season);
  await client.query(
    `select pg_advisory_xact_lock(hashtextextended('programme/' || $1::text, 0))`,
    [season],
  );
  const rows = rowsOf<{ id: string }>(
    await refusing(() =>
      client.query(
        `insert into event (season_id, kind, visibility, team_id, teams, title, description, place, starts_at, ends_at,
                            all_day, time_zone)
         select e.season_id, e.kind, e.visibility, e.team_id, e.teams, e.title, e.description, e.place,
                moved.starts_at, moved.ends_at, false, e.time_zone
           from event e
          cross join lateral (
            select ((e.starts_at at time zone e.time_zone) + make_interval(days => $3::date - $2::date))
                     at time zone e.time_zone as starts_at,
                   ((e.ends_at at time zone e.time_zone) + make_interval(days => $3::date - $2::date))
                     at time zone e.time_zone as ends_at
          ) moved
          where e.season_id = $1 and e.kind = 'programme' and e.replaces is null and not e.cancelled
            and (e.starts_at at time zone e.time_zone)::date = $2::date
            and not exists (
              select from event there
               where there.season_id = e.season_id and there.kind = 'programme' and there.replaces is null
                 and there.starts_at = moved.starts_at and there.title = e.title
                 and there.team_id is not distinct from e.team_id and there.teams = e.teams
            )
          order by e.starts_at, e.id
         returning id::text as id`,
        [season, from, to],
      ),
    ),
  );
  for (const row of rows) {
    await recordChange(client, {
      action: 'event.add',
      entity: 'event',
      entityId: row.id,
      fields: WRITTEN,
    });
  }
  return rows.length;
}

// ---------------------------------------------------------------------------------------------------------
// A Team Leader's own team
// ---------------------------------------------------------------------------------------------------------

/** A team whose day the context changes, with its season's days. */
export interface ProgrammeTeam {
  id: string;
  name: string;
  season: string;
  seasonName: Words;
  timeZone: string;
  startsOn: string | null;
  endsOn: string | null;
}

/** The teams whose day the context changes: a leader's own, once each is out for its members. */
export async function programmeTeams(client: Queryable): Promise<ProgrammeTeam[]> {
  return rowsOf<ProgrammeTeam>(
    await client.query(
      `select team::text as id, name, season::text as season, season_name as "seasonName", time_zone as "timeZone",
              to_char(starts_on, 'YYYY-MM-DD') as "startsOn", to_char(ends_on, 'YYYY-MM-DD') as "endsOn"
         from programme_choices()`,
    ),
  );
}

/** One thing of the day of a team, as its leader reads it. */
export interface TeamHour extends CalendarEvent {
  version: number;
  /** In the event's zone, `HH:MM`. */
  startTime: string;
  endTime: string;
  /**
   * `all`: written for more teams than this one. `changed`: the team's own row in the place of such a one; one that is
   * `cancelled` leaves it out for the team. `own`: written for this team alone.
   */
  from: 'all' | 'changed' | 'own';
  /** What a changed row says for everybody else: its title and its hour. */
  instead: { title: Words; startTime: string } | null;
}

const HOUR = (field: string): string => `to_char(${field} at time zone e.time_zone, 'HH24:MI')`;

/** The programme of a team on a day, soonest first: its own rows, and those for more teams it has none for. */
export async function readTeamDay(
  client: Queryable,
  { team, day }: { team: string; day: string },
): Promise<TeamHour[]> {
  return rowsOf<TeamHour>(
    await client.query(
      `select e.id::text as id, e.kind, e.title, e.description, e.place, e.starts_at as "startsAt",
              e.ends_at as "endsAt", e.all_day as "allDay", e.time_zone as "timeZone",
              e.cancelled or coalesce(w.cancelled, false) as cancelled, null as "seasonName", null as "regionName",
              e.version, ${HOUR('e.starts_at')} as "startTime", ${HOUR('e.ends_at')} as "endTime",
              case when e.team_id is distinct from $1::uuid then 'all'
                   when e.replaces is null then 'own' else 'changed' end as from,
              case when w.id is not null
                   then jsonb_build_object('title', w.title, 'startTime', ${HOUR('w.starts_at')}) end as instead
         from event e
         left join event w on w.id = e.replaces
        where e.kind = 'programme'
          and (e.team_id = $1::uuid or $1::uuid = any (e.teams)
               or (e.visibility = 'season'
                   and e.season_id = (select c.season from programme_choices() c where c.team = $1::uuid)))
          and (e.starts_at at time zone e.time_zone)::date = $2::date
          and not exists (select from event r where r.replaces = e.id and r.team_id = $1::uuid)
        order by e.starts_at, e.id`,
      [team, day],
    ),
  );
}

const WRITTEN = [
  'season_id',
  'kind',
  'visibility',
  'team_id',
  'teams',
  'title',
  'description',
  'place',
  'starts_at',
  'ends_at',
  'time_zone',
];
const CHANGED = ['title', 'description', 'place', 'starts_at', 'ends_at'];

const wordsOf = (words: Words | null): string | null =>
  words === null ? null : JSON.stringify(words);

async function written(work: () => Promise<unknown>): Promise<string> {
  const [row] = rowsOf<{ id: string }>(await refusing(work));
  // A row that row security keeps is not there for the context.
  if (row === undefined) throw new EventError('not_found');
  return row.id;
}

/** Adds a thing to the day of a team the context changes, for that team alone, and gives its id. */
export async function addTeamHour(
  client: Queryable,
  { team, day, values }: { team: string; day: string; values: HourValues },
): Promise<string> {
  const id = await written(() =>
    client.query(
      `insert into event (season_id, kind, visibility, team_id, title, description, place, starts_at, ends_at, time_zone)
       select c.season, 'programme', 'team', c.team, $3::jsonb, $4::jsonb, $5,
              ($2::date + $6::time) at time zone c.time_zone, ($2::date + $7::time) at time zone c.time_zone, c.time_zone
         from programme_choices() c
        where c.team = $1::uuid
       returning id::text as id`,
      [
        team,
        day,
        wordsOf(values.title),
        wordsOf(values.description),
        values.place,
        values.startTime,
        values.endTime,
      ],
    ),
  );
  await recordChange(client, {
    action: 'event.add',
    entity: 'event',
    entityId: id,
    fields: WRITTEN,
  });
  return id;
}

interface Found {
  version: number;
  from: TeamHour['from'];
}

/** One thing of the day of the team, read at version `expected`: `not_found` or `stale` otherwise. */
async function hourOf(
  client: Queryable,
  { team, id, expected }: { team: string; id: string; expected: number },
): Promise<Found> {
  const [found] = rowsOf<Found>(
    await client.query(
      `select e.version, case when e.team_id is distinct from $2::uuid then 'all'
                              when e.replaces is null then 'own' else 'changed' end as from
         from event e
        where e.id = $1::uuid and e.kind = 'programme'
          and (e.team_id = $2::uuid or $2::uuid = any (e.teams)
               or (e.visibility = 'season'
                   and e.season_id = (select c.season from programme_choices() c where c.team = $2::uuid)))`,
      [id, team],
    ),
  );
  if (found === undefined) throw new EventError('not_found');
  if (found.version !== expected) throw new EventError('stale');
  return found;
}

/** A row of the team's own in the place of `id`, which was written for more teams, with the same words and hours. */
async function standIn(client: Queryable, team: string, id: string): Promise<string> {
  return written(() =>
    client.query(
      `insert into event (season_id, kind, visibility, team_id, replaces, title, description, place, starts_at, ends_at,
                          time_zone)
       select w.season_id, 'programme', 'team', $2::uuid, w.id, w.title, w.description, w.place, w.starts_at, w.ends_at,
              w.time_zone
         from event w
        where w.id = $1::uuid
       returning id::text as id`,
      [id, team],
    ),
  );
}

/**
 * Changes one thing of the day of a team, on the same day: the team's own row, or one it is given in the place of what
 * was written for more teams. Gives the id of the team's row.
 */
export async function saveTeamHour(
  client: Queryable,
  change: { team: string; id: string; expected: number; values: HourValues },
): Promise<string> {
  const { from } = await hourOf(client, change);
  const id = from === 'all' ? await standIn(client, change.team, change.id) : change.id;
  const { values } = change;
  await written(() =>
    client.query(
      `update event e
          set title = $2::jsonb, description = $3::jsonb, place = $4,
              starts_at = ((e.starts_at at time zone e.time_zone)::date + $5::time) at time zone e.time_zone,
              ends_at = ((e.starts_at at time zone e.time_zone)::date + $6::time) at time zone e.time_zone,
              cancelled = false, version = version + 1, updated_at = now()
        where e.id = $1::uuid and ($7::integer is null or e.version = $7::integer)
       returning e.id::text as id`,
      [
        id,
        wordsOf(values.title),
        wordsOf(values.description),
        values.place,
        values.startTime,
        values.endTime,
        from === 'all' ? null : change.expected,
      ],
    ),
  );
  await recordChange(client, {
    action: from === 'all' ? 'event.add' : 'event.change',
    entity: 'event',
    entityId: id,
    fields: from === 'all' ? [...WRITTEN, 'replaces'] : CHANGED,
  });
  return id;
}

/** Leaves out for the team what was written for more teams than it: the team's row in its place is cancelled. */
export async function leaveOutHour(
  client: Queryable,
  change: { team: string; id: string; expected: number },
): Promise<string> {
  const { from } = await hourOf(client, change);
  if (from === 'own') throw new EventError('not_found');
  const id = from === 'all' ? await standIn(client, change.team, change.id) : change.id;
  await written(() =>
    client.query(
      `update event set cancelled = true, version = version + 1, updated_at = now()
        where id = $1::uuid returning id::text as id`,
      [id],
    ),
  );
  await recordChange(client, {
    action: 'event.cancel',
    entity: 'event',
    entityId: id,
    fields: ['cancelled'],
  });
  return id;
}

/** Takes away the team's own row: one of its own is gone, and what one stood in the place of is read again. */
export async function takeBackHour(
  client: Queryable,
  change: { team: string; id: string; expected: number },
): Promise<void> {
  const { from } = await hourOf(client, change);
  if (from === 'all') throw new EventError('not_found');
  await written(() =>
    client.query(`delete from event where id = $1::uuid returning id::text as id`, [change.id]),
  );
  await recordChange(client, { action: 'event.remove', entity: 'event', entityId: change.id });
}
