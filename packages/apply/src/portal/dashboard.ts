/**
 * The season's dashboard of a person (docs/slices/P2-02.md; POR-01): for each application of a season that
 * is not archived, its status, the next step that status asks of the person, the time until the season
 * starts and the season's coming dates. Read in the person's own context; the reading of the applications
 * is recorded, as the list of one's applications records it.
 *
 * The announcements meant for the person (docs/slices/P2-08.md, COM-05) are read beside them, in the same
 * context, where the table's row security gives those of every season the person is in. Events are not read
 * here: their table arrives with P2-07 (decision 5).
 */
import { isId } from '@platform/core/access/scopes';
import { dayIn, remaining } from '@platform/core/season/time';
import { recordAccess } from '@platform/db/records';
import { type Announcement, ownAnnouncements } from '@platform/email/campaigns/announcements';

import type { ApplicationStatus, Client } from '../application.ts';

/**
 * What the dashboard asks of the person next, by the application's status:
 *
 * - `send`: a draft of a season that takes applications today: finish and send it.
 * - `closed`: a draft of a season that no longer takes applications: it cannot be sent.
 * - `sent`: sent; the person may still change it until review starts (APL-14).
 * - `review`, `accepted`, `waitlisted`, `declined`, `withdrawn`: the decision so far, with what follows it.
 */
export type NextStep =
  'send' | 'closed' | 'sent' | 'review' | 'accepted' | 'waitlisted' | 'declined' | 'withdrawn';

/** The season's dates the dashboard lists, by the names of the season's columns. */
export const DASHBOARD_DATES = [
  'registrationCloses',
  'trainingDay',
  'start',
  'end',
  'evaluationDay',
] as const;

export type DashboardDate = (typeof DASHBOARD_DATES)[number];

/** One season of the dashboard, with the person's application to it. */
export interface DashboardSeason {
  application: string;
  season: string;
  seasonSlug: string;
  /** The season's name in each language it has. */
  seasonName: Record<string, string>;
  status: ApplicationStatus;
  next: NextStep;
  /** The season's own time zone, which its dates are days of. */
  timeZone: string;
  /** The instant the season starts (ISO 8601), or null while it has no start date. */
  startsAt: string | null;
  /** Whole days until that instant, or null at or past it or without one. */
  daysLeft: number | null;
  /** Whether the season is in mission now. */
  inMission: boolean;
  /** The season's dates from today on, in the season's zone, in the order of the calendar. */
  dates: { date: DashboardDate; day: string }[];
}

export interface Dashboard {
  /** The applications of seasons that are not archived, the soonest start first. */
  seasons: DashboardSeason[];
  /** How many of the person's applications are of archived seasons. */
  earlier: number;
  /** The announcements of the seasons the person is in, the newest first (docs/slices/P2-08.md). */
  announcements: Announcement[];
}

/** The next step of an application of `status`, to a season that takes applications today or not. */
export function nextStepOf(status: ApplicationStatus, accepts: boolean): NextStep {
  switch (status) {
    case 'draft':
      return accepts ? 'send' : 'closed';
    case 'submitted':
      return 'sent';
    case 'in_review':
      return 'review';
    case 'accepted':
    case 'waitlisted':
    case 'declined':
    case 'withdrawn':
      return status;
  }
}

interface Row {
  id: string;
  season_id: string;
  slug: string;
  name: unknown;
  status: ApplicationStatus;
  state: string;
  time_zone: string;
  accepts: boolean;
  starts_at: Date | string | null;
  registration_closes_on: string | null;
  training_day: string | null;
  starts_on: string | null;
  ends_on: string | null;
  evaluation_day: string | null;
}

function textsOf(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/**
 * The dates of `row` that fall on `today` or later, each a day `YYYY-MM-DD`, in the order of the calendar
 * and, on one day, in the order of `DASHBOARD_DATES`.
 */
export function comingDates(
  row: Pick<
    Row,
    'registration_closes_on' | 'training_day' | 'starts_on' | 'ends_on' | 'evaluation_day'
  >,
  today: string,
): { date: DashboardDate; day: string }[] {
  const days: Record<DashboardDate, string | null> = {
    registrationCloses: row.registration_closes_on,
    trainingDay: row.training_day,
    start: row.starts_on,
    end: row.ends_on,
    evaluationDay: row.evaluation_day,
  };
  return DASHBOARD_DATES.flatMap((date) => {
    const day = days[date];
    return day === null || day < today ? [] : [{ date, day }];
  }).sort((one, other) => (one.day < other.day ? -1 : one.day > other.day ? 1 : 0));
}

/**
 * The dashboard of `person` at `now`, in the person's own context. A text that is no id has no dashboard.
 */
export async function readDashboard(client: Client, person: string, now: Date): Promise<Dashboard> {
  if (!isId(person)) return { seasons: [], earlier: 0, announcements: [] };
  const { rows } = await client.query(
    `select a.id::text as id, s.id::text as season_id, s.slug, s.name, a.status, s.state, s.time_zone,
            season_accepts_applications(s.id) as accepts,
            case when s.starts_on is null then null
                 else season_start_instant(s.starts_on, s.start_hour, s.time_zone) end as starts_at,
            s.registration_closes_on::text as registration_closes_on,
            s.training_day::text as training_day, s.starts_on::text as starts_on,
            s.ends_on::text as ends_on, s.evaluation_day::text as evaluation_day
       from application a join season s on s.id = a.season_id
      where a.person_id = $1
      order by s.starts_on nulls last, a.created_at, a.id`,
    [person],
  );
  const all = rows as Row[];
  await recordAccess(client, {
    kind: 'read',
    subject: 'application',
    filter: { person_id: person },
    rowCount: all.length,
  });
  const seasons = all
    .filter((row) => row.state !== 'archived')
    .map((row): DashboardSeason => {
      const startsAt = row.starts_at === null ? null : new Date(row.starts_at);
      const today = dayIn(now, row.time_zone) ?? now.toISOString().slice(0, 10);
      return {
        application: row.id,
        season: row.season_id,
        seasonSlug: row.slug,
        seasonName: textsOf(row.name),
        status: row.status,
        next: nextStepOf(row.status, row.accepts),
        timeZone: row.time_zone,
        startsAt: startsAt === null ? null : startsAt.toISOString(),
        daysLeft: startsAt === null ? null : (remaining(startsAt, now)?.days ?? null),
        inMission: row.state === 'in_mission',
        dates: comingDates(row, today),
      };
    });
  return {
    seasons,
    earlier: all.length - seasons.length,
    announcements: await ownAnnouncements(client),
  };
}
