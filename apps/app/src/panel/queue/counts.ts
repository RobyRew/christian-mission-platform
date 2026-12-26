/**
 * The statements that count what waits (docs/slices/P1-22.md, 3.3), a number of the organisation or one for each season
 * that is not archived. Each runs in a context made for the permission of the page its row opens, and the database
 * counts only the rows that context reaches, narrowed as that page narrows them. Counting reads no row's content, so no
 * read is recorded.
 */
import { APPLICATIONS, Bindings, conditionsOf, reachOf } from '@platform/apply/staff/list';
import { type View, viewOf } from '@platform/apply/staff/view';

/** Anything that runs a statement: a client of a transaction. */
export interface Queryable {
  query(text: string, values?: readonly unknown[]): Promise<{ rows: unknown[] }>;
}

/** A name in each language it has, as the database keeps it. */
export type Name = Readonly<Record<string, string>>;

/** How many rows wait in one season. */
export interface SeasonCount {
  season: string;
  count: number;
}

/** The number a statement of one `count` column gives. */
async function countOf(
  client: Queryable,
  text: string,
  values: readonly unknown[] = [],
): Promise<number> {
  const result = await client.query(text, values);
  const [row] = result.rows as { count?: unknown }[];
  return typeof row?.count === 'number' ? row.count : 0;
}

/** The rows of a statement that gives `season` and `count`, those above zero. */
async function seasonCounts(
  client: Queryable,
  text: string,
  values: readonly unknown[] = [],
): Promise<SeasonCount[]> {
  const result = await client.query(text, values);
  return (result.rows as SeasonCount[]).filter((row) => row.count > 0);
}

// ---------------------------------------------------------------------------------------------------------
// What a statement of a count and one of its rows ask alike
// ---------------------------------------------------------------------------------------------------------

/** The open requests about personal data; nobody answers their own. */
export const OPEN_REQUESTS = `r.state = 'open' and r.person_id is distinct from ctx_person()`;

/** The messages of the inbox that are new and not marked spam. */
export const NEW_MESSAGES = `m.status = 'new' and m.spam_at is null`;

/** The submitted expenses the context reviews and the person of the context did not write. */
export const EXPENSES_TO_REVIEW = `e.state = 'submitted' and e.author_id is distinct from ctx_person()
        and expense_review_reach(e.season_id, e.entered_by_treasurer)`;

/** The cash neither confirmed by who received it nor cancelled. */
export const CASH_TO_CONFIRM = 'c.confirmed_at is null and c.voided_at is null';

/** The tasks past their day and not done. */
export const TASKS_LATE = `t.state <> 'done' and t.due_on < current_date`;

/** The testimonials of the reach that wait for a decision. */
export const TESTIMONIALS_TO_READ = `t.status = 'pending'`;

/** The resources that are not published. */
export const NOT_PUBLISHED = 'r.published_at is null';

/** The states of a season whose accepted people are placed in teams. */
export const PLACING = `s.state in ('registration_open', 'preparation', 'in_mission')`;

/** An accepted person who has an amount to give and has not given it. */
export const TO_COME = `c.state = 'pending' and coalesce(c.amount_minor, c.cost_minor, 0) > 0`;

/** The applications that wait for an answer, and the minors whose parent has not agreed, as the table narrows to them. */
export const TO_DECIDE: View = viewOf(new URLSearchParams('status=submitted&status=in_review'));
export const CONSENT_MISSING: View = viewOf(
  new URLSearchParams(
    'status=submitted&status=in_review&status=accepted&status=waitlisted&flag=consent_missing',
  ),
);

/** Over `APPLICATIONS`: accepted, and nothing said of how they arrive, while the season still asks for it. */
export function travelMissing(bound: Bindings): string {
  return `${reachOf('applications.read', bound)}
    and a.status = 'accepted' and s.state not in ('in_mission', 'thanks', 'archived')
    and not exists (select from travel_details d where d.application_id = a.id)`;
}

/** How many people are accepted in a season, for whoever reads the applications and not the teams. */
export function acceptedOf(client: Queryable, season: string): Promise<number> {
  const bound = new Bindings();
  const where = conditionsOf(
    { ...viewOf(new URLSearchParams('status=accepted')), season },
    'applications.read',
    bound,
  );
  return countOf(
    client,
    `select count(*)::integer as count from ${APPLICATIONS} where ${where}`,
    bound.values,
  );
}

// ---------------------------------------------------------------------------------------------------------
// The counts
// ---------------------------------------------------------------------------------------------------------

export function openRequests(client: Queryable): Promise<number> {
  return countOf(
    client,
    `select count(*)::integer as count from data_request r where ${OPEN_REQUESTS}`,
  );
}

/**
 * How many applications of `view` the context reads in each season, by the conditions of the table itself, so that a
 * number is the number of rows its link lists. Nobody answers their own, so with `others` it is not counted.
 */
export function applicationsOf(
  client: Queryable,
  view: View,
  others = false,
): Promise<SeasonCount[]> {
  const bound = new Bindings();
  const where = conditionsOf(view, 'applications.read', bound);
  return seasonCounts(
    client,
    `select s.id::text as season, count(*)::integer as count
       from ${APPLICATIONS}
      where ${where} and s.state <> 'archived'
            ${others ? 'and a.person_id is distinct from ctx_person()' : ''}
      group by s.id`,
    bound.values,
  );
}

export function expensesToReview(client: Queryable): Promise<SeasonCount[]> {
  return seasonCounts(
    client,
    `select e.season_id::text as season, count(*)::integer as count
       from expense e join season s on s.id = e.season_id
      where ${EXPENSES_TO_REVIEW} and s.state <> 'archived'
      group by e.season_id`,
  );
}

export function newMessages(client: Queryable): Promise<number> {
  return countOf(
    client,
    `select count(*)::integer as count from contact_message m where ${NEW_MESSAGES}`,
  );
}

export function cashToConfirm(client: Queryable): Promise<SeasonCount[]> {
  return seasonCounts(
    client,
    `select c.season_id::text as season, count(*)::integer as count
       from cash_advance c join season s on s.id = c.season_id
      where ${CASH_TO_CONFIRM} and s.state <> 'archived'
      group by c.season_id`,
  );
}

export function travelToCome(client: Queryable): Promise<SeasonCount[]> {
  const bound = new Bindings();
  return seasonCounts(
    client,
    `select s.id::text as season, count(*)::integer as count
       from ${APPLICATIONS}
      where ${travelMissing(bound)}
      group by s.id`,
    bound.values,
  );
}

export function peopleToPlace(client: Queryable): Promise<SeasonCount[]> {
  return seasonCounts(
    client,
    `select s.id::text as season, count(*)::integer as count
       from season s
      cross join lateral team_candidates(s.id) p
      where ${PLACING}
        and not exists (select from team_member m where m.season_id = s.id and m.person_id = p.person)
      group by s.id`,
  );
}

/**
 * The seasons whose teams nobody has opened or set an hour for, one each, from a week before their first day until their
 * last (docs/slices/P1-24.md, sections 2 and 4). Nothing opens them in the office's place: the morning after the first
 * day stands for the press of a person alone, so a season that has begun is told of still. An hour after the first day
 * counts as none, for the camp would begin with the teams a secret (a year typed wrong does that); once the season has
 * begun, one of today or of tomorrow is somebody's answer to this row.
 */
export function teamsToOpen(client: Queryable): Promise<SeasonCount[]> {
  return seasonCounts(
    client,
    `select s.id::text as season, count(*)::integer as count
       from season s
      cross join lateral team_opening_read(s.id) o
      where ${PLACING}
        and (now() at time zone s.time_zone)::date between s.starts_on - 7 and coalesce(s.ends_on, s.starts_on)
        and o.participants = 'secret' and o.teams_out = 0 and o.people > 0
        and (o.way is null
             or (o.opens_at at time zone s.time_zone)::date
                > greatest(s.starts_on, (now() at time zone s.time_zone)::date + 1))
      group by s.id`,
  );
}

export function contributionsToCome(client: Queryable): Promise<SeasonCount[]> {
  return seasonCounts(
    client,
    `select s.id::text as season, count(*)::integer as count
       from season s
      cross join lateral contribution_list(s.id) c
      where s.state <> 'archived' and ${TO_COME}
      group by s.id`,
  );
}

export function tasksLate(client: Queryable): Promise<SeasonCount[]> {
  return seasonCounts(
    client,
    `select t.season_id::text as season, count(*)::integer as count
       from task t join season s on s.id = t.season_id
      where ${TASKS_LATE} and s.state <> 'archived'
      group by t.season_id`,
  );
}

export function testimonialsToRead(client: Queryable): Promise<number> {
  return countOf(
    client,
    `select count(*)::integer as count from testimonial t where ${TESTIMONIALS_TO_READ}`,
  );
}

/** The pages of the public site that have a draft, which is not yet what the site shows. */
export function pageDrafts(client: Queryable): Promise<number> {
  return countOf(
    client,
    `select count(distinct page_id)::integer as count from page_revision where status = 'draft'`,
  );
}

export function materialsNotPublished(client: Queryable): Promise<number> {
  return countOf(
    client,
    `select count(*)::integer as count from resource r where ${NOT_PUBLISHED}`,
  );
}

/** The time a failed job is told for, as the server's page tells it: the last day. */
const JOBS_SINCE_MS = 86_400_000;

/** The jobs that failed for good in the last day. */
export function failedJobs(client: Queryable, now: Date = new Date()): Promise<number> {
  return countOf(
    client,
    `select count(*)::integer as count from job
      where state = 'dead' and finished_at >= $1::timestamptz`,
    [new Date(now.getTime() - JOBS_SINCE_MS).toISOString()],
  );
}
