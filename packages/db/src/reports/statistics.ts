/**
 * The statistics (docs/slices/P2-13.md; ADM-06): applications by status, region, country, age band and week;
 * the season comparison; the visits of the public site and the presses of the donate action. Counts only:
 * each figure comes from a function of 0044_reports.sql that asks the transaction's context first, so a
 * reader without the permission gets nothing and a Regional Coordinator gets their region's. Every value is
 * bound.
 */
import { normalId } from '@platform/core/access/scopes';

import type { Queryable } from '../context.ts';
import { ReportError } from './errors.ts';

/** The statuses of a sent application, in the order of its life. */
export const SENT_STATUSES = [
  'submitted',
  'in_review',
  'accepted',
  'waitlisted',
  'declined',
  'withdrawn',
] as const;
export type SentStatus = (typeof SENT_STATUSES)[number];

/** The age bands on the season's first day (choice 2). */
export const AGE_BANDS = [
  'under_16',
  '16_17',
  '18_24',
  '25_34',
  '35_49',
  '50_plus',
  'unknown',
] as const;
export type AgeBand = (typeof AGE_BANDS)[number];

/** The periods the figures of the public site are read over, in days. */
export const SITE_PERIODS = [7, 30, 90, 365] as const;
export type SitePeriod = (typeof SITE_PERIODS)[number];
export const DEFAULT_SITE_PERIOD: SitePeriod = 30;

/** The most weeks a chart of applications by week draws; earlier weeks are left out. */
export const MOST_WEEKS = 104;
/** The weeks of a season's line in the comparison; later submissions are counted in the last. */
export const CURVE_WEEKS = 52;
/** The seasons the comparison draws as lines (choice 3). */
export const CURVE_SEASONS = 6;

/** One count under a key. */
export interface Bucket {
  key: string;
  count: number;
}

export interface ApplicationFigures {
  total: number;
  status: Record<SentStatus, number>;
  /** By region key, the most first; the empty key counts applications without a region. */
  regions: Bucket[];
  /** By country code, the most first; `ZZ` counts those without one. */
  countries: Bucket[];
  ages: Record<AgeBand, number>;
  /** By the Monday of the week of sending (`YYYY-MM-DD`), oldest first, weeks without one counted 0. */
  weeks: Bucket[];
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function isSentStatus(value: string): value is SentStatus {
  return (SENT_STATUSES as readonly string[]).includes(value);
}

function isAgeBand(value: string): value is AgeBand {
  return (AGE_BANDS as readonly string[]).includes(value);
}

function zeroes<K extends string>(keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;
}

/** The day `days` after `day`, both `YYYY-MM-DD` in UTC. */
export function addDays(day: string, days: number): string {
  const moment = new Date(`${day}T00:00:00Z`);
  moment.setUTCDate(moment.getUTCDate() + days);
  return moment.toISOString().slice(0, 10);
}

/** The day of a moment in UTC, `YYYY-MM-DD`. */
export function dayOf(moment: Date): string {
  return moment.toISOString().slice(0, 10);
}

/**
 * The season an address names (`?season=`): none for an empty or missing value, else its id, normalised. A
 * text that is no id is `ReportError('invalid', ['season'])`.
 */
export function seasonParameter(value: string | null): string | undefined {
  if (value === null || value === '') return undefined;
  const id = normalId(value);
  if (id === undefined) throw new ReportError('invalid', ['season']);
  return id;
}

/** The period an address names (`?days=`): 30 when none; one of `SITE_PERIODS`, else `invalid`. */
export function periodParameter(value: string | null): SitePeriod {
  if (value === null || value === '') return DEFAULT_SITE_PERIOD;
  const period = SITE_PERIODS.find((each) => String(each) === value);
  if (period === undefined) throw new ReportError('invalid', ['days']);
  return period;
}

function sortedBuckets(counts: Map<string, number>): Bucket[] {
  return [...counts.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((one, other) => other.count - one.count || one.key.localeCompare(other.key));
}

/** The weeks from the first to the last given, each Monday once, those without a count at 0. */
function filledWeeks(counts: Map<string, number>): Bucket[] {
  const known = [...counts.keys()].sort();
  const first = known[0];
  const last = known.at(-1);
  if (first === undefined || last === undefined) return [];
  const weeks: Bucket[] = [];
  for (let week = first; week <= last; week = addDays(week, 7)) {
    weeks.push({ key: week, count: counts.get(week) ?? 0 });
  }
  return weeks.slice(-MOST_WEEKS);
}

/**
 * The sent applications of `season`, or of every season the context reaches when none is given, counted as
 * `ApplicationFigures` says. Called under the context of `statistics.people` (or the reports' job).
 */
export async function readApplicationFigures(
  client: Queryable,
  season: string | undefined,
): Promise<ApplicationFigures> {
  const rows = rowsOf<{ dimension: string; bucket: string; total: number }>(
    await client.query(
      `select dimension, bucket, total from application_figures($1::uuid) order by dimension, bucket`,
      [season ?? null],
    ),
  );
  const status = zeroes(SENT_STATUSES);
  const ages = zeroes(AGE_BANDS);
  const regions = new Map<string, number>();
  const countries = new Map<string, number>();
  const weeks = new Map<string, number>();
  let total = 0;
  for (const row of rows) {
    switch (row.dimension) {
      case 'status':
        total += row.total;
        if (isSentStatus(row.bucket)) status[row.bucket] += row.total;
        break;
      case 'age':
        if (isAgeBand(row.bucket)) ages[row.bucket] += row.total;
        break;
      case 'region':
        regions.set(row.bucket, row.total);
        break;
      case 'country':
        countries.set(row.bucket, row.total);
        break;
      case 'week':
        weeks.set(row.bucket, row.total);
        break;
      default:
        break;
    }
  }
  return {
    total,
    status,
    regions: sortedBuckets(regions),
    countries: sortedBuckets(countries),
    ages,
    weeks: filledWeeks(weeks),
  };
}

/** One season of the comparison. */
export interface SeasonFigures {
  id: string;
  name: Record<string, string>;
  state: string;
  startsOn: string | null;
  total: number;
  status: Record<SentStatus, number>;
  /**
   * The applications sent up to the end of each week since registration opened, week 0 first; empty for a
   * season beyond the `CURVE_SEASONS` latest.
   */
  curve: number[];
}

/**
 * Every season with a sent application the context reaches, the latest start first (a season without dates
 * last), with its applications by status and, for the `CURVE_SEASONS` latest, the line of the comparison.
 */
export async function readSeasonComparison(client: Queryable): Promise<SeasonFigures[]> {
  const rows = rowsOf<{
    season: string;
    name: Record<string, string>;
    state: string;
    starts_on: string | null;
    status: string;
    total: number;
  }>(
    await client.query(
      `select season::text as season, name, state, starts_on::text as starts_on, status, total
         from season_figures()`,
    ),
  );
  const seasons = new Map<string, SeasonFigures>();
  for (const row of rows) {
    const known = seasons.get(row.season) ?? {
      id: row.season,
      name: row.name,
      state: row.state,
      startsOn: row.starts_on,
      total: 0,
      status: zeroes(SENT_STATUSES),
      curve: [],
    };
    known.total += row.total;
    if (isSentStatus(row.status)) known.status[row.status] += row.total;
    seasons.set(row.season, known);
  }
  const ordered = [...seasons.values()].sort(
    (one, other) =>
      (other.startsOn ?? '').localeCompare(one.startsOn ?? '') || one.id.localeCompare(other.id),
  );

  const drawn = new Set(ordered.slice(0, CURVE_SEASONS).map((each) => each.id));
  const points = rowsOf<{ season: string; week: number; total: number }>(
    await client.query(`select season::text as season, week, total from season_curve()`),
  );
  const weekly = new Map<string, number[]>();
  for (const point of points) {
    if (!drawn.has(point.season)) continue;
    const counts = weekly.get(point.season) ?? [];
    const week = Math.min(Math.max(point.week, 0), CURVE_WEEKS - 1);
    counts[week] = (counts[week] ?? 0) + point.total;
    weekly.set(point.season, counts);
  }
  for (const each of ordered) {
    const counts = weekly.get(each.id);
    if (counts === undefined) continue;
    let sum = 0;
    each.curve = Array.from({ length: counts.length }, (_, week) => {
      sum += counts[week] ?? 0;
      return sum;
    });
  }
  return ordered;
}

/** The applications of a season by whether the person was with us in one before. */
export interface Returning {
  first: number;
  before: number;
}

/**
 * How many of the sent applications of `season` come for the first time, and how many came before
 * (docs/slices/P1-22.md, section 6, item 12). Called under the context of `statistics.people`.
 */
export async function readReturning(client: Queryable, season: string): Promise<Returning> {
  const rows = rowsOf<{ returnee: boolean; total: number }>(
    await client.query(`select returnee, total from application_returning($1::uuid)`, [season]),
  );
  const of = (returnee: boolean): number =>
    rows.find((row) => row.returnee === returnee)?.total ?? 0;
  return { first: of(false), before: of(true) };
}

/** The applications of a season week by week, beside the season before it. */
export interface SeasonPace {
  /** The day its weeks are counted from, `YYYY-MM-DD` (0044, `season_curve`); null for a season without one. */
  opens: string | null;
  /** The applications sent in each week since, week 0 first, up to the last with one. */
  weeks: number[];
  /** The season of the same kind that began before it, when one had applications. */
  before: {
    id: string;
    name: Record<string, string>;
    weeks: number[];
    /** How many it had as many days after its opening as this one is now; null when either has no such day. */
    sameDay: number | null;
  } | null;
}

/** The whole days from one day to another, both `YYYY-MM-DD`. */
function daysFrom(first: string, last: string): number {
  return Math.round(
    (Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000,
  );
}

/**
 * The weeks of `season` and of the one before it, and how far that one was on the same day after its opening, as of
 * `today` in UTC. Called under the context of `statistics.people`: a Regional Coordinator gets their region's.
 */
export async function readSeasonPace(
  client: Queryable,
  season: string,
  today: Date,
): Promise<SeasonPace> {
  const OPENS = `coalesce(s.registration_opens_on, s.starts_on - 182)::text as opens`;
  const [own] = rowsOf<{ opens: string | null }>(
    await client.query(`select ${OPENS} from season s where s.id = $1`, [season]),
  );
  if (own === undefined) throw new ReportError('invalid', ['season']);
  const [last] = rowsOf<{ id: string; name: Record<string, string>; opens: string | null }>(
    await client.query(
      `select s.id::text as id, s.name, ${OPENS}
         from season s
         join season this on this.id = $1 and this.kind = s.kind and s.starts_on < this.starts_on
        where s.id in (select f.season from season_figures() f)
        order by s.starts_on desc, s.id
        limit 1`,
      [season],
    ),
  );
  const points = rowsOf<{ season: string; week: number; total: number }>(
    await client.query(
      `select season::text as season, week, total from season_curve() where season = any ($1::uuid[])`,
      [last === undefined ? [season] : [season, last.id]],
    ),
  );
  const weeksOf = (id: string): number[] => {
    const counts: number[] = [];
    for (const point of points) {
      if (point.season !== id) continue;
      const week = Math.min(point.week, MOST_WEEKS - 1);
      counts[week] = (counts[week] ?? 0) + point.total;
    }
    return Array.from({ length: counts.length }, (_, week) => counts[week] ?? 0);
  };
  let sameDay: number | null = null;
  if (typeof last?.opens === 'string' && own.opens !== null) {
    const [row] = rowsOf<{ total: number }>(
      await client.query(`select application_sent_within($1, $2) as total`, [
        last.id,
        daysFrom(own.opens, dayOf(today)),
      ]),
    );
    sameDay = row?.total ?? 0;
  }
  return {
    opens: own.opens,
    weeks: weeksOf(season),
    before:
      last === undefined
        ? null
        : { id: last.id, name: last.name, weeks: weeksOf(last.id), sameDay },
  };
}

/** One day of the public site's figures. */
export interface VisitDay {
  day: string;
  visitors: number;
  views: number;
}

export interface SiteFigures {
  /** The first and the last day counted, `YYYY-MM-DD` in UTC, both included. */
  first: string;
  last: string;
  visits: { days: VisitDay[]; visitors: number; views: number; countries: Bucket[] };
  donate: { days: Bucket[]; total: number; countries: Bucket[]; referrers: Bucket[] };
}

/**
 * How often each page of the site was opened in the `period` days up to `today`'s day in UTC, by the key of the page
 * (0107, `page_visit_figures`); a page nobody opened is not in it. Called under the context of `statistics.visits`.
 */
export async function readPageVisits(
  client: Queryable,
  period: number,
  today: Date,
): Promise<ReadonlyMap<string, number>> {
  const last = dayOf(today);
  const rows = rowsOf<{ page: string; total: string }>(
    await client.query(
      `select page, total::text as total from page_visit_figures($1::date, $2::date)`,
      [addDays(last, -(period - 1)), last],
    ),
  );
  return new Map(rows.map((row) => [row.page, Number(row.total)]));
}

/**
 * The visits and the donate presses of the `period` days up to `today`'s day in UTC, each day of it present
 * (0 where nothing was counted). Called under the context of `statistics.visits` (or the reports' job). A
 * referrer that is empty is a visit from no site; `other` stands for the hosts past the counter's bound.
 */
export async function readSiteFigures(
  client: Queryable,
  period: number,
  today: Date,
): Promise<SiteFigures> {
  const last = dayOf(today);
  const first = addDays(last, -(period - 1));
  const visitRows = rowsOf<{ day: string; country: string; visitors: number; views: number }>(
    await client.query(
      `select day::text as day, country, visitors, views from visit_figures($1::date, $2::date)`,
      [first, last],
    ),
  );
  const donateRows = rowsOf<{ day: string; country: string; referrer: string; total: string }>(
    await client.query(
      `select day::text as day, country, referrer, total::text as total
         from donate_figures($1::date, $2::date)`,
      [first, last],
    ),
  );

  const visitDays = new Map<string, VisitDay>();
  const visitCountries = new Map<string, number>();
  let visitors = 0;
  let views = 0;
  for (const row of visitRows) {
    const day = visitDays.get(row.day) ?? { day: row.day, visitors: 0, views: 0 };
    day.visitors += row.visitors;
    day.views += row.views;
    visitDays.set(row.day, day);
    visitCountries.set(row.country, (visitCountries.get(row.country) ?? 0) + row.visitors);
    visitors += row.visitors;
    views += row.views;
  }

  const donateDays = new Map<string, number>();
  const donateCountries = new Map<string, number>();
  const referrers = new Map<string, number>();
  let total = 0;
  for (const row of donateRows) {
    const count = Number(row.total);
    donateDays.set(row.day, (donateDays.get(row.day) ?? 0) + count);
    donateCountries.set(row.country, (donateCountries.get(row.country) ?? 0) + count);
    referrers.set(row.referrer, (referrers.get(row.referrer) ?? 0) + count);
    total += count;
  }

  const days: string[] = [];
  for (let day = first; day <= last; day = addDays(day, 1)) days.push(day);
  return {
    first,
    last,
    visits: {
      days: days.map((day) => visitDays.get(day) ?? { day, visitors: 0, views: 0 }),
      visitors,
      views,
      countries: sortedBuckets(visitCountries),
    },
    donate: {
      days: days.map((day) => ({ key: day, count: donateDays.get(day) ?? 0 })),
      total,
      countries: sortedBuckets(donateCountries),
      referrers: sortedBuckets(referrers),
    },
  };
}
