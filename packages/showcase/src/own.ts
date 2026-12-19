/**
 * A participant's own testimonials (docs/slices/P2-09.md; POR-08): the seasons they may write of, their
 * testimonial of one season, and sending or changing it. Every function takes a connection inside a
 * transaction its caller opened under a context made for `testimonials.submit` (the person's), in which the
 * database shows the person their own rows and lets them add one for a season in reach. Withdrawing, which
 * may take a portrait off the public site, is in pictures.ts.
 */
import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';

import { refusing, ShowcaseError } from './errors.ts';
import { isStatus, type OwnValues, type Status, type Words } from './input.ts';
import {
  rowsOf,
  type Testimonial,
  TESTIMONIAL_SELECT,
  testimonialId,
  testimonialOf,
} from './testimonials.ts';

/** A season the person may write of, with the state of what they sent of it. */
export interface OwnSeason {
  id: string;
  name: Words;
  state: string;
  /** The state of their testimonial of it; none before they send one. */
  status: Status | null;
}

/**
 * The seasons out of draft that the context reaches under `testimonials.submit` (the person's seasons as a
 * Missionary, an Alumni or a leader of a team), newest first, each with the state of the person's testimonial.
 */
export async function ownSeasons(client: Queryable): Promise<OwnSeason[]> {
  const rows = rowsOf<{ id: string; name: Words; state: string; status: string | null }>(
    await client.query(
      `select s.id, s.name, s.state, t.status
         from season s
         left join testimonial t on t.season_id = s.id and t.author_id = ctx_person()
        where s.state <> 'draft' and portal_reach('testimonials.submit', s.id)
        order by s.starts_on desc, s.id`,
    ),
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    state: row.state,
    status: isStatus(row.status) ? row.status : null,
  }));
}

/** The person's page of one season: the season, and their testimonial of it when they sent one. */
export interface OwnPage {
  season: { id: string; name: Words; state: string };
  testimonial: Testimonial | null;
  /**
   * The person is under 18 today (`testimonial_minor` of 0070): their own send is no consent, and their
   * testimonial is shown only once staff record a guardian's.
   */
  guardianConsent: boolean;
}

/**
 * Whether the context's person is under 18 today for a testimonial of `season`, as the database reads it
 * (`testimonial_minor`, 0070). An answer the database does not give counts as under 18.
 */
async function ownMinor(client: Queryable, season: string): Promise<boolean> {
  const row = rowsOf<{ minor: boolean }>(
    await client.query(
      `select coalesce(testimonial_minor(ctx_person(), $1, current_date), true) as minor`,
      [season],
    ),
  )[0];
  return row?.minor ?? true;
}

/** The season in reach (`not_found` otherwise) and the person's testimonial of it. */
export async function readOwn(client: Queryable, season: unknown): Promise<OwnPage> {
  const id = testimonialId(season);
  const found = rowsOf<{ id: string; name: Words; state: string }>(
    await client.query(
      `select id, name, state from season
        where id = $1 and state <> 'draft' and portal_reach('testimonials.submit', id)`,
      [id],
    ),
  )[0];
  if (found === undefined) throw new ShowcaseError('not_found');
  const row = rowsOf<Parameters<typeof testimonialOf>[0]>(
    await client.query(
      `${TESTIMONIAL_SELECT} where t.season_id = $1 and t.author_id = ctx_person()`,
      [id],
    ),
  )[0];
  return {
    season: found,
    testimonial: row === undefined ? null : testimonialOf(row),
    guardianConsent: await ownMinor(client, id),
  };
}

/**
 * Sends the person's testimonial of a season, or changes the one that waits. The consent is given again with
 * every send (`self`, `online`): it covers the words as they are now. A person under 18 gives none: their
 * testimonial waits for a guardian's consent that staff record (0070), and a change of their name or words
 * clears one recorded before. A testimonial that is shown, declined or withdrawn is not changed (`stale`).
 */
export async function sendOwn(
  client: Queryable,
  options: { person: string; season: string; expected: number | null; values: OwnValues },
): Promise<string> {
  const { person, season, expected, values } = options;
  const quote = JSON.stringify({ [values.locale]: values.text });
  const place = values.place === null ? null : JSON.stringify({ [values.locale]: values.place });
  return refusing(async () => {
    const minor = await ownMinor(client, season);
    const fields = ['name', 'quote', 'original_locale', 'place', ...(minor ? [] : ['consent'])];
    if (expected === null) {
      const row = rowsOf<{ id: string }>(
        await client.query(
          minor
            ? `insert into testimonial (author_id, season_id, name, quote, original_locale, place)
               values ($1, $2, $3, $4::jsonb, $5, $6::jsonb)
               returning id`
            : `insert into testimonial (author_id, season_id, name, quote, original_locale, place,
                                        consent_given_by, consent_means, consent_recorded_at)
               values ($1, $2, $3, $4::jsonb, $5, $6::jsonb, 'self', 'online', clock_timestamp())
               returning id`,
          [person, season, values.name, quote, values.locale, place],
        ),
      )[0];
      if (row === undefined) throw new ShowcaseError('not_found');
      await recordChange(client, {
        action: 'testimonial.submit',
        entity: 'testimonial',
        entityId: row.id,
        fields,
      });
      return row.id;
    }
    const current = rowsOf<{ id: string; status: string; version: number }>(
      await client.query(
        `select id, status, version from testimonial
          where season_id = $1 and author_id = ctx_person() for update`,
        [season],
      ),
    )[0];
    if (current === undefined) throw new ShowcaseError('not_found');
    if (current.version !== expected || current.status !== 'pending') {
      throw new ShowcaseError('stale');
    }
    await client.query(
      minor
        ? `update testimonial
              set name = $3, quote = $4::jsonb, original_locale = $5, place = $6::jsonb,
                  version = version + 1
            where id = $1 and version = $2`
        : `update testimonial
              set name = $3, quote = $4::jsonb, original_locale = $5, place = $6::jsonb,
                  consent_given_by = 'self', consent_means = 'online', consent_recorded_at = clock_timestamp(),
                  version = version + 1
            where id = $1 and version = $2`,
      [current.id, expected, values.name, quote, values.locale, place],
    );
    await recordChange(client, {
      action: 'testimonial.update',
      entity: 'testimonial',
      entityId: current.id,
      fields,
    });
    return current.id;
  });
}

/** The portrait of the person's own testimonial of a season, for its private copy; `null` for none. */
export async function ownPhoto(client: Queryable, season: string): Promise<string | null> {
  const row = rowsOf<{ photo_asset_id: string | null }>(
    await client.query(
      `select photo_asset_id from testimonial where season_id = $1 and author_id = ctx_person()`,
      [season],
    ),
  )[0];
  return row?.photo_asset_id ?? null;
}

/** The version of the person's own testimonial of a season, read before an upload; `not_found` for none. */
export async function ownVersion(client: Queryable, season: string): Promise<number> {
  const row = rowsOf<{ version: number }>(
    await client.query(
      `select version from testimonial where season_id = $1 and author_id = ctx_person()`,
      [season],
    ),
  )[0];
  if (row === undefined) throw new ShowcaseError('not_found');
  return row.version;
}
