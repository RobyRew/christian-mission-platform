/**
 * The events as staff keep them (docs/slices/P2-07.md, choices 1 to 5). Every function runs in its caller's
 * transaction, in a context made for `events.manage`, whose reach the database holds (`event_in_reach` of
 * 0038_events.sql): an event out of reach is not there for the reader, and writing one is `not_found`. Raw SQL
 * with bound values only; the instants are made by the database from the days, the hours and the zone. A
 * change names the version the caller read and raises it; each change records the names of the fields it
 * wrote, never a value.
 */
import type { RoleKey } from '@platform/core/access/catalogue';
import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';

import { EventError, refusing } from './errors.ts';
import type { Audience, EventKind, EventValues, Words } from './input.ts';

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** An event in the staff list. */
export interface EventRow {
  id: string;
  kind: EventKind;
  visibility: Audience;
  title: Words;
  startsAt: Date;
  endsAt: Date;
  allDay: boolean;
  timeZone: string;
  cancelled: boolean;
  seasonName: Words | null;
  regionName: Words | null;
  teamName: string | null;
  role: RoleKey | null;
}

/** An event as its page edits it: the list's facts, and its fields as the form writes them. */
export interface EventRecord extends EventRow {
  version: number;
  season: string | null;
  region: string | null;
  team: string | null;
  description: Words | null;
  place: string | null;
  /** In the event's zone: `YYYY-MM-DD` and `HH:MM`. The last day of an all-day event is its own. */
  startsOn: string;
  endsOn: string;
  startTime: string;
  endTime: string;
}

/** Which events the list shows: those not ended yet, soonest first, or those ended, latest first. */
export type ListWhen = 'coming' | 'past';

export interface EventFilter {
  when: ListWhen;
  /** Only the events of this season; all within reach when null. */
  season: string | null;
}

/** The most events the list draws. */
export const LIST_MOST = 200;

const ROW_COLUMNS = `e.id::text as id, e.kind, e.visibility, e.title, e.starts_at as "startsAt",
       e.ends_at as "endsAt", e.all_day as "allDay", e.time_zone as "timeZone", e.cancelled,
       s.name as "seasonName", r.name as "regionName", t.name as "teamName", e.role`;

const ROW_JOINS = `left join season s on s.id = e.season_id
  left join region r on r.id = e.region_id
  left join event_choices_teams() t on t.id = e.team_id`;

/** The events within reach, as the filter asks. */
export async function listEvents(client: Queryable, filter: EventFilter): Promise<EventRow[]> {
  const coming = filter.when === 'coming';
  return rowsOf<EventRow>(
    await client.query(
      `select ${ROW_COLUMNS}
         from event e
         ${ROW_JOINS}
        where ($1::uuid is null or e.season_id = $1::uuid)
          and (case when $2 then e.ends_at >= now() else e.ends_at < now() end)
        order by case when $2 then e.starts_at end asc,
                 case when not $2 then e.starts_at end desc,
                 e.id
        limit ${String(LIST_MOST)}`,
      [filter.season, coming],
    ),
  );
}

/** One event within reach, with its fields as the form writes them; `not_found` otherwise. */
export async function readEvent(client: Queryable, id: string): Promise<EventRecord> {
  const [row] = rowsOf<EventRecord>(
    await client.query(
      `select ${ROW_COLUMNS}, e.version, e.season_id::text as season, e.region_id::text as region,
              e.team_id::text as team, e.description, e.place,
              to_char(e.starts_at at time zone e.time_zone, 'YYYY-MM-DD') as "startsOn",
              to_char(case when e.all_day then (e.ends_at at time zone e.time_zone) - interval '1 day'
                           else e.ends_at at time zone e.time_zone end, 'YYYY-MM-DD') as "endsOn",
              to_char(e.starts_at at time zone e.time_zone, 'HH24:MI') as "startTime",
              to_char(e.ends_at at time zone e.time_zone, 'HH24:MI') as "endTime"
         from event e
         ${ROW_JOINS}
        where e.id = $1`,
      [id],
    ),
  );
  if (row === undefined) throw new EventError('not_found');
  return row;
}

/** The values of the statement that writes an event's fields, from `$1` in the order of `WRITTEN`. */
function fieldValues(values: EventValues): unknown[] {
  return [
    values.season,
    values.kind,
    values.visibility,
    values.region,
    values.team,
    values.role,
    JSON.stringify(values.title),
    values.description === null ? null : JSON.stringify(values.description),
    values.place,
    values.allDay,
    values.startsOn,
    values.startTime,
    values.endsOn,
    values.endTime,
    values.timeZone,
  ];
}

/**
 * The start and the end from the days, the hours and the zone (choice 3): an all-day event from midnight of
 * its first day to midnight after its last; a timed one from its start hour to its end hour.
 */
const STARTS = `case when $10 then ($11::date)::timestamp at time zone $15
                     else ($11::date + $12::time) at time zone $15 end`;
const ENDS = `case when $10 then ($13::date + 1)::timestamp at time zone $15
                   else ($13::date + $14::time) at time zone $15 end`;

/** The fields an event's form writes, as the records name them. */
const WRITTEN = [
  'season_id',
  'kind',
  'visibility',
  'region_id',
  'team_id',
  'role',
  'title',
  'description',
  'place',
  'all_day',
  'starts_at',
  'ends_at',
  'time_zone',
];

/** Adds an event within reach and gives its id. */
export async function addEvent(client: Queryable, values: EventValues): Promise<string> {
  const [row] = rowsOf<{ id: string }>(
    await refusing(() =>
      client.query(
        `insert into event (season_id, kind, visibility, region_id, team_id, role, title, description, place,
                            all_day, starts_at, ends_at, time_zone)
         values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, ${STARTS}, ${ENDS}, $15)
         returning id::text as id`,
        fieldValues(values),
      ),
    ),
  );
  if (row === undefined) throw new EventError('not_found');
  await recordChange(client, {
    action: 'event.add',
    entity: 'event',
    entityId: row.id,
    fields: WRITTEN,
  });
  return row.id;
}

/** Locks an event within reach read at version `expected`; `not_found` or `stale` otherwise. */
async function locked(client: Queryable, id: string, expected: number): Promise<void> {
  const [found] = rowsOf<{ version: number }>(
    await client.query(`select version from event where id = $1 for update`, [id]),
  );
  if (found === undefined) throw new EventError('not_found');
  if (found.version !== expected) throw new EventError('stale');
}

/** Changes the fields of an event the caller read at version `expected`. */
export async function saveEvent(
  client: Queryable,
  change: { id: string; expected: number; values: EventValues },
): Promise<void> {
  await locked(client, change.id, change.expected);
  const result = await refusing(() =>
    client.query(
      `update event
          set season_id = $1, kind = $2, visibility = $3, region_id = $4, team_id = $5, role = $6,
              title = $7::jsonb, description = $8::jsonb, place = $9, all_day = $10,
              starts_at = ${STARTS}, ends_at = ${ENDS}, time_zone = $15,
              version = version + 1, updated_at = now()
        where id = $16`,
      [...fieldValues(change.values), change.id],
    ),
  );
  if ((result as { rowCount?: number | null }).rowCount === 0) throw new EventError('not_found');
  await recordChange(client, {
    action: 'event.change',
    entity: 'event',
    entityId: change.id,
    fields: WRITTEN,
  });
}

/**
 * Cancels an event, or takes the cancellation back (choice 5): a cancelled event stays in every list and
 * feed, marked, so that a subscribed calendar learns of it.
 */
export async function setCancelled(
  client: Queryable,
  change: { id: string; expected: number; cancelled: boolean },
): Promise<void> {
  await locked(client, change.id, change.expected);
  await refusing(() =>
    client.query(
      `update event set cancelled = $2, version = version + 1, updated_at = now() where id = $1`,
      [change.id, change.cancelled],
    ),
  );
  await recordChange(client, {
    action: change.cancelled ? 'event.cancel' : 'event.restore',
    entity: 'event',
    entityId: change.id,
    fields: ['cancelled'],
  });
}

/**
 * "Tell them now" (docs/slices/P1-24.md, section 6): tells the event as it stands to everyone who may see it, once a
 * version, by `event_change_tell` of 0094_calendar_links.sql, and says whether it did: not while nobody may see
 * it, and not of an event that has ended.
 */
export async function tellEventChange(client: Queryable, id: string): Promise<boolean> {
  const [row] = rowsOf<{ told: boolean }>(
    await refusing(() => client.query(`select event_change_tell($1) as told`, [id])),
  );
  return row?.told ?? false;
}

/** Removes an event the caller read at version `expected` (choice 5: for a mistake). */
export async function removeEvent(
  client: Queryable,
  change: { id: string; expected: number },
): Promise<void> {
  await locked(client, change.id, change.expected);
  await refusing(() => client.query(`delete from event where id = $1`, [change.id]));
  await recordChange(client, { action: 'event.remove', entity: 'event', entityId: change.id });
}

export interface SeasonChoice {
  id: string;
  name: Words;
  timeZone: string;
}

export interface TeamChoice {
  id: string;
  season: string;
  name: string;
}

/** What an event's form offers: the seasons not archived, the regions, the teams within reach. */
export interface EventChoices {
  seasons: SeasonChoice[];
  regions: { id: string; name: Words }[];
  teams: TeamChoice[];
}

/** The choices of an event's form; `keep` is a season the event names, offered even if archived. */
export async function eventChoices(
  client: Queryable,
  keep: string | null = null,
): Promise<EventChoices> {
  const seasons = rowsOf<SeasonChoice>(
    await client.query(
      `select id::text as id, name, time_zone as "timeZone"
         from season
        where state <> 'archived' or id = $1::uuid
        order by featured desc, starts_on desc nulls last, id`,
      [keep],
    ),
  );
  const regions = rowsOf<{ id: string; name: Words }>(
    await client.query(`select id::text as id, name from region order by position, id`),
  );
  const teams = rowsOf<TeamChoice>(
    await client.query(
      `select id::text as id, season::text as season, name from event_choices_teams()`,
    ),
  );
  return { seasons, regions, teams };
}
