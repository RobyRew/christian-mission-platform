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

import { type ApplicationStatus, type Client, GUARDIAN_REQUESTS } from '../application.ts';
import { toldStatus } from '../told.ts';

/**
 * What the dashboard asks of the person next, by the application's status:
 *
 * - `send`: a draft of a season that takes applications today: finish and send it.
 * - `closed`: a draft of a season that no longer takes applications: it cannot be sent.
 * - `sent`: sent, and no answer told. That somebody of the office opened it is theirs to know (../told.ts).
 * - `accepted`, `waitlisted`, `declined`, `withdrawn`: the decision so far, with what follows it.
 */
export type NextStep =
  'send' | 'closed' | 'sent' | 'accepted' | 'waitlisted' | 'declined' | 'withdrawn';

/** The season's dates the dashboard lists, by the names of the season's columns. */
export const DASHBOARD_DATES = [
  'registrationCloses',
  'trainingDay',
  'start',
  'end',
  'evaluationDay',
] as const;

export type DashboardDate = (typeof DASHBOARD_DATES)[number];

/**
 * The asking of a guardian for the application of a minor, sent and not decided, that has neither their consent nor
 * their refusal: nobody was asked by email yet (`unasked`), they were asked and may be asked again now (`again`), or
 * they were asked as often as the limits of decision 22 let the application for now, or under other details than the
 * ones a no was given to (`asked`).
 */
export type GuardianWait = 'unasked' | 'again' | 'asked';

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
  /** For the application of a minor that waits for a guardian's consent: how the asking stands. Null for any other. */
  guardian: GuardianWait | null;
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
    case 'in_review':
      return 'sent';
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
  guardian: GuardianWait | null;
}

/**
 * What stands between a minor's application `a` and a decision: the consent of a guardian, as
 * `readOwnApplication` of ../application.ts reads it, and told by a state alone. An answer counts while nobody
 * was asked again after it, so a refusal is no wait until the person asks once more. The limits are the ones that
 * page draws its button by: the home page offers no "Ask again" that is not there.
 */
const GUARDIAN_STATE = `case
              when a.minor and ${toldStatus('a')} in ('submitted', 'waitlisted')
                   and not application_guardian_consent(a.id)
                   and not exists (
                     select from consent c
                      where c.application_id = a.id
                        and c.kind in ('guardian_processing', 'guardian_rules')
                        and not exists (
                          select from guardian_consent_request r
                           where r.application_id = a.id and r.created_at > c.created_at
                        )
                   )
              then (select case
                             when count(*) = 0 then 'unasked'
                             when count(*) >= ${String(GUARDIAN_REQUESTS.all)}
                                  or count(*) filter (where r.created_at > now() - interval '24 hours')
                                     >= ${String(GUARDIAN_REQUESTS.day)}
                                  or guardian_once_refused(a.id) then 'asked'
                             else 'again'
                           end
                      from guardian_consent_request r
                     where r.application_id = a.id)
            end`;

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
    `select a.id::text as id, s.id::text as season_id, s.slug, s.name, ${toldStatus('a')} as status,
            s.state, s.time_zone, season_accepts_applications(s.id) as accepts,
            case when s.starts_on is null then null
                 else season_start_instant(s.starts_on, s.start_hour, s.time_zone) end as starts_at,
            s.registration_closes_on::text as registration_closes_on,
            s.training_day::text as training_day, s.starts_on::text as starts_on,
            s.ends_on::text as ends_on, s.evaluation_day::text as evaluation_day,
            ${GUARDIAN_STATE} as guardian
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
        guardian: row.guardian,
      };
    });
  return {
    seasons,
    earlier: all.length - seasons.length,
    announcements: await ownAnnouncements(client),
  };
}
