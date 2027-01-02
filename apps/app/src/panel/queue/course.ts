/**
 * What stands beside what waits (docs/slices/P1-22.md, 3.3), of the season in the frame, each part by its own permission
 * and in a transaction of its own: how many are coming and the teams they are in (`teams.read`; without it their number
 * alone, `applications.read`), what is left of the money (`money.view`), the events to come (`events.manage`), and what
 * holds a season back (`seasons.manage`). On mission days the teams come with what a day at camp asks: the leader's
 * telephone, the tasks past their day, the cash in hand, and what is on now.
 *
 * The page opens by itself after every sign-in, on a desk that others stand at. So it names a team beside its leader only
 * once the team is out for everybody, on a mission day as on any other (docs/slices/P1-24.md, 2.3, rule 5); until then it
 * says how many have a team, and how many teams have nobody who leads them. No date alone changes that.
 *
 * The names of the leaders are counted for the record of the page's reading (./today.ts).
 */
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import { readBudget } from '@platform/season/finance/budget';
import { type Currency, listMoneyTeams, type Money } from '@platform/season/finance/money';
import { readFigures } from '@platform/season/finance/summary';
import { getSeason, type Season } from '@platform/season/store';
import { TASK_TODAY } from '@platform/season/tasks/tasks';
import { teamsInOrder } from '@platform/season/teams/order';
import type pg from 'pg';

import { seasonSpending } from '../../components/finance/overview.ts';
import { type Due, dueOf } from '../../components/season-editor/due.ts';
import { failure } from '../../components/staff/refusal.ts';
import { asStaff } from '../../staff.ts';
import { sees } from '../nav.ts';
import type { FrameSeason } from '../season.ts';
import { acceptedOf, type Name, type Queryable, TASKS_LATE } from './counts.ts';
import type { Named } from './rows.ts';

/** A part of the page: left out when the person does not see it, `failed` when it could not be read. */
export type Part<T> = T | 'failed' | undefined;

export interface CourseTeam {
  id: string;
  name: string;
  /** Its place among the teams of the season, which gives its colour. */
  order: number;
  people: number;
  leader: (Named & { person: string }) | null;
}

export interface Coming {
  /** The people accepted. */
  coming: number;
  /** Of them, those in a team; not said to whoever does not read the teams. */
  placed: number | undefined;
  /** The teams that are out for everybody. */
  teams: CourseTeam[];
  /** How many of the teams that are a secret have no leader. */
  leaderless: number;
}

export interface MoneyLeft {
  left: Money;
  total: Money;
}

/** How many events are read: Next shows two dates, and the season's own days are among them. */
const EVENTS_AHEAD = 2;

/** An event to come, with its words in each language it has. */
export interface EventAhead {
  id: string;
  title: Name;
  place: string | null;
  team: string | null;
  startsAt: Date;
  allDay: boolean;
  timeZone: string;
}

/** The season as its own page reads it, and what holds it back. */
export interface SeasonFacts {
  season: Season;
  due: Due;
}

/** What a team's day at camp adds to its row, by the team's id. */
export interface CampDay {
  phones: ReadonlyMap<string, string>;
  /** The tasks past their day, and by how many days the first of them. */
  late: Part<ReadonlyMap<string, { count: number; days: number }>>;
  cash: Part<ReadonlyMap<string, Money[]>>;
  now: Part<ReadonlyMap<string, { title: Name; until: Date; timeZone: string }>>;
}

export interface Course {
  coming: Part<Coming>;
  money: Part<MoneyLeft>;
  events: Part<EventAhead[]>;
  facts: Part<SeasonFacts>;
  camp: CampDay | undefined;
  /** How many people were named. */
  named: number;
}

/** What the table of a mission day is drawn from; nothing on any other day, or while no team is out or was read. */
export function dayTeams({
  coming,
  camp,
}: Course): { teams: readonly CourseTeam[]; day: CampDay } | undefined {
  return camp === undefined || coming === undefined || coming === 'failed'
    ? undefined
    : { teams: coming.teams, day: camp };
}

const rowsOf = async <R>(client: Queryable, text: string, values: unknown[]): Promise<R[]> =>
  (await client.query(text, values)).rows as R[];

async function readTeams(client: pg.PoolClient, season: string): Promise<Coming> {
  const [people] = await rowsOf<{ coming: number; placed: number }>(
    client,
    `select count(*)::integer as coming,
            count(*) filter (where exists (
              select from team_member m where m.season_id = $1 and m.person_id = p.person))::integer as placed
       from team_candidates($1) p`,
    [season],
  );
  const members = await rowsOf<
    { team: string; people: number; person: string | null } & Partial<Named>
  >(
    client,
    `select m.team_id::text as team, count(*)::integer as people,
            (array_agg(m.person_id::text order by m.created_at) filter (where m.function = 'leader'))[1] as person,
            (array_agg(p.given_name order by m.created_at) filter (where m.function = 'leader'))[1] as "givenName",
            (array_agg(p.family_name order by m.created_at) filter (where m.function = 'leader'))[1] as "familyName"
       from team_member m join team_candidates($1) p on p.person = m.person_id
      where m.season_id = $1
      group by m.team_id`,
    [season],
  );
  const byTeam = new Map(members.map((row) => [row.team, row]));
  const all = await teamsInOrder(client, [season]);
  const teams = all.filter((team) => team.out);
  return {
    coming: people?.coming ?? 0,
    placed: people?.placed ?? 0,
    teams: teams.map(({ id, name, order }) => {
      const { people: size = 0, person, givenName, familyName } = byTeam.get(id) ?? {};
      const leader =
        typeof person === 'string' &&
        typeof givenName === 'string' &&
        typeof familyName === 'string'
          ? { person, givenName, familyName }
          : null;
      return { id, name, order, people: size, leader };
    }),
    leaderless: all.filter(({ id, out }) => !out && typeof byTeam.get(id)?.person !== 'string')
      .length,
  };
}

/** What is left of the season's budget, as Money counts it: less what is accepted and what waits. */
async function readMoney(client: pg.PoolClient, season: string): Promise<MoneyLeft | undefined> {
  const { budget } = await readBudget(client, season);
  if (budget === null) return undefined;
  const teams = await listMoneyTeams(client, season);
  const figures = await readFigures(
    client,
    season,
    teams.map(({ id }) => id),
  );
  const { currency, totalMinor } = budget;
  const spent = seasonSpending([...figures.teams, figures.pot], currency);
  const amountMinor = totalMinor - spent.acceptedMinor - spent.submittedMinor - spent.queriedMinor;
  return { left: { amountMinor, currency }, total: { amountMinor: totalMinor, currency } };
}

/** The next events the person keeps, of this season and of no season. */
async function readEvents(client: pg.PoolClient, season: string): Promise<EventAhead[]> {
  return rowsOf<EventAhead>(
    client,
    `select e.id::text as id, e.title, e.place, e.starts_at as "startsAt", e.all_day as "allDay",
            e.time_zone as "timeZone", t.name as team
       from event e left join event_choices_teams() t on t.id = e.team_id
      where (e.season_id = $1 or e.season_id is null) and not e.cancelled and e.starts_at >= now()
            and e.kind <> 'programme'
      order by e.starts_at, e.id limit ${String(EVENTS_AHEAD)}`,
    [season],
  );
}

/** The telephones of the teams' leaders, as their applications have them. */
async function readPhones(
  client: pg.PoolClient,
  season: string,
  teams: readonly CourseTeam[],
): Promise<Map<string, string>> {
  const leaders = teams.flatMap(({ leader }) => (leader === null ? [] : [leader.person]));
  const rows = await rowsOf<{ person: string; phone: string }>(
    client,
    `select a.person_id::text as person, a.core ->> 'phone' as phone from application a
      where a.season_id = $1 and a.person_id = any ($2::uuid[]) and a.core ->> 'phone' is not null`,
    [season, leaders],
  );
  const phones = new Map(rows.map(({ person, phone }) => [person, phone]));
  return new Map(
    teams.flatMap(({ id, leader }) => {
      const phone = leader === null ? undefined : phones.get(leader.person);
      return phone === undefined ? [] : [[id, phone] as const];
    }),
  );
}

/** The season's own row, and where it stands against its dates. */
async function readFacts(client: pg.PoolClient, id: string): Promise<SeasonFacts | undefined> {
  const season = await getSeason(client, id);
  if (season === null) return undefined;
  return { season, due: (await dueOf(client, [season])).get(id) ?? { kind: 'current' } };
}

async function readLate(
  client: pg.PoolClient,
  season: string,
): Promise<Map<string, { count: number; days: number }>> {
  const rows = await rowsOf<{ team: string; count: number; days: number }>(
    client,
    `select t.team_id::text as team, count(*)::integer as count, max(${TASK_TODAY} - t.due_on) as days
       from task t where t.season_id = $1 and ${TASKS_LATE} group by t.team_id`,
    [season],
  );
  return new Map(rows.map(({ team, count, days }) => [team, { count, days }]));
}

/** The cash each team holds: what its leader confirmed, less what was paid from it and not rejected (`cashOf`). */
async function readCash(client: pg.PoolClient, season: string): Promise<Map<string, Money[]>> {
  const rows = await rowsOf<{ team: string; currency: Currency; amountMinor: string }>(
    client,
    `select team::text as team, currency, sum(amount)::text as "amountMinor" from (
       select c.team_id as team, c.currency, c.amount_minor as amount from cash_advance c
        where c.season_id = $1 and c.confirmed_at is not null and c.voided_at is null
       union all
       select e.team_id, r.currency, -r.amount_minor from expense e
         join lateral (
           select x.amount_minor, x.currency, x.paid_from from expense_revision x
            where x.expense_id = e.id order by x.number desc limit 1
         ) r on true
        where e.season_id = $1 and e.team_id is not null and e.state <> 'rejected' and r.paid_from = 'advance'
     ) held group by team, currency order by currency`,
    [season],
  );
  const cash = new Map<string, Money[]>();
  for (const { team, currency, amountMinor } of rows) {
    cash.set(team, [...(cash.get(team) ?? []), { currency, amountMinor: Number(amountMinor) }]);
  }
  return cash;
}

/**
 * What each team is at now: what the Calendar has begun and not ended, with an hour, for the team, for several of them or
 * in the programme of the day for all of them. What a team has in the place of a programme stands before it, and one
 * it leaves out is not what it is at (0101_day_programme.sql).
 */
async function readNow(
  client: pg.PoolClient,
  season: string,
): Promise<Map<string, { title: Name; until: Date; timeZone: string }>> {
  const rows = await rowsOf<{ team: string; title: Name; until: Date; timeZone: string }>(
    client,
    `select distinct on (t.id) t.id::text as team, e.title, e.ends_at as until, e.time_zone as "timeZone"
       from event_choices_teams() t
       join event e on e.season_id = t.season
        and (e.team_id = t.id or t.id = any (e.teams) or (e.kind = 'programme' and e.visibility = 'season'))
      where t.season = $1 and not e.cancelled and not e.all_day and e.starts_at <= now() and e.ends_at > now()
        and not exists (select from event r where r.replaces = e.id and r.team_id = t.id)
      order by t.id, e.starts_at desc, e.id`,
    [season],
  );
  return new Map(rows.map(({ team, ...event }) => [team, event]));
}

/** Whether the day is one of the camp: the season is in mission, and today is one of its days. */
export function atCamp(season: FrameSeason): boolean {
  const { starts_on: first, ends_on: last } = season.days;
  return (
    season.state === 'in_mission' &&
    first !== null &&
    last !== null &&
    first <= season.today &&
    season.today <= last
  );
}

/** What stands beside the queue for `season`. */
export async function readCourse(
  pool: pg.Pool,
  actor: Actor,
  season: FrameSeason,
  requestId: string,
): Promise<Course> {
  const { id } = season;
  const over = season.state === 'archived';
  const camp = atCamp(season);
  const opens = (pattern: string): boolean => sees(actor, pattern, { season: id });
  const plain = (permission: Parameters<typeof asStaff>[2]): boolean =>
    isPlain(authorize(actor, permission, { season: id }));
  const part = async <T>(
    asked: boolean,
    name: string,
    permission: Parameters<typeof asStaff>[2],
    work: (client: pg.PoolClient) => Promise<T>,
  ): Promise<Part<T>> => {
    if (!asked) return undefined;
    try {
      return await asStaff(pool, actor, permission, work);
    } catch (error) {
      failure(error, 'part of Today not read', { requestId, page: `today.${name}` });
      return 'failed';
    }
  };

  const readsTeams = opens('/admin/seasons/[season]/teams');
  const [people, money, events, facts] = await Promise.all([
    readsTeams
      ? part(true, 'teams', 'teams.read', (client) => readTeams(client, id))
      : part(opens('/admin/applications'), 'coming', 'applications.read', async (client) => ({
          coming: await acceptedOf(client, id),
          placed: undefined,
          teams: [],
          leaderless: 0,
        })),
    part(plain('money.view'), 'money', 'money.view', (client) => readMoney(client, id)),
    part(!over && opens('/admin/events'), 'events', 'events.manage', (client) =>
      readEvents(client, id),
    ),
    part(!over && opens('/admin/seasons/[season]/state'), 'state', 'seasons.manage', (client) =>
      readFacts(client, id),
    ),
  ]);
  const teams = people === undefined || people === 'failed' ? [] : people.teams;
  let day: CampDay | undefined;
  if (camp && teams.length > 0) {
    const [phones, late, cash, now] = await Promise.all([
      part(opens('/admin/applications'), 'phones', 'applications.read', (client) =>
        readPhones(client, id, teams),
      ),
      part(opens('/admin/seasons/[season]/tasks'), 'late', 'tasks.manage', (client) =>
        readLate(client, id),
      ),
      part(plain('money.view'), 'cash', 'money.view', (client) => readCash(client, id)),
      part(opens('/admin/events'), 'now', 'events.manage', (client) => readNow(client, id)),
    ]);
    day = {
      phones: phones === undefined || phones === 'failed' ? new Map() : phones,
      late,
      cash,
      now,
    };
  }
  return {
    coming: people,
    money,
    events,
    facts,
    camp: day,
    named: teams.filter(({ leader }) => leader !== null).length,
  };
}
