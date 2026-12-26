/**
 * What My trip reads (docs/slices/P1-22.md, 3.12), in the person's own context: their seasons, and for one of them the
 * travel with whoever fetches them, the contribution, what to bring, the rules, the surveys, the dates of that season,
 * the team once it is open to them, and what a season that is over leaves behind. The rules and the list of what to
 * bring are read under `checklists.use`, and only for a person who holds it; a part that cannot be read is logged by its
 * name and left out, and the rest of the page stands.
 *
 * A season is the person's when they applied to it, are in its team, or hold a role of a participant or of a team in
 * it. The reading of the applications is recorded, as the home page records it.
 */
import type { ApplicationStatus } from '@platform/apply/application';
import { type NextStep, nextStepOf } from '@platform/apply/portal/dashboard';
import { toldStatus } from '@platform/apply/told';
import type { OwnTrip } from '@platform/apply/trip/travel';
import { type Actor, authorizeAnywhere, isPlain } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import { dayIn, remaining } from '@platform/core/season/time';
import { recordAccess } from '@platform/db/records';
import type { Locale } from '@platform/i18n';
import { isChecklistError } from '@platform/season/checklists/errors';
import type { OwnChecklist } from '@platform/season/checklists/own';
import { isSeasonDate, type SeasonDate } from '@platform/season/events/dates';
import type { OwnEvent } from '@platform/season/events/portal';
import type { OwnSurvey } from '@platform/season/surveys/own';
import type { OwnTeam } from '@platform/season/teams/portal';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { failureFields } from '../../database.ts';
import { type After, loadAfter } from '../application/after.ts';
import { loadRules, loadSeasonChecklist, type RulesPage } from '../checklists/load.ts';
import { loadCalendarPage, loadOwnCalendar } from '../events/load.ts';
import { loadOwnSurveys } from '../surveys/load.ts';
import { loadOwnTeams } from '../teams/load.ts';
import { loadTravelHome } from '../trip/load.ts';

import { ahead, isOver, tripOf, type TripCourse } from './steps.ts';

const log = createLogger({ service: 'app' });

/** How far ahead the dates of a season are looked for, in days. */
const AHEAD_DAYS = 366;

export type SeasonName = Record<string, string> & { en: string };

/** One season of the person's. */
export interface TripSeason extends TripCourse {
  id: string;
  slug: string;
  /** The season's name in each language it has; the table takes none without English. */
  name: SeasonName;
  timeZone: string;
  /** Today in the season's zone, `YYYY-MM-DD`. */
  today: string;
  /** Whole days until it starts; null at or past the start, or without one. */
  daysLeft: number | null;
  /** The days by which the travel and the contribution are asked, when the season has them and they have not gone by. */
  travelDueOn: string | null;
  contributionDueOn: string | null;
  /** The person's team, once it is open to them. */
  team: { id: string; name: string; place: string; leads: boolean } | null;
}

interface Row {
  id: string;
  slug: string;
  name: SeasonName;
  state: string;
  time_zone: string;
  training_day: string | null;
  starts_on: string | null;
  ends_on: string | null;
  evaluation_day: string | null;
  travel_due_on: string | null;
  contribution_due_on: string | null;
  starts_at: Date | string | null;
  accepts: boolean;
  status: ApplicationStatus | null;
  submitted_at: Date | null;
  accepted_at: Date | null;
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
    timeZone: row.time_zone,
    state: row.state,
    trainingDay: row.training_day,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    evaluationDay: row.evaluation_day,
    travelDueOn: ahead(row.travel_due_on, today),
    contributionDueOn: ahead(row.contribution_due_on, today),
    acceptedOn: row.accepted_at === null ? null : dayIn(row.accepted_at, row.time_zone),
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
            s.travel_due_on::text as travel_due_on, s.contribution_due_on::text as contribution_due_on,
            case when s.starts_on is null then null
                 else season_start_instant(s.starts_on, s.start_hour, s.time_zone) end as starts_at,
            season_accepts_applications(s.id) as accepts,
            case when a.id is not null then ${toldStatus('a')} end as status, a.submitted_at,
            case when a.status = 'accepted' then (
              select max(e.created_at) from application_event e
               where e.application_id = a.id and e.kind = 'status' and e.to_status = 'accepted'
            ) end as accepted_at,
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
  /** Whoever fetches them: a name, null while it would say something of a team that is a secret, undefined for nobody. */
  fetcher: string | null | undefined;
  /** What to bring, with what the person ticked. */
  list: OwnChecklist | undefined;
  rules: RulesPage | undefined;
  /** The surveys of the season that take an answer and have none. */
  surveys: OwnSurvey[];
  /** The dates of the season that are ahead. */
  events: OwnEvent[];
  /** The team, once it is open to them. */
  team: OwnTeam | undefined;
  /** The thank-you and their own words, of a season that is over. */
  after: After | undefined;
}

/**
 * The dates of the season `id` in the calendar of a person: its events, and its own days where they were read with them.
 * An event of no season, such as one of a region, has no page of its own to stand on, so the season they go to next
 * (`nearest`) has it too.
 */
export function datesOf<E extends OwnEvent | SeasonDate>(
  entries: readonly E[],
  id: string,
  nearest: boolean,
): E[] {
  return entries.filter((entry) => {
    if (isSeasonDate(entry)) return entry.id.startsWith(`season-${id}-`);
    const { season } = entry as OwnEvent;
    return season === null || season === undefined ? nearest : season === id;
  });
}

export async function loadTripParts(
  pool: pg.Pool,
  person: string,
  actor: Actor | undefined,
  season: TripSeason,
  a: { now: Date; requestId: string; locale: Locale; nearest: boolean },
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
  const over = isOver(season);
  const goes = season.application?.next === 'accepted';
  const home = goes ? await part('travel', () => loadTravelHome(pool, person)) : undefined;
  const trip = home?.trips.find((each) => each.season === season.id);
  const lists =
    actor !== undefined && isPlain(authorizeAnywhere(actor, 'checklists.use')) ? actor : undefined;
  const list =
    lists === undefined
      ? undefined
      : await part('checklist', async () => {
          try {
            return await loadSeasonChecklist(pool, lists, season.id, a.locale);
          } catch (error) {
            // A season whose list is not theirs to use has none here.
            if (isChecklistError(error, 'not_found')) return undefined;
            throw error;
          }
        });
  const rules =
    lists === undefined ? undefined : await part('rules', () => loadRules(pool, lists, a.locale));
  const surveys = await part('surveys', () => loadOwnSurveys(pool, person));
  // A season that is over may still have a date ahead, such as the evening it looks back on, until it is archived.
  const events =
    season.state === 'archived'
      ? undefined
      : await part('events', () =>
          loadOwnCalendar(pool, person, {
            from: a.now,
            to: new Date(a.now.getTime() + AHEAD_DAYS * 86_400_000),
          }),
        );
  const teams = await part('team', () => loadOwnTeams(pool, person));
  const after = over
    ? await part('after', () => loadAfter(pool, { person, actor }, season.id, log))
    : undefined;
  return {
    trip,
    fetcher: trip === undefined ? undefined : home?.fetchers.get(trip.application),
    list,
    rules,
    surveys: (surveys ?? []).filter(
      (each) => each.survey.season === season.id && each.open && each.state !== 'sent',
    ),
    events: datesOf(events ?? [], season.id, a.nearest),
    team: teams?.find((each) => each.season.id === season.id),
    after,
  };
}

/** What a device keeps of a season (./KeptTrip.astro). */
export interface KeptTripParts {
  list: OwnChecklist;
  rules: RulesPage;
  dates: (OwnEvent | SeasonDate)[];
  /** The first and the last day, when the season is one of the person's own. */
  days: Pick<TripSeason, 'startsOn' | 'endsOn'> | undefined;
}

/**
 * The season `season` as a device keeps it. A season whose list is not the person's throws `not_found`; any other failure
 * is thrown too, since a copy with a part left out would be read for days as if it were whole.
 */
export async function loadKeptTrip(
  pool: pg.Pool,
  actor: Actor,
  season: string,
  a: { now: Date; locale: Locale },
): Promise<KeptTripParts> {
  const list = await loadSeasonChecklist(pool, actor, season, a.locale);
  const rules = await loadRules(pool, actor, a.locale);
  const seasons = await loadTripSeasons(pool, actor.person, a.now);
  const calendar = await loadCalendarPage(pool, actor.person, {
    from: a.now,
    to: new Date(a.now.getTime() + AHEAD_DAYS * 86_400_000),
  });
  return {
    list,
    rules,
    dates: datesOf(calendar, season, tripOf(seasons)?.id === season),
    days: seasons.find(({ id }) => id === season),
  };
}
