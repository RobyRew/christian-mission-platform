/**
 * A season's private thank-you to the people who took part, as staff write it (docs/slices/P4-01.md, choice 1),
 * and the figures of its tab: how many took part and how many hold the Alumni role. Every function runs in a
 * context made for `seasons.manage` that reaches the season; the table's row security holds the reach again,
 * and its guard (`season_thanks_archived`) the archived season.
 */
import { isId } from '@platform/core/access/scopes';
import type { SeasonState } from '@platform/core/season/states';
import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';
import {
  readAnnouncement,
  type Translated as AnnouncementText,
} from '@platform/email/campaigns/announcements';
import { CampaignError } from '@platform/email/campaigns/errors';
import { isLocale, type Locale } from '@platform/i18n';

import { refusing, ThanksError } from './errors.ts';

/** A text in the languages of the platform, English always there (PUB-12). */
export type Translated = AnnouncementText;

/** The thank-you as it is stored: its words and the version a change names. */
export interface Thanks {
  title: Translated;
  body: Translated;
  version: number;
  updatedAt: Date;
}

/** The season a tab is of. */
export interface ThanksSeason {
  id: string;
  slug: string;
  name: Record<string, string>;
  state: SeasonState;
  /** The first and last day (`YYYY-MM-DD`), or null without dates. */
  startsOn: string | null;
  endsOn: string | null;
}

/** What the staff tab draws. */
export interface ThanksTab {
  season: ThanksSeason;
  thanks: Thanks | null;
  /** People with an accepted application to the season. */
  tookPart: number;
  /** People who hold the Alumni role of the season now. */
  alumni: number;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** A stored translated value, English always present (an empty text when a row lacks it). */
export function translatedOf(value: unknown): Translated {
  const texts: Partial<Record<Locale, string>> = {};
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    for (const [locale, text] of Object.entries(value)) {
      if (isLocale(locale) && typeof text === 'string') texts[locale] = text;
    }
  }
  return { ...texts, en: texts.en ?? '' };
}

/** A stored name in each language it has. */
export function namesOf(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/**
 * The words a form posted, as a thank-you holds them: the bounds of an announcement (a title of at most 120
 * characters; a text of 1 to 8 paragraphs of at most 1,000), English required. `invalid` names the fields at
 * fault.
 */
export function readThanksInput(given: {
  title: Readonly<Partial<Record<Locale, unknown>>>;
  body: Readonly<Partial<Record<Locale, unknown>>>;
}): { title: Translated; body: Translated } {
  try {
    return readAnnouncement(given);
  } catch (error) {
    if (error instanceof CampaignError) throw new ThanksError('invalid', error.fields ?? []);
    throw error;
  }
}

interface SeasonRow {
  id: string;
  slug: string;
  name: unknown;
  state: SeasonState;
  starts_on: string | null;
  ends_on: string | null;
}

async function seasonOf(client: Queryable, season: string): Promise<ThanksSeason> {
  if (!isId(season)) throw new ThanksError('not_found');
  const [row] = rowsOf<SeasonRow>(
    await client.query(
      `select id::text as id, slug, name, state, starts_on::text as starts_on, ends_on::text as ends_on
         from season where id = $1`,
      [season],
    ),
  );
  if (row === undefined) throw new ThanksError('not_found');
  return {
    id: row.id,
    slug: row.slug,
    name: namesOf(row.name),
    state: row.state,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
  };
}

/**
 * The tab of `season`: the season, its thank-you or null, and its figures. A season the context does not
 * reach for `seasons.manage` is `not_found`: the figures' function answers only to such a context.
 */
export async function readThanksTab(client: Queryable, season: string): Promise<ThanksTab> {
  const found = await seasonOf(client, season);
  const [figures] = rowsOf<{ took_part: number; alumni: number }>(
    await client.query(`select took_part, alumni from season_thanks_figures($1)`, [found.id]),
  );
  if (figures === undefined) throw new ThanksError('not_found');
  const [row] = rowsOf<{ title: unknown; body: unknown; version: number; updated_at: Date }>(
    await client.query(
      `select title, body, version, updated_at from season_thanks where season_id = $1`,
      [found.id],
    ),
  );
  return {
    season: found,
    thanks:
      row === undefined
        ? null
        : {
            title: translatedOf(row.title),
            body: translatedOf(row.body),
            version: row.version,
            updatedAt: row.updated_at,
          },
    tookPart: figures.took_part,
    alumni: figures.alumni,
  };
}

/**
 * Writes the thank-you of `season`: a new one when `expected` is null, else the one at version `expected`,
 * whose version goes up by one. An archived season is `archived`; a version that moved, or a thank-you
 * written meanwhile, `stale`. Records `season_thanks.write` with the fields it wrote. Gives the new version.
 */
export async function saveThanks(
  client: Queryable,
  input: { season: string; expected: number | null; title: Translated; body: Translated },
): Promise<number> {
  const found = await seasonOf(client, input.season);
  if (found.state === 'archived') throw new ThanksError('archived');
  const title = JSON.stringify(input.title);
  const body = JSON.stringify(input.body);
  const [row] = rowsOf<{ version: number }>(
    await refusing(async () =>
      input.expected === null
        ? client.query(
            `insert into season_thanks (season_id, title, body) values ($1, $2::jsonb, $3::jsonb)
             on conflict (season_id) do nothing
             returning version`,
            [found.id, title, body],
          )
        : client.query(
            `update season_thanks
                set title = $2::jsonb, body = $3::jsonb, version = version + 1, updated_at = now()
              where season_id = $1 and version = $4
              returning version`,
            [found.id, title, body, input.expected],
          ),
    ),
  );
  if (row === undefined) throw new ThanksError('stale');
  await recordChange(client, {
    action: 'season_thanks.write',
    entity: 'season_thanks',
    entityId: found.id,
    fields: input.expected === null ? ['season_id', 'title', 'body'] : ['title', 'body'],
  });
  return row.version;
}

/**
 * Removes the thank-you of `season` at version `expected`. An archived season is `archived`; a version that
 * moved, or a thank-you already gone, `stale`.
 */
export async function removeThanks(
  client: Queryable,
  input: { season: string; expected: number },
): Promise<void> {
  const found = await seasonOf(client, input.season);
  if (found.state === 'archived') throw new ThanksError('archived');
  const result = await refusing(async () =>
    client.query(`delete from season_thanks where season_id = $1 and version = $2`, [
      found.id,
      input.expected,
    ]),
  );
  const { rowCount } = result as { rowCount?: number | null };
  if (rowCount !== 1) throw new ThanksError('stale');
  await recordChange(client, {
    action: 'season_thanks.remove',
    entity: 'season_thanks',
    entityId: found.id,
  });
}
