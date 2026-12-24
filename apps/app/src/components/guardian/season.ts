/**
 * The season a guardian is asked about (docs/slices/P1-12.md, decision 22): its days and its town, its training and
 * what is given for it, so that whoever consents can place it. They are what the public site says of the season,
 * and nothing of the application is read for them (ruling 19).
 *
 * The link opens no more of the application than the season's name (`guardian_request_view`), so the season is
 * found by that name, among those announced and not yet over: a mission that keeps its name from year to year would
 * otherwise be found twice. With none or several the page names the season and says no more, and it does the same
 * when the read fails: the consent does not wait for the facts.
 */
import { seasonText } from '@platform/apply/application';
import { createLogger, type Logger } from '@platform/core/log';
import type { Locale } from '@platform/i18n';
import type pg from 'pg';

import { failureFields } from '../../database.ts';
import { cardOf } from '../apply/load.ts';
import type { SeasonFacts } from '../apply/one/season-facts.ts';
import { seasonBySlug } from '../apply/season.ts';

/** The facts of the season, and the town or region of the mission when it has one. */
export interface GuardianSeason extends SeasonFacts {
  town: string | null;
}

const defaultLog = createLogger({ service: 'app' });

export async function guardianSeason(
  pool: pg.Pool,
  names: Readonly<Record<string, string>>,
  locale: Locale,
  log: Logger = defaultLog,
): Promise<GuardianSeason | undefined> {
  try {
    const { rows } = await pool.query<{ slug: string }>(
      `select slug from season
        where name = $1::jsonb and state not in ('draft', 'thanks', 'archived') limit 2`,
      [JSON.stringify(names)],
    );
    const [named, another] = rows;
    if (named === undefined || another !== undefined) return undefined;
    const season = await seasonBySlug(pool, named.slug);
    if (season === null) return undefined;
    const card = await cardOf(pool, season, locale, false);
    return {
      ...card,
      // They have applied already: the last day to apply says nothing to a guardian.
      closesOn: null,
      town: season.place === null ? null : seasonText(season.place, locale),
    };
  } catch (error) {
    log.error('guardian page failed', { work: 'season', ...failureFields(error) });
    return undefined;
  }
}
