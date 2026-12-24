/**
 * What My trip reads (docs/slices/P1-22.md, 3.12), in the person's own context: their seasons, and for one of them the
 * travel, the contribution, the checklist, the rules, the surveys and the next dates, each through the loader of the
 * page it still has. The rules and the checklist are read under `checklists.use`, and only for a person who holds it;
 * a part that cannot be read is logged by its name and left out, and the rest of the page stands.
 *
 * A season is the person's when they applied to it, are in its team, or hold a role of a participant or of a team in
 * it. The reading of the applications is recorded, as the home page records it.
 */
import type { ApplicationStatus } from '@platform/apply/application';
import { type NextStep, nextStepOf } from '@platform/apply/portal/dashboard';
import type { OwnTrip } from '@platform/apply/trip/travel';
import { type Actor, authorize, authorizeAnywhere, isPlain } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import { dayIn, remaining } from '@platform/core/season/time';
import { recordAccess } from '@platform/db/records';
import type { OwnRules, OwnSeasonSummary } from '@platform/season/checklists/own';
import type { OwnEvent } from '@platform/season/events/portal';
import type { OwnSurvey } from '@platform/season/surveys/own';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { failureFields } from '../../database.ts';
import { loadChecklists } from '../checklists/load.ts';
import { loadOwnCalendar } from '../events/load.ts';
import { EVENTS_MOST, nextEvents } from '../portal/waiting.ts';
import { loadOwnSurveys } from '../surveys/load.ts';
import { loadOwnTrips } from '../trip/load.ts';

import type { TripCourse } from './steps.ts';

const log = createLogger({ service: 'app' });

/** How far ahead the next dates of the calendar are looked for, in days. */
const AHEAD_DAYS = 366;

/** One season of the person's. */
export interface TripSeason extends TripCourse {
  id: string;
  slug: string;
  /** The season's name in each language it has. */
  name: Record<string, string>;
  /** Today in the season's zone, `YYYY-MM-DD`. */
  today: string;
  /** Whole days until it starts; null at or past the start, or without one. */
  daysLeft: number | null;
  /** The person's team, once the teams are published. */
  team: { id: string; name: string; place: string; leads: boolean } | null;
}

interface Row {
  id: string;
  slug: string;
  name: Record<string, string>;
  state: string;
  time_zone: string;
  training_day: string | null;
  starts_on: string | null;
  ends_on: string | null;
  evaluation_day: string | null;
  starts_at: Date | string | null;
  accepts: boolean;
  status: ApplicationStatus | null;
  submitted_at: Date | null;
  team: string | null;
  team_name: string | null;
  location_name: string | null;
  function: string | null;
}

function seasonOf(row: Row, now: Date): TripSeason {
  const today = dayIn(now, row.time_zone) ?? now.toISOString().slice(0, 10);
  const next: NextStep | null = row.status === null ? null : nextStepOf(row.status, row.accepts);
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    state: row.state,
    trainingDay: row.training_day,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    evaluationDay: row.evaluation_day,
    application:
      next === null
        ? null
        : {
            next,
            sentOn: row.submitted_at === null ? null : dayIn(row.submitted_at, row.time_zone),
          },
    today,
    daysLeft:
      row.starts_at === null ? null : (remaining(new Date(row.starts_at), now)?.days ?? null),
    team:
      row.team === null || row.team_name === null
        ? null
        : {
            id: row.team,
            name: row.team_name,
            place: row.location_name ?? '',
            leads: row.function === 'leader',
          },
  };
}

/** The seasons of `person` at `now`, the newest first, in the person's own context. */
export async function readTripSeasons(
  client: pg.PoolClient,
  person: string,
  now: Date,
): Promise<TripSeason[]> {
  const { rows } = await client.query<Row>(
    `select s.id::text as id, s.slug, s.name, s.state, s.time_zone,
            s.training_day::text as training_day, s.starts_on::text as starts_on,
            s.ends_on::text as ends_on, s.evaluation_day::text as evaluation_day,
            case when s.starts_on is null then null
                 else season_start_instant(s.starts_on, s.start_hour, s.time_zone) end as starts_at,
            season_accepts_applications(s.id) as accepts,
            a.status, a.submitted_at,
            t.team::text as team, t.team_name, t.location_name, t.function
       from season s
       left join application a on a.season_id = s.id and a.person_id = $1
       left join lateral (
         select o.team, o.team_name, o.location_name, o.function
           from own_teams() o where o.season = s.id
          order by o.function = 'leader' desc, o.team_name limit 1
       ) t on true
      where a.id is not null
         or t.team is not null
         or exists (
           select from role_assignment r
            where r.person_id = $1
              and r.revoked_at is null
              and r.starts_at <= now()
              and (r.ends_at is null or r.ends_at > now())
              and ((r.season_id = s.id and r.role in ('missionary', 'alumni'))
                   or (r.team_id is not null and public.team_season(r.team_id) = s.id))
         )
      order by s.starts_on desc nulls first, s.id`,
    [person],
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'application',
    filter: { person_id: person },
    rowCount: rows.filter((row) => row.status !== null).length,
  });
  return rows.map((row) => seasonOf(row, now));
}

export function loadTripSeasons(pool: pg.Pool, person: string, now: Date): Promise<TripSeason[]> {
  return asOwn(pool, person, (client) => readTripSeasons(client, person, now));
}

/** What belongs to one season of the person's. A part is undefined when it is not theirs or could not be read. */
export interface TripParts {
  /** The travel and the contribution, of an accepted application. */
  trip: OwnTrip | undefined;
  rules: OwnRules | undefined;
  checklist: OwnSeasonSummary | undefined;
  /** The surveys of the season that take an answer and have none. */
  surveys: OwnSurvey[];
  /** The next dates of the person's calendar. */
  events: OwnEvent[];
  /** Whether the person may write of the season (`testimonials.submit`). */
  writes: boolean;
}

export async function loadTripParts(
  pool: pg.Pool,
  person: string,
  actor: Actor | undefined,
  season: TripSeason,
  a: { now: Date; requestId: string },
): Promise<TripParts> {
  const part = async <T>(name: string, work: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await work();
    } catch (error) {
      log.error('trip part failed', {
        part: name,
        ...failureFields(error),
        requestId: a.requestId,
      });
      return undefined;
    }
  };
  const goes = season.application?.next === 'accepted';
  const trips = goes ? await part('travel', () => loadOwnTrips(pool, person)) : undefined;
  const lists =
    actor !== undefined && isPlain(authorizeAnywhere(actor, 'checklists.use'))
      ? await part('checklists', () => loadChecklists(pool, actor))
      : undefined;
  const surveys = await part('surveys', () => loadOwnSurveys(pool, person));
  const events = await part('events', () =>
    loadOwnCalendar(pool, person, {
      from: a.now,
      to: new Date(a.now.getTime() + AHEAD_DAYS * 86_400_000),
    }),
  );
  return {
    trip: trips?.find((each) => each.season === season.id),
    rules: lists?.own,
    checklist: lists?.seasons.find((each) => each.id === season.id),
    surveys: (surveys ?? []).filter(
      (each) => each.survey.season === season.id && each.open && each.state !== 'sent',
    ),
    events: nextEvents(events ?? [], a.now, EVENTS_MOST),
    writes:
      actor !== undefined &&
      isPlain(authorize(actor, 'testimonials.submit', { season: season.id })),
  };
}
