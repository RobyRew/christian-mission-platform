/**
 * The things that wait, by name (docs/slices/P1-22.md, 3.3): the first of each kind that Today draws, and for what stands
 * in one row for all of its kind, whom it is about. Each runs in the context its count ran in (./counts.ts) and asks the
 * same conditions, so a row is one of those counted. The longest waiting stand first.
 *
 * Names are read here, and nothing of a person's private answers. The reading is recorded once for the whole page
 * (./queue.ts), by how many people were named, so no statement here records it.
 */
import type { RequestKind } from '@platform/apply/portal/requests';
import { EXPORT_IDS } from '@platform/apply/staff/export';
import { lastReminders, type ReminderRecipient } from '@platform/apply/staff/remind';
import { APPLICATIONS, Bindings, conditionsOf } from '@platform/apply/staff/list';
import type { View } from '@platform/apply/staff/view';
import type { Currency, Money } from '@platform/season/finance/money';

import {
  CASH_TO_CONFIRM,
  CONSENT_MISSING,
  EXPENSES_TO_REVIEW,
  type Name,
  NEW_MESSAGES,
  NOT_PUBLISHED,
  OPEN_REQUESTS,
  type Queryable,
  TASKS_LATE,
  TESTIMONIALS_TO_READ,
  TO_COME,
  TO_DECIDE,
  travelMissing,
} from './counts.ts';

/** How many of a kind stand on Today before "All 7". */
export const SHOWN = 3;

export interface Named {
  givenName: string;
  familyName: string;
}

/** A request about personal data, and the day the law gives for it: a month after it was made. */
export interface RequestRow {
  id: string;
  kind: RequestKind;
  name: string;
  askedOn: Date;
  /** `YYYY-MM-DD`. */
  dueOn: string;
}

export interface ApplicationRow extends Named {
  id: string;
  age: number | null;
  returning: boolean;
  sentOn: Date;
}

export interface ExpenseRow extends Money {
  id: string;
  merchant: string | null;
  category: Name;
  /** None for the season's own pot. */
  team: string | null;
}

export interface MessageRow {
  id: string;
  name: string;
  kind: 'message' | 'location';
  /** The subject its writer chose: its key, and its name where somebody gave it one. */
  route: string;
  label: Name | null;
  /** The place offered, for a location. */
  place: string | null;
  sentOn: Date;
}

/** The people one row is about: the first by name, and the applications a reminder of them all would name. */
export interface PeopleRow {
  people: (Named & { id: string })[];
  /** The applications a reminder names, as many as one takes: whoever was never reminded first, then the longest ago. */
  applications: string[];
  /** When somebody of them was last reminded of it; null when nobody was. */
  askedOn: Date | null;
}

/** The cash of one leader or of several, by currency. */
export interface CashRow {
  leaders: Named[];
  amounts: Money[];
}

export interface TaskRow {
  id: string;
  title: string;
  team: string;
  /** The first it was given to, once the team is out: beside a secret team no name stands here. */
  person: Named | null;
  days: number;
}

export interface TestimonialRow {
  id: string;
  name: string;
  season: Name | null;
  sentOn: Date;
}

export interface PageRow {
  key: string;
}

export interface MaterialRow {
  id: string;
  title: Name;
  kind: 'lesson' | 'song' | 'planning' | 'game';
}

async function rowsOf<R>(
  client: Queryable,
  text: string,
  values: readonly unknown[] = [],
): Promise<R[]> {
  return (await client.query(text, values)).rows as R[];
}

export function requestRows(client: Queryable): Promise<RequestRow[]> {
  return rowsOf<RequestRow>(
    client,
    `select r.id::text as id, r.kind, p.given_name || ' ' || p.family_name as name, r.created_at as "askedOn",
            to_char(r.created_at + interval '1 month', 'YYYY-MM-DD') as "dueOn"
       from data_request r join person p on p.id = r.person_id
      where ${OPEN_REQUESTS}
      order by r.created_at, r.id limit $1`,
    [SHOWN],
  );
}

const inSeason = (view: View, season: string): View => ({ ...view, season });

/** The first of the applications to answer, and with them the one that lies open beside the list, wherever it stands. */
export function applicationRows(
  client: Queryable,
  season: string,
  open?: string,
): Promise<ApplicationRow[]> {
  const bound = new Bindings();
  const where = conditionsOf(inSeason(TO_DECIDE, season), 'applications.read', bound);
  return rowsOf<ApplicationRow>(
    client,
    `select id, "givenName", "familyName", age, "returning", "sentOn"
       from (
         select a.id::text as id, a.core ->> 'givenName' as "givenName", a.core ->> 'familyName' as "familyName",
                aged.years as age, a.returnee as "returning", a.submitted_at as "sentOn",
                row_number() over (order by a.submitted_at, a.id) as place
           from ${APPLICATIONS}
          where ${where} and a.person_id is distinct from ctx_person()
       ) waiting
      where place <= ${bound.bind(SHOWN)} or id = ${bound.bind(open?.toLowerCase() ?? null)}
      order by place`,
    bound.values,
  );
}

export async function expenseRows(client: Queryable, season: string): Promise<ExpenseRow[]> {
  const rows = await rowsOf<
    Omit<ExpenseRow, 'amountMinor'> & { amountMinor: string; currency: Currency }
  >(
    client,
    `select e.id::text as id, r.merchant, k.name as category, g.name as team, r.currency,
            r.amount_minor::text as "amountMinor"
       from expense e
       join lateral (
         select x.merchant, x.category_id, x.amount_minor, x.currency from expense_revision x
          where x.expense_id = e.id order by x.number desc limit 1
       ) r on true
       join expense_category k on k.id = r.category_id
       left join lateral (
         select max(y.at) as at from expense_event y
          where y.expense_id = e.id and y.kind in ('submitted', 'answered')
       ) v on true
       left join money_teams($1) g on g.id = e.team_id
      where e.season_id = $1 and ${EXPENSES_TO_REVIEW}
      order by coalesce(v.at, e.updated_at), e.id limit $2`,
    [season, SHOWN],
  );
  return rows.map((row) => ({ ...row, amountMinor: Number(row.amountMinor) }));
}

export function messageRows(client: Queryable): Promise<MessageRow[]> {
  return rowsOf<MessageRow>(
    client,
    `select m.id::text as id, m.name, m.kind, m.route, r.label, p.place, m.created_at as "sentOn"
       from contact_message m
       join contact_route r on r.key = m.route
       left join location_proposal p on p.message_id = m.id
      where ${NEW_MESSAGES}
      order by m.created_at, m.id limit $1`,
    [SHOWN],
  );
}

/** When each of `applications` was last reminded: a parent of anything, a person of how they arrive. */
async function askedOf(
  client: Queryable,
  applications: readonly string[],
  recipient: ReminderRecipient,
): Promise<Map<string, Date>> {
  const asked = await lastReminders(client as Parameters<typeof lastReminders>[0], applications);
  return new Map(
    asked
      .filter(
        (each) =>
          each.recipient === recipient &&
          (recipient === 'guardian' || each.things.includes('travel')),
      )
      .map((each) => [each.application, each.at]),
  );
}

/** The people of a statement over `APPLICATIONS`, by name, with the last reminder of them. */
async function peopleOf(
  client: Queryable,
  where: string,
  bound: Bindings,
  recipient: ReminderRecipient,
): Promise<PeopleRow> {
  const people = await rowsOf<Named & { id: string }>(
    client,
    `select a.id::text as id, a.core ->> 'givenName' as "givenName", a.core ->> 'familyName' as "familyName"
       from ${APPLICATIONS}
      where ${where}
      order by fold_text(a.core ->> 'givenName'), fold_text(a.core ->> 'familyName'), a.id`,
    bound.values,
  );
  const asked = await askedOf(
    client,
    people.map(({ id }) => id),
    recipient,
  );
  const at = (id: string): number => asked.get(id)?.getTime() ?? 0;
  const last = Math.max(0, ...people.map(({ id }) => at(id)));
  return {
    people: people.slice(0, SHOWN),
    applications: people
      .map(({ id }) => id)
      .sort((one, other) => at(one) - at(other))
      .slice(0, EXPORT_IDS),
    askedOn: last === 0 ? null : new Date(last),
  };
}

export function parentRow(client: Queryable, season: string): Promise<PeopleRow> {
  const bound = new Bindings();
  const where = conditionsOf(inSeason(CONSENT_MISSING, season), 'applications.read', bound);
  return peopleOf(client, where, bound, 'guardian');
}

export function travelRow(client: Queryable, season: string): Promise<PeopleRow> {
  const bound = new Bindings();
  const where = `${travelMissing(bound)} and a.season_id = ${bound.bind(season)}::uuid`;
  return peopleOf(client, where, bound, 'person');
}

/** The people accepted and in no team, the first of them by name. */
export async function unplacedRow(client: Queryable, season: string): Promise<Named[]> {
  return rowsOf<Named>(
    client,
    `select p.given_name as "givenName", p.family_name as "familyName"
       from team_candidates($1) p
      where not exists (select from team_member m where m.season_id = $1 and m.person_id = p.person)
      order by fold_text(p.given_name), fold_text(p.family_name), p.person limit $2`,
    [season, SHOWN],
  );
}

/** The first day of a season whose teams nobody has opened, and whether it has gone by where the season takes place. */
export interface OpeningRow {
  startsOn: string | null;
  begun: boolean;
}

export async function openingRow(client: Queryable, season: string): Promise<OpeningRow> {
  const [row] = await rowsOf<OpeningRow>(
    client,
    `select starts_on::text as "startsOn",
            coalesce(starts_on < (now() at time zone time_zone)::date, false) as begun
       from season where id = $1`,
    [season],
  );
  return row ?? { startsOn: null, begun: false };
}

/** The people who owe a contribution, by name; the page of the contributions has the amounts. */
export async function contributionRow(client: Queryable, season: string): Promise<PeopleRow> {
  const people = await rowsOf<Named & { id: string }>(
    client,
    `select c.application::text as id, c.given_name as "givenName", c.family_name as "familyName"
       from contribution_list($1) c
      where ${TO_COME}
      order by fold_text(c.given_name), fold_text(c.family_name), c.application`,
    [season],
  );
  // When they were asked is read by whoever may read the reminders, which setting a contribution does not give.
  return {
    people: people.slice(0, SHOWN),
    applications: people.map(({ id }) => id).slice(0, EXPORT_IDS),
    askedOn: null,
  };
}

export async function cashRow(client: Queryable, season: string): Promise<CashRow> {
  const leaders = await rowsOf<Named>(
    client,
    `select distinct n.given_name as "givenName", n.family_name as "familyName"
       from cash_advance c join money_names($1) n on n.person = c.leader_id
      where c.season_id = $1 and ${CASH_TO_CONFIRM}
      order by 1, 2`,
    [season],
  );
  const amounts = await rowsOf<{ amountMinor: string; currency: Currency }>(
    client,
    `select sum(c.amount_minor)::text as "amountMinor", c.currency
       from cash_advance c where c.season_id = $1 and ${CASH_TO_CONFIRM}
      group by c.currency order by c.currency`,
    [season],
  );
  return {
    leaders,
    amounts: amounts.map((row) => ({ ...row, amountMinor: Number(row.amountMinor) })),
  };
}

export async function taskRows(client: Queryable, season: string): Promise<TaskRow[]> {
  const rows = await rowsOf<
    Omit<TaskRow, 'person'> & { givenName: string | null; familyName: string | null }
  >(
    client,
    `select t.id::text as id, t.title, g.name as team, current_date - t.due_on as days,
            p.given_name as "givenName", p.family_name as "familyName"
       from task t
       join task_teams($1) g on g.team = t.team_id
       left join lateral (
         select n.given_name, n.family_name
           from task_assignee a join task_people(t.team_id) n on n.person = a.person_id
          where a.task_id = t.id and g.is_out order by a.created_at, a.person_id limit 1
       ) p on true
      where t.season_id = $1 and ${TASKS_LATE}
      order by t.due_on, t.title, t.id limit $2`,
    [season, SHOWN],
  );
  return rows.map(({ givenName, familyName, ...row }) => ({
    ...row,
    person: givenName === null || familyName === null ? null : { givenName, familyName },
  }));
}

export function testimonialRows(client: Queryable): Promise<TestimonialRow[]> {
  return rowsOf<TestimonialRow>(
    client,
    `select t.id::text as id, t.name, s.name as season, t.created_at as "sentOn"
       from testimonial t left join season s on s.id = t.season_id
      where ${TESTIMONIALS_TO_READ}
      order by t.created_at, t.id limit $1`,
    [SHOWN],
  );
}

export function pageRows(client: Queryable): Promise<PageRow[]> {
  return rowsOf<PageRow>(
    client,
    `select p.key from page p
      where exists (select from page_revision v where v.page_id = p.id and v.status = 'draft')
      order by p.created_at, p.key limit $1`,
    [SHOWN],
  );
}

export function materialRows(client: Queryable): Promise<MaterialRow[]> {
  return rowsOf<MaterialRow>(
    client,
    `select r.id::text as id, r.title, r.kind from resource r
      where ${NOT_PUBLISHED}
      order by r.created_at, r.id limit $1`,
    [SHOWN],
  );
}
