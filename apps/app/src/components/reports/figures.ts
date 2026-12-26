/**
 * What Figures reads and how it is laid out (pages/people/figures.astro; docs/slices/P1-22.md, 3.4): the applications
 * of the season in the frame week by week beside the season before it, where they come from, how old they are and who
 * was with us before, and in "More figures" the countries, the statuses and the seasons beside each other.
 *
 * Each part is read in a transaction of its own under `statistics.people`, so that one that cannot be read leaves the
 * others on the page. Counts only, from the functions of 0044 and 0091, which ask the transaction's context first.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { Queryable } from '@platform/db/context';
import { type Cadence, readReportPrefs, statisticsReach } from '@platform/db/reports/prefs';
import {
  addDays,
  AGE_BANDS,
  type AgeBand,
  type ApplicationFigures,
  type Bucket,
  MOST_WEEKS,
  readApplicationFigures,
  readReturning,
  readSeasonComparison,
  readSeasonPace,
  type Returning,
  type SeasonFigures,
  type SeasonPace,
} from '@platform/db/reports/statistics';
import { type Locale, plural, type Translate } from '@platform/i18n';
import type pg from 'pg';

import type { FrameSeason } from '../../panel/season.ts';
import { asStaff } from '../../staff.ts';
import { failure } from '../staff/refusal.ts';
import { regionNames, type RegionNames } from './load.ts';
import { numberText } from './words.ts';

/** A region with fewer than this many applications stands with the others like it, in one row that opens. */
const FEW = 3;

export interface FiguresRead {
  figures: ApplicationFigures | undefined;
  regions: RegionNames;
  pace: SeasonPace | undefined;
  returning: Returning | undefined;
  seasons: SeasonFigures[] | undefined;
  /** The reader's cadence of the weekly email, when it is one they may take. */
  weekly: Cadence | undefined;
}

/** Everything the page shows of `season`; a part that could not be read is missing, and the failure is logged. */
export async function loadFigures(
  pool: pg.Pool,
  actor: Actor,
  season: Pick<FrameSeason, 'id' | 'today'>,
  where: { requestId: string; page: string },
): Promise<FiguresRead> {
  const today = new Date(`${season.today}T00:00:00Z`);
  const part = async <T>(
    name: string,
    read: (client: Queryable) => Promise<T>,
  ): Promise<T | undefined> => {
    try {
      return await asStaff(pool, actor, 'statistics.people', read);
    } catch (error) {
      failure(error, 'app.staff_page_failed', { ...where, page: `${where.page}.${name}` });
      return undefined;
    }
  };
  const counted = await part('counted', async (client) => ({
    figures: await readApplicationFigures(client, season.id),
    regions: await regionNames(client),
  }));
  return {
    figures: counted?.figures,
    regions: counted?.regions ?? new Map<string, Record<string, string>>(),
    pace: await part('pace', (client) => readSeasonPace(client, season.id, today)),
    returning: await part('returning', (client) => readReturning(client, season.id)),
    seasons: await part('seasons', readSeasonComparison),
    weekly:
      statisticsReach(actor) === undefined
        ? undefined
        : (await part('weekly', (client) => readReportPrefs(client, actor.person)))?.statistics,
  };
}

export function sumOf(counts: readonly number[]): number {
  return counts.reduce((sum, count) => sum + count, 0);
}

/**
 * "60 applications, 11 more than last season". The season before is taken as it was on the same day after its opening,
 * and "by now" says so while it went on to have more; without one before, the number stands alone.
 */
export function headline(
  t: Translate,
  locale: Locale,
  total: number,
  pace: SeasonPace | undefined,
): string {
  const count = (value: number): string => numberText(locale, value);
  const sent = t(plural(locale, 'figures.sent', total), { count: count(total) });
  const before = pace?.before;
  if (before === null || before === undefined) return sent;
  const all = sumOf(before.weeks);
  const then = before.sameDay ?? all;
  const apart = Math.abs(total - then);
  const text =
    apart === 0
      ? t('figures.same', { sent })
      : t(plural(locale, total > then ? 'figures.more' : 'figures.fewer', apart), {
          sent,
          count: count(apart),
        });
  return then < all ? t('figures.byNow', { text }) : text;
}

/** One week of the chart; `last` is missing without a season before. */
export interface Week {
  /** The day it begins, `YYYY-MM-DD`. */
  day: string;
  count: number;
  last: number | undefined;
}

/**
 * The weeks the chart draws. From the opening of registration to this week, or to the last day of registration when
 * that has passed, and always up to the last week with an application; the season before beside each, week by week
 * since its own opening. A season without a day to count from has its weeks from Monday to Monday and nothing beside.
 */
export function weeksOf(
  season: Pick<FrameSeason, 'days' | 'today'>,
  figures: ApplicationFigures | undefined,
  pace: SeasonPace | undefined,
): Week[] {
  const opens = pace?.opens ?? undefined;
  if (pace === undefined || opens === undefined) {
    return (figures?.weeks ?? []).map(({ key, count }) => ({ day: key, count, last: undefined }));
  }
  const closes = season.days.registration_closes_on ?? season.days.starts_on;
  const end = closes !== null && closes < season.today ? closes : season.today;
  const days = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${opens}T00:00:00Z`)) / 86_400_000;
  const length = Math.min(Math.max(pace.weeks.length, Math.floor(days / 7) + 1, 1), MOST_WEEKS);
  return Array.from({ length }, (_, week) => ({
    day: addDays(opens, week * 7),
    count: pace.weeks[week] ?? 0,
    last: pace.before === null ? undefined : (pace.before.weeks[week] ?? 0),
  }));
}

/** The lines across the chart: 0 and at most three above it, a round number apart, the highest over everything. */
export function linesOf(most: number): number[] {
  for (let ten = 1; ; ten *= 10) {
    for (const step of [ten, ten * 2, ten * 5]) {
      const above = Math.max(Math.ceil(most / step), 1);
      if (above <= 3) return Array.from({ length: above + 1 }, (_, line) => line * step);
    }
  }
}

/** The weeks whose column carries its number: the highest, when there are at most three of them. */
export function highest(weeks: readonly Week[]): ReadonlySet<number> {
  const most = Math.max(0, ...weeks.map(({ count }) => count));
  const found = weeks.flatMap(({ count }, index) => (count === most ? [index] : []));
  return new Set(most > 0 && found.length <= 3 ? found : []);
}

/** The bands of age that are drawn: the usual ones, and the one under them and "not known" with somebody in them. */
export function bandsOf(ages: ApplicationFigures['ages']): AgeBand[] {
  return AGE_BANDS.filter((band) => (band !== 'under_16' && band !== 'unknown') || ages[band] > 0);
}

/** The regions as the list draws them: each, and those with fewer than three together when there are two of them. */
export function regionsOf(regions: readonly Bucket[]): { each: Bucket[]; few: Bucket[] } {
  const few = regions.filter(({ count }) => count < FEW);
  if (few.length < 2) return { each: [...regions], few: [] };
  return { each: regions.filter(({ count }) => count >= FEW), few };
}
