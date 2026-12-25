/**
 * The seasons an applicant's pages name (docs/slices/P1-12.md, part 3, rulings 41 and 42): read from the
 * season's own row, which is the organisation's and no person's, so a reader needs no context.
 */
import { SLUG, SLUG_MAX } from '@platform/season/input';
import type { SeasonState } from '@platform/core/season/states';
import type { Queryable } from '@platform/db/context';
import type { Translated } from '@platform/forms/definition';

/** A season as these pages show it. Days are `YYYY-MM-DD`, in the season's own zone. */
export interface ApplySeason {
  id: string;
  slug: string;
  /** The name in each language it has; English is always there. */
  name: Translated;
  /**
   * The town or region of the mission as visitors read it (docs/slices/P1-21.md); null when none was given.
   * `SeasonCard.place` of the form is another thing: the venue of the training.
   */
  place: Translated | null;
  state: SeasonState;
  timeZone: string;
  registrationOpensOn: string | null;
  registrationClosesOn: string | null;
  trainingDay: string | null;
  startsOn: string | null;
  endsOn: string | null;
  evaluationDay: string | null;
  /**
   * What the season promises (docs/slices/P1-22.md, P-297), each null when it promises nothing: the day of the
   * answers, the days the contribution and the travel details are due, and the age that is said. The lowest age
   * that is taken is not read here nor anywhere an applicant's page is drawn.
   */
  answersOn: string | null;
  contributionDueOn: string | null;
  travelDueOn: string | null;
  statedAge: number | null;
  /** Whether it takes applications at this moment (`season_accepts_applications`), by its state and dates. */
  accepts: boolean;
}

/** The days a season promises that have not gone by in its own zone: one that has asks for nothing any more. */
export function daysAhead(
  season: Pick<ApplySeason, 'timeZone' | 'answersOn' | 'contributionDueOn' | 'travelDueOn'>,
  now = new Date(),
): Pick<ApplySeason, 'answersOn' | 'contributionDueOn' | 'travelDueOn'> {
  // The calendar of `en-CA` writes a day as `YYYY-MM-DD`.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: season.timeZone }).format(now);
  const ahead = (day: string | null): string | null => (day !== null && day >= today ? day : null);
  return {
    answersOn: ahead(season.answersOn),
    contributionDueOn: ahead(season.contributionDueOn),
    travelDueOn: ahead(season.travelDueOn),
  };
}

const COLUMNS = `s.id::text as id, s.slug, s.name, s.place, s.state, s.time_zone,
  s.registration_opens_on::text as registration_opens_on,
  s.registration_closes_on::text as registration_closes_on, s.training_day::text as training_day,
  s.starts_on::text as starts_on, s.ends_on::text as ends_on, s.evaluation_day::text as evaluation_day,
  s.answers_on::text as answers_on, s.contribution_due_on::text as contribution_due_on,
  s.travel_due_on::text as travel_due_on, s.stated_age,
  season_accepts_applications(s.id) as accepts`;

interface Row {
  id: string;
  slug: string;
  name: Translated;
  place: Translated | null;
  state: SeasonState;
  time_zone: string;
  registration_opens_on: string | null;
  registration_closes_on: string | null;
  training_day: string | null;
  starts_on: string | null;
  ends_on: string | null;
  evaluation_day: string | null;
  answers_on: string | null;
  contribution_due_on: string | null;
  travel_due_on: string | null;
  stated_age: number | null;
  accepts: boolean;
}

function seasonOf(row: Row): ApplySeason {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    place: row.place ?? null,
    state: row.state,
    timeZone: row.time_zone,
    registrationOpensOn: row.registration_opens_on,
    registrationClosesOn: row.registration_closes_on,
    trainingDay: row.training_day,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    evaluationDay: row.evaluation_day,
    answersOn: row.answers_on ?? null,
    contributionDueOn: row.contribution_due_on ?? null,
    travelDueOn: row.travel_due_on ?? null,
    statedAge: row.stated_age ?? null,
    accepts: row.accepts,
  };
}

/**
 * The season of a slug, or `null` for a slug out of form, one that names no season, and a season in draft,
 * which no page names before it is announced.
 */
export async function seasonBySlug(
  client: Queryable,
  slug: string | undefined,
): Promise<ApplySeason | null> {
  if (slug === undefined || slug.length > SLUG_MAX || !SLUG.test(slug)) return null;
  const { rows } = (await client.query(
    `select ${COLUMNS} from season s where s.slug = $1 and s.state <> 'draft'`,
    [slug],
  )) as { rows: Row[] };
  const [row] = rows;
  return row === undefined ? null : seasonOf(row);
}

/** The seasons that take applications at this moment, the first to start first (ruling 41). */
export async function openSeasons(client: Queryable): Promise<ApplySeason[]> {
  const { rows } = (await client.query(
    `select ${COLUMNS} from season s
      where s.state <> 'draft' and season_accepts_applications(s.id)
      order by s.starts_on nulls last, s.slug`,
  )) as { rows: Row[] };
  return rows.map(seasonOf);
}

/**
 * The first day a season out of draft opens its registration that is still to come in its own zone, or
 * `null` when none is set: what `/apply` says when nothing is open.
 */
export async function nextOpening(client: Queryable): Promise<ApplySeason | null> {
  const { rows } = (await client.query(
    `select ${COLUMNS} from season s
      where s.state in ('announced', 'registration_open')
        and s.registration_opens_on > (now() at time zone s.time_zone)::date
      order by s.registration_opens_on, s.slug
      limit 1`,
  )) as { rows: Row[] };
  const [row] = rows;
  return row === undefined ? null : seasonOf(row);
}
