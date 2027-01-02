/**
 * Testimonials as staff moderate them (docs/slices/P2-09.md; POR-08): the list and one testimonial, adding,
 * saving, recording a consent, declining and opening again. Every function takes a connection inside a
 * transaction its caller opened under a context made for `testimonials.moderate`; the database gives the
 * rows of that context's reach and holds the rules of 0040_showcase.sql. Raw SQL with bound values only.
 *
 * Every read of a testimonial is recorded (03 §5 note 6), with the filter and the count; every write is
 * audited with the names of its fields, never a value.
 */
import { normalId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';

import { refusing, ShowcaseError } from './errors.ts';
import {
  type ConsentValues,
  isLanguage,
  isStatus,
  type Language,
  type Status,
  STATUSES,
  type TestimonialValues,
  type Words,
} from './input.ts';

/** A season as a form or a card names it. */
export interface SeasonChoice {
  id: string;
  name: Words;
  state: string;
}

export interface Testimonial {
  id: string;
  /** Sent by a participant (true) or added by staff. */
  fromAuthor: boolean;
  season: SeasonChoice | null;
  name: string;
  quote: Words;
  originalLocale: Language;
  place: Words | null;
  photo: { asset: string; state: string; visibility: string } | null;
  status: Status;
  consent: { givenBy: string; means: string; recordedAt: Date } | null;
  /**
   * It waits and its words name a village or a team; a testimonial names a region at most (P-300) and is not published
   * so. It is asked of those that wait alone.
   */
  namesPlace: boolean;
  publishedAt: Date | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

interface Row {
  id: string;
  author_id: string | null;
  season_id: string | null;
  season_name: Words | null;
  season_state: string | null;
  name: string;
  quote: Words;
  original_locale: string;
  place: Words | null;
  photo_asset_id: string | null;
  photo_state: string | null;
  photo_visibility: string | null;
  status: string;
  consent_given_by: string | null;
  consent_means: string | null;
  consent_recorded_at: Date | null;
  names_place: boolean;
  published_at: Date | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

/**
 * Whether the row `t` names a village or a team, in its words in any language or behind the first name, which stands
 * over them on the site: `testimonial_names_place` and `testimonial_texts` of 0108.
 */
export const NAMES_PLACE = `testimonial_names_place(testimonial_texts(t.name, t.quote))`;

export const TESTIMONIAL_SELECT = `
  select t.id, t.author_id, t.season_id, s.name as season_name, s.state as season_state, t.name, t.quote,
         t.original_locale, t.place, t.photo_asset_id, a.state as photo_state,
         a.visibility as photo_visibility, t.status, t.consent_given_by, t.consent_means,
         t.consent_recorded_at, t.status = 'pending' and ${NAMES_PLACE} as names_place, t.published_at, t.version,
         t.created_at, t.updated_at
    from testimonial t
    left join season s on s.id = t.season_id
    left join media_asset a on a.id = t.photo_asset_id`;

export function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

export function testimonialOf(row: Row): Testimonial {
  return {
    id: row.id,
    fromAuthor: row.author_id !== null,
    season:
      row.season_id === null
        ? null
        : { id: row.season_id, name: row.season_name ?? {}, state: row.season_state ?? '' },
    name: row.name,
    quote: row.quote,
    originalLocale: isLanguage(row.original_locale) ? row.original_locale : 'en',
    place: row.place,
    photo:
      row.photo_asset_id === null
        ? null
        : {
            asset: row.photo_asset_id,
            state: row.photo_state ?? 'pending',
            visibility: row.photo_visibility ?? 'private',
          },
    status: isStatus(row.status) ? row.status : 'pending',
    consent:
      row.consent_given_by === null ||
      row.consent_means === null ||
      row.consent_recorded_at === null
        ? null
        : {
            givenBy: row.consent_given_by,
            means: row.consent_means,
            recordedAt: row.consent_recorded_at,
          },
    namesPlace: row.names_place,
    publishedAt: row.published_at,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** The id in normal form, or `not_found` before any query. */
export function testimonialId(value: unknown): string {
  const id = typeof value === 'string' ? normalId(value) : undefined;
  if (id === undefined) throw new ShowcaseError('not_found');
  return id;
}

/** How many testimonials of the reach are in each state. */
export async function countTestimonials(client: Queryable): Promise<Record<Status, number>> {
  const rows = rowsOf<{ status: string; count: number }>(
    await client.query(`select status, count(*)::int as count from testimonial group by status`),
  );
  const counts: Record<Status, number> = { pending: 0, published: 0, declined: 0, withdrawn: 0 };
  for (const row of rows) if (isStatus(row.status)) counts[row.status] = row.count;
  return counts;
}

/**
 * The testimonials of the reach in one state: what waits oldest first, so that none is left behind; the
 * others newest first. One record of the read, with the state and the count.
 */
export async function listTestimonials(client: Queryable, status: Status): Promise<Testimonial[]> {
  const order =
    status === 'pending'
      ? 't.created_at, t.id'
      : 'coalesce(t.published_at, t.updated_at) desc, t.id';
  const rows = rowsOf<Row>(
    await client.query(`${TESTIMONIAL_SELECT} where t.status = $1 order by ${order} limit 500`, [
      status,
    ]),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'testimonial',
    filter: { status },
    rowCount: rows.length,
  });
  return rows.map(testimonialOf);
}

/** One testimonial of the reach, recorded as read; `not_found` when there is none. */
export async function getTestimonial(client: Queryable, id: string): Promise<Testimonial> {
  const row = rowsOf<Row>(await client.query(`${TESTIMONIAL_SELECT} where t.id = $1`, [id]))[0];
  if (row === undefined) throw new ShowcaseError('not_found');
  await recordAccess(client, { kind: 'read', subject: 'testimonial', filter: { id }, rowCount: 1 });
  return testimonialOf(row);
}

/**
 * The testimonial that waits after this one, in the order of the list, or the first that waits when none comes after;
 * `null` when nothing does. It reads an id and no testimonial, so no read is recorded.
 */
export async function nextWaiting(client: Queryable, id: string): Promise<string | null> {
  const row = rowsOf<{ id: string }>(
    await client.query(
      `select t.id from testimonial t
        where t.status = 'pending' and t.id <> $1
        order by (t.created_at, t.id) > (select d.created_at, d.id from testimonial d where d.id = $1) desc,
                 t.created_at, t.id
        limit 1`,
      [id],
    ),
  )[0];
  return row?.id ?? null;
}

/**
 * The state and the version of a testimonial that was just decided, for the line that says so and its way back; `null`
 * when there is none. It holds nothing of what the person said, so no read is recorded.
 */
export async function standingOf(
  client: Queryable,
  id: string,
): Promise<{ status: Status; version: number } | null> {
  const row = rowsOf<{ status: string; version: number }>(
    await client.query(`select status, version from testimonial where id = $1`, [id]),
  )[0];
  return row === undefined || !isStatus(row.status)
    ? null
    : { status: row.status, version: row.version };
}

/** The seasons a testimonial of this reach may name, newest first. */
export async function moderationSeasons(client: Queryable): Promise<SeasonChoice[]> {
  return rowsOf<SeasonChoice>(
    await client.query(
      `select id, name, state from season where testimonial_in_reach(id) order by starts_on desc, id`,
    ),
  );
}

function placeJson(place: Words | null): string | null {
  return place === null ? null : JSON.stringify(place);
}

/**
 * Adds a testimonial staff type (POR-08 "can add testimonials themselves"), waiting for publication, with
 * the consent when one is given at once. Gives its id.
 */
export async function addTestimonial(
  client: Queryable,
  values: TestimonialValues,
  consent: ConsentValues | null,
): Promise<string> {
  return refusing(async () => {
    const row = rowsOf<{ id: string }>(
      await client.query(
        `insert into testimonial (season_id, name, quote, original_locale, place, consent_given_by,
                                  consent_means, consent_recorded_at)
         values ($1, $2, $3::jsonb, $4, $5::jsonb, $6, $7, case when $6::text is null then null else clock_timestamp() end)
         returning id`,
        [
          values.season,
          values.name,
          JSON.stringify(values.quote),
          values.originalLocale,
          placeJson(values.place),
          consent?.givenBy ?? null,
          consent?.means ?? null,
        ],
      ),
    )[0];
    if (row === undefined) throw new ShowcaseError('not_found');
    await recordChange(client, {
      action: 'testimonial.create',
      entity: 'testimonial',
      entityId: row.id,
      fields: ['name', 'quote', 'original_locale', 'place', 'season_id', 'consent'],
    });
    return row.id;
  });
}

/** Locks the row read at `expected`: `not_found` when the reach has none, `stale` on another version. */
export async function lockTestimonial(
  client: Queryable,
  id: string,
  expected: number,
): Promise<{ status: Status; version: number; photo: string | null }> {
  const row = rowsOf<{ status: string; version: number; photo_asset_id: string | null }>(
    await client.query(
      `select status, version, photo_asset_id from testimonial where id = $1 for update`,
      [id],
    ),
  )[0];
  if (row === undefined) throw new ShowcaseError('not_found');
  if (row.version !== expected) throw new ShowcaseError('stale');
  return {
    status: isStatus(row.status) ? row.status : 'pending',
    version: row.version,
    photo: row.photo_asset_id,
  };
}

/**
 * Saves what staff typed (POR-08 "edit"). A change of the name or of the words in the original language
 * clears the consent (the database's rule), and is refused while the testimonial is shown (`published`).
 */
export async function saveTestimonial(
  client: Queryable,
  options: { id: string; expected: number; values: TestimonialValues },
): Promise<void> {
  const { id, expected, values } = options;
  await refusing(async () => {
    await lockTestimonial(client, id, expected);
    await client.query(
      `update testimonial
          set name = $3, quote = $4::jsonb, original_locale = $5, place = $6::jsonb, season_id = $7,
              version = version + 1
        where id = $1 and version = $2`,
      [
        id,
        expected,
        values.name,
        JSON.stringify(values.quote),
        values.originalLocale,
        placeJson(values.place),
        values.season,
      ],
    );
    await recordChange(client, {
      action: 'testimonial.update',
      entity: 'testimonial',
      entityId: id,
      fields: ['name', 'quote', 'original_locale', 'place', 'season_id'],
    });
  });
}

/** Records a consent staff were given (in writing or spoken; by the person or a guardian). */
export async function recordConsent(
  client: Queryable,
  options: { id: string; expected: number; consent: ConsentValues },
): Promise<void> {
  const { id, expected, consent } = options;
  await refusing(async () => {
    const row = await lockTestimonial(client, id, expected);
    if (row.status === 'withdrawn') throw new ShowcaseError('withdrawn');
    await client.query(
      `update testimonial
          set consent_given_by = $3, consent_means = $4, consent_recorded_at = clock_timestamp(),
              version = version + 1
        where id = $1 and version = $2`,
      [id, expected, consent.givenBy, consent.means],
    );
    await recordChange(client, {
      action: 'testimonial.record_consent',
      entity: 'testimonial',
      entityId: id,
      fields: ['consent_given_by', 'consent_means', 'consent_recorded_at'],
    });
  });
}

/**
 * Moves a testimonial between the states that make nothing public: `declined` from waiting, and back to
 * waiting from declined (to look at it again).
 */
export async function setDecision(
  client: Queryable,
  options: { id: string; expected: number; to: 'declined' | 'pending' },
): Promise<void> {
  const { id, expected, to } = options;
  const from: Status = to === 'declined' ? 'pending' : 'declined';
  await refusing(async () => {
    const row = await lockTestimonial(client, id, expected);
    if (row.status !== from) throw new ShowcaseError('stale');
    await client.query(
      `update testimonial set status = $3, version = version + 1 where id = $1 and version = $2`,
      [id, expected, to],
    );
    await recordChange(client, {
      action: to === 'declined' ? 'testimonial.decline' : 'testimonial.reopen',
      entity: 'testimonial',
      entityId: id,
      fields: ['status'],
    });
  });
}

/** The states the panel's tabs show, in order. */
export const MODERATION_TABS: readonly Status[] = STATUSES;

/**
 * The portrait a testimonial of the reach names, for its private copy; `null` for none. A portrait found is
 * recorded as read (03 §5 note 6): the panel's portrait route served it with no record before.
 */
export async function testimonialPhoto(client: Queryable, id: string): Promise<string | null> {
  const row = rowsOf<{ photo_asset_id: string | null }>(
    await client.query(`select photo_asset_id from testimonial where id = $1`, [id]),
  )[0];
  const photo = row?.photo_asset_id ?? null;
  if (photo !== null) {
    await recordAccess(client, {
      kind: 'read',
      subject: 'testimonial_photo',
      filter: { id },
      rowCount: 1,
    });
  }
  return photo;
}
