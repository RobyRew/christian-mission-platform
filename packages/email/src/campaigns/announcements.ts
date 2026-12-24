/**
 * Announcements (docs/slices/P2-08.md; COM-05): a read-only channel to everyone in a season. Written and
 * removed in a context made for `announcements.write` that reaches the season; read by everyone in the season
 * in their own context (the dashboard), which the table's row security decides (`season_member`). A ticked box
 * also emails it, in the writer's transaction, through the template `season.announcement` (choice 9).
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';
import { charCount, normaliseText } from '@platform/forms/text';
import { isLocale, LOCALES, type Locale } from '@platform/i18n';

import { sendTemplate, type SendSettings } from '../templates/render.ts';
import { CampaignError, refusing } from './errors.ts';
import { paragraphsOf } from './texts.ts';

/** A text in the languages of the platform, English always there (PUB-12). */
export type Translated = { en: string } & Partial<Record<Locale, string>>;

export interface Announcement {
  id: string;
  season: string;
  seasonSlug: string;
  seasonName: Record<string, string>;
  title: Translated;
  body: Translated;
  emailed: boolean;
  createdAt: Date;
}

/** The longest title and the bounds of a body (`announcement_body`, 0079): 8 paragraphs of 1,000. */
const TITLE_LONGEST = 120;
const PARAGRAPHS = 8;
const PARAGRAPH_LONGEST = 1000;

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function translatedOf(value: unknown): Translated {
  const texts: Partial<Record<Locale, string>> = {};
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    for (const [locale, text] of Object.entries(value)) {
      if (isLocale(locale) && typeof text === 'string') texts[locale] = text;
    }
  }
  return { ...texts, en: texts.en ?? '' };
}

function namesOf(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

interface Row {
  id: string;
  season_id: string;
  slug: string;
  season_name: unknown;
  title: unknown;
  body: unknown;
  emailed: boolean;
  created_at: Date;
}

const SELECT = `
  select a.id::text as id, a.season_id::text as season_id, s.slug, s.name as season_name, a.title, a.body,
         a.emailed, a.created_at
    from announcement a join season s on s.id = a.season_id`;

function announcementOf(row: Row): Announcement {
  return {
    id: row.id,
    season: row.season_id,
    seasonSlug: row.slug,
    seasonName: namesOf(row.season_name),
    title: translatedOf(row.title),
    body: translatedOf(row.body),
    emailed: row.emailed,
    createdAt: row.created_at,
  };
}

/** The announcements of a season the context reads, the newest first. */
export async function listAnnouncements(
  client: Queryable,
  season: string,
): Promise<Announcement[]> {
  if (!isId(season)) return [];
  return rowsOf<Row>(
    await client.query(`${SELECT} where a.season_id = $1 order by a.created_at desc, a.id`, [
      season,
    ]),
  ).map(announcementOf);
}

/**
 * The announcements meant for the context's person, in their own context: those of every season they are in
 * (row security), the newest first, at most `most`.
 */
export async function ownAnnouncements(client: Queryable, most = 20): Promise<Announcement[]> {
  return rowsOf<Row>(
    await client.query(`${SELECT} order by a.created_at desc, a.id limit $1`, [most]),
  ).map(announcementOf);
}

/**
 * A title and a body of a form in each language, English required; a language left empty is absent.
 * `invalid` names each field at fault: `title.en`, `body.ro`.
 */
export function readAnnouncement(given: {
  title: Readonly<Partial<Record<Locale, unknown>>>;
  body: Readonly<Partial<Record<Locale, unknown>>>;
}): { title: Translated; body: Translated } {
  const faults: string[] = [];
  const read = (field: 'title' | 'body'): Partial<Record<Locale, string>> => {
    const texts: Partial<Record<Locale, string>> = {};
    for (const locale of LOCALES) {
      const value = given[field][locale];
      if (value === undefined || value === null || value === '') continue;
      const normal = typeof value === 'string' ? normaliseText(value, field === 'body') : undefined;
      if (normal === undefined || !('text' in normal)) {
        faults.push(`${field}.${locale}`);
        continue;
      }
      if (normal.text === '') continue;
      const fits =
        field === 'title'
          ? charCount(normal.text) <= TITLE_LONGEST
          : paragraphsOf(normal.text).length <= PARAGRAPHS &&
            paragraphsOf(normal.text).every((part) => charCount(part) <= PARAGRAPH_LONGEST);
      if (!fits) faults.push(`${field}.${locale}`);
      // One blank line between two paragraphs, so that the longest body is the longest the table takes.
      else texts[locale] = field === 'body' ? paragraphsOf(normal.text).join('\n\n') : normal.text;
    }
    if (texts.en === undefined && !faults.includes(`${field}.en`)) faults.push(`${field}.en`);
    return texts;
  };
  const title = read('title');
  const body = read('body');
  if (faults.length > 0 || title.en === undefined || body.en === undefined) {
    throw new CampaignError('invalid', faults);
  }
  return { title: { ...title, en: title.en }, body: { ...body, en: body.en } };
}

/** What an announcement would reach, for the question before it is written (docs/slices/P2-08.md, choice 6). */
export interface Reach {
  /** The people in the season with a verified address, whom the email goes to. */
  email: number;
  /** Those without one, who read it in their portal alone. */
  unreachable: number;
  /** The newest announcement of the season, or an empty text: what the question was asked after. */
  after: string;
}

/** Reads whom an announcement of the season would reach. An archived season is `archived`. */
export async function announcementReach(client: Queryable, season: string): Promise<Reach> {
  await openSeason(client, season);
  const [counts] = rowsOf<{ email: number; unreachable: number }>(
    await client.query(
      `select count(email)::int as email, (count(*) - count(email))::int as unreachable
         from announcement_recipients($1)`,
      [season],
    ),
  );
  return {
    email: counts?.email ?? 0,
    unreachable: counts?.unreachable ?? 0,
    after: (await newestOf(client, season))?.id ?? '',
  };
}

/** The slug and the name of a season something may be announced in. */
async function openSeason(
  client: Queryable,
  season: string,
): Promise<{ slug: string; name: unknown }> {
  if (!isId(season)) throw new CampaignError('not_found');
  const [found] = rowsOf<{ slug: string; name: unknown; state: string }>(
    await client.query(`select slug, name, state from season where id = $1`, [season]),
  );
  if (found === undefined) throw new CampaignError('not_found');
  if (found.state === 'archived') throw new CampaignError('archived');
  return found;
}

async function newestOf(client: Queryable, season: string): Promise<Announcement | undefined> {
  const [row] = rowsOf<Row>(
    await client.query(
      `${SELECT} where a.season_id = $1 order by a.created_at desc, a.id limit 1`,
      [season],
    ),
  );
  return row === undefined ? undefined : announcementOf(row);
}

function sameText(one: Translated, other: Translated): boolean {
  return LOCALES.every((locale) => (one[locale] ?? '') === (other[locale] ?? ''));
}

/** What writing an announcement did. */
export interface Written {
  id: string;
  /** The emails queued; zero when the box was not ticked. */
  emailed: number;
  /** The people in the season without a verified address, when it was emailed. */
  unreachable: number;
  /** The announcement that already stood, when the same one was sent twice: nothing was written. */
  repeated?: Announcement;
}

/** A season's name in a language, falling to English, then to its slug. */
function seasonText(name: Record<string, string>, locale: Locale, slug: string): string {
  return name[locale] ?? name['en'] ?? slug;
}

/**
 * Writes an announcement for a season, and with `email` queues it to everyone in the season at their
 * verified address in their language (`season.announcement`, its button to `href`, the portal's home). An
 * archived season is `archived`; a season out of reach `out_of_reach`.
 *
 * `after` is the newest announcement its question was asked after. When another has been written since, nothing
 * is written: the same words are the same press sent twice, answered with the one that stands and no email,
 * and other words are `stale`, asked about again. So is an email asked for the same words when they went out
 * without one, which would otherwise be told as done. Two at once wait for each other on a lock of the season.
 */
export async function writeAnnouncement(
  client: Queryable,
  input: {
    season: string;
    title: Translated;
    body: Translated;
    email: boolean;
    after?: string;
    href: string;
    settings: SendSettings;
  },
): Promise<Written> {
  const season = await openSeason(client, input.season);
  if (input.after !== undefined) {
    await client.query(
      `select pg_advisory_xact_lock(hashtextextended('announcement/' || $1::text, 0))`,
      [input.season],
    );
    const newest = await newestOf(client, input.season);
    if (newest !== undefined && newest.id !== input.after) {
      const same =
        sameText(newest.title, input.title) &&
        sameText(newest.body, input.body) &&
        (newest.emailed || !input.email);
      if (!same) throw new CampaignError('stale');
      return { id: newest.id, emailed: 0, unreachable: 0, repeated: newest };
    }
  }
  const [row] = rowsOf<{ id: string }>(
    await refusing(async () =>
      client.query(
        `insert into announcement (season_id, title, body, emailed)
         values ($1, $2::jsonb, $3::jsonb, $4) returning id::text as id`,
        [input.season, JSON.stringify(input.title), JSON.stringify(input.body), input.email],
      ),
    ),
  );
  if (row === undefined) throw new CampaignError('out_of_reach');
  await recordChange(client, {
    action: 'announcement.write',
    entity: 'announcement',
    entityId: row.id,
    fields: ['season_id', 'title', 'body', 'emailed'],
  });
  if (!input.email) return { id: row.id, emailed: 0, unreachable: 0 };

  const names = namesOf(season.name);
  const recipients = rowsOf<{ given_name: string; locale: string; email: string | null }>(
    await client.query(`select given_name, locale, email from announcement_recipients($1)`, [
      input.season,
    ]),
  );
  let emailed = 0;
  let unreachable = 0;
  for (const recipient of recipients) {
    if (recipient.email === null) {
      unreachable += 1;
      continue;
    }
    const locale: Locale = isLocale(recipient.locale) ? recipient.locale : 'en';
    await sendTemplate(
      client,
      {
        key: 'season.announcement',
        recipient: recipient.email,
        locale,
        seasonId: input.season,
        values: {
          givenName: recipient.given_name,
          title: input.title[locale] ?? input.title.en,
          body: input.body[locale] ?? input.body.en,
          season: seasonText(names, locale, season.slug),
          organisation: input.settings.orgName,
        },
        action: { href: input.href },
      },
      input.settings,
    );
    emailed += 1;
  }
  return { id: row.id, emailed, unreachable };
}

/** Removes an announcement of a season the context reaches. */
export async function removeAnnouncement(
  client: Queryable,
  input: { season: string; id: string },
): Promise<void> {
  if (!isId(input.id) || !isId(input.season)) throw new CampaignError('not_found');
  const result = await refusing(async () =>
    client.query(`delete from announcement where id = $1 and season_id = $2`, [
      input.id,
      input.season,
    ]),
  );
  const { rowCount } = result as { rowCount?: number | null };
  if (rowCount !== 1) throw new CampaignError('not_found');
  await recordChange(client, {
    action: 'announcement.remove',
    entity: 'announcement',
    entityId: input.id,
  });
}
