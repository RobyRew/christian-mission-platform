/**
 * What moves a picture between the stores (docs/slices/P2-09.md): publishing a testimonial or a picture of
 * the gallery, withdrawing it, changing a testimonial's portrait, and deleting. A portrait or a picture is
 * public exactly while a published row shows it (or something else in public use does).
 *
 * The order is P1-04's (P-179): a picture is made public before the mark that publishes its row, and
 * withdrawn after the mark that stops it being shown. The functions of `@platform/media` open their own
 * transactions, so each function here takes one connection outside a transaction and opens each
 * transaction of its own on it with `withContext`, under the context it is given.
 *
 * A failure before the mark withdraws again what this call made public, unless something in public use
 * names it, and names in `NotWithdrawnError` what that undo left public. Nothing is thrown after the mark: a
 * withdrawal that fails is in `notWithdrawn`, and a deletion of a picture no row names any longer that fails
 * is logged by name and code.
 */
import { assetInPublicUse, lockPublicUseShared } from '@platform/content/publish';
import { createLogger, type Logger } from '@platform/core/log';
import { type Context, withContext } from '@platform/db/context';
import { recordChange } from '@platform/db/records';
import {
  deleteAsset,
  getAsset,
  type MediaClient,
  refuseInTransaction,
} from '@platform/media/assets';
import { AssetError } from '@platform/media/errors';
import { publishAsset, withdrawAsset } from '@platform/media/publish';
import type { MediaStores } from '@platform/media/store';

import { NotWithdrawnError, refusing, ShowcaseError } from './errors.ts';
import { galleryId, lockGalleryItem } from './gallery.ts';
import { lockTestimonial, NAMES_PLACE, rowsOf, testimonialId } from './testimonials.ts';

export interface Base {
  client: MediaClient;
  stores: MediaStores;
  context: Context;
  /** Where a deletion that fails is logged; a logger of the service `app` when none is given. */
  log?: Logger;
}

export interface ChangeResult {
  /** The pictures this call made public. */
  published: string[];
  /** The pictures this call withdrew. */
  withdrawn: string[];
  /** The pictures it was to withdraw and could not: the change stands, the picture stays public. */
  notWithdrawn: string[];
  /** The pictures it deleted, since no row names them any longer. */
  deleted: string[];
}

const NOTHING: ChangeResult = { published: [], withdrawn: [], notWithdrawn: [], deleted: [] };

let defaultLog: Logger | undefined;

function logOf(log: Logger | undefined): Logger {
  if (log !== undefined) return log;
  defaultLog ??= createLogger({ service: 'app' });
  return defaultLog;
}

/** The media package's refusals as this package's: a picture not ready, a connection in a transaction. */
async function asShowcaseError<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AssetError) {
      if (error.code === 'in_transaction') throw new ShowcaseError('in_transaction');
      if (error.code === 'not_ready') throw new ShowcaseError('not_ready', ['photo']);
      if (error.code === 'not_found') throw new ShowcaseError('stale');
    }
    throw error;
  }
}

/** A connection inside a transaction is refused before anything is read. */
async function begin(client: MediaClient): Promise<void> {
  await asShowcaseError(() => refuseInTransaction(client, ''));
}

/**
 * Withdraws `id` when nothing in public use names it (`assetInPublicUse`, asked inside the withdrawal's own
 * transaction). A picture private already, or gone, is left alone. It throws nothing.
 */
async function withdrawUnused(
  client: MediaClient,
  stores: MediaStores,
  id: string,
): Promise<'withdrawn' | 'kept' | 'failed'> {
  try {
    const asset = await getAsset(client, id);
    if (asset === null || asset.visibility === 'private') return 'kept';
    const asked = { kept: false };
    await withdrawAsset({
      client,
      stores,
      id,
      inUse: async () => {
        asked.kept = await assetInPublicUse(client, id);
        return asked.kept;
      },
    });
    return asked.kept ? 'kept' : 'withdrawn';
  } catch {
    return 'failed';
  }
}

async function withdrawnResult(
  client: MediaClient,
  stores: MediaStores,
  asset: string | null,
): Promise<ChangeResult> {
  if (asset === null) return NOTHING;
  const outcome = await withdrawUnused(client, stores, asset);
  return {
    published: [],
    withdrawn: outcome === 'withdrawn' ? [asset] : [],
    notWithdrawn: outcome === 'failed' ? [asset] : [],
    deleted: [],
  };
}

/** Undoes a publication of `published` that failed, then throws `error` (or what the undo left). */
async function undoAndThrow(
  client: MediaClient,
  stores: MediaStores,
  published: readonly string[],
  error: unknown,
): Promise<never> {
  const left: string[] = [];
  for (const id of published) {
    if ((await withdrawUnused(client, stores, id)) === 'failed') left.push(id);
  }
  if (left.length > 0) throw new NotWithdrawnError(error, left);
  throw error;
}

/**
 * Deletes a picture no row names any longer. `deleteAsset` refuses one another row names (`in_use`), which
 * keeps it; another failure is logged by name and code and not thrown, since the change it follows stands.
 */
async function deleteUnnamed(base: Base, id: string | null): Promise<string[]> {
  if (id === null) return [];
  const { client, stores } = base;
  try {
    return (await deleteAsset({ client, stores, id })) ? [id] : [];
  } catch (error) {
    if (error instanceof AssetError && error.code === 'in_use') return [];
    const { name, code } = error as { name?: unknown; code?: unknown };
    logOf(base.log).warn('showcase picture not deleted', {
      asset: id,
      error: typeof name === 'string' ? name : 'Error',
      code: typeof code === 'string' ? code : null,
    });
    return [];
  }
}

/** Inside a mark's transaction: the picture still public and ready, read `for share`; `stale` otherwise. */
async function refuseUnshown(client: MediaClient, id: string | null): Promise<void> {
  if (id === null) return;
  const row = (
    await client.query<{ visibility: string; state: string }>(
      `select visibility, state from media_asset where id = $1 for share`,
      [id],
    )
  ).rows[0];
  if (row?.visibility !== 'public' || row.state !== 'ready') throw new ShowcaseError('stale');
}

/** Makes `asset` public when it is not, noting it in `published`. */
async function publishPicture(
  base: Base,
  asset: string | null,
  published: string[],
): Promise<void> {
  if (asset === null) return;
  const found = await getAsset(base.client, asset);
  if (found === null) throw new ShowcaseError('stale');
  if (found.state !== 'ready') throw new ShowcaseError('not_ready', ['photo']);
  if (found.visibility === 'public') return;
  await asShowcaseError(() =>
    publishAsset({ client: base.client, stores: base.stores, id: asset }),
  );
  published.push(asset);
}

// --- testimonials -----------------------------------------------------------------------------------------

/**
 * Publishes a testimonial (POR-08 "approve"): (1) a read: the row (`not_found`), its version (`stale`), not
 * withdrawn (`withdrawn`), a consent (`no_consent`), of an author under 18 on the day of the consent a
 * guardian's that staff recorded (`no_consent`, 0070), an English text (`invalid` on `quote`), its season out
 * of draft (`not_visible`), its portrait ready (`not_ready`); (2) the portrait made public; (3) one
 * transaction: the lock of public use shared, the row locked and compared again, the portrait still public,
 * the mark, one `testimonial.publish`. A published testimonial is left as it is. Words or a name that hold a village or
 * a team are refused before the portrait is touched (`names_place`), and by the database at the mark (0108).
 */
export async function publishTestimonial(
  options: Base & { id: unknown; expected: number },
): Promise<ChangeResult> {
  const { client, stores, context, expected } = options;
  const id = testimonialId(options.id);
  await begin(client);
  const read = await withContext(client, context, async (inner) => {
    const row = rowsOf<{
      status: string;
      version: number;
      consent_recorded_at: Date | null;
      guardian_missing: boolean;
      has_english: boolean;
      season_state: string | null;
      photo_asset_id: string | null;
      names_place: boolean;
    }>(
      await inner.query(
        `select t.status, t.version, t.consent_recorded_at,
                coalesce(t.author_id is not null
                         and (t.consent_given_by is distinct from 'guardian' or t.consent_recorded_by is null)
                         and testimonial_minor(t.author_id, t.season_id, t.consent_recorded_at::date)
                             is not false, false) as guardian_missing,
                t.quote ? 'en' as has_english, s.state as season_state, t.photo_asset_id,
                ${NAMES_PLACE} as names_place
           from testimonial t left join season s on s.id = t.season_id
          where t.id = $1`,
        [id],
      ),
    )[0];
    if (row === undefined) throw new ShowcaseError('not_found');
    if (row.version !== expected) throw new ShowcaseError('stale');
    return row;
  });
  if (read.status === 'published') return NOTHING;
  if (read.status === 'withdrawn') throw new ShowcaseError('withdrawn');
  if (read.consent_recorded_at === null || read.guardian_missing) {
    throw new ShowcaseError('no_consent');
  }
  if (!read.has_english) throw new ShowcaseError('invalid', ['quote']);
  // No field is named: it may be the words or the name, and the database does not say which.
  if (read.names_place) throw new ShowcaseError('names_place');
  if (read.season_state === 'draft') throw new ShowcaseError('not_visible', ['season']);

  const published: string[] = [];
  try {
    await publishPicture(options, read.photo_asset_id, published);
    await refusing(() =>
      withContext(client, context, async (inner) => {
        await lockPublicUseShared(inner);
        const row = await lockTestimonial(inner, id, expected);
        await refuseUnshown(inner, row.photo);
        await inner.query(
          `update testimonial set status = 'published', version = version + 1
            where id = $1 and version = $2`,
          [id, expected],
        );
        await recordChange(inner, {
          action: 'testimonial.publish',
          entity: 'testimonial',
          entityId: id,
          fields: ['status', 'published_at'],
        });
      }),
    );
  } catch (error) {
    return undoAndThrow(client, stores, published, error);
  }
  return { ...NOTHING, published };
}

/**
 * Takes a testimonial off the site: staff move a published one back to waiting (`pending`), so that it can be
 * changed and published again; its author withdraws theirs (`withdrawn`, for good), one that waits or is
 * shown: a declined one is refused (`forbidden`), one withdrawn already is `not_found`, as the author's policy
 * (`testimonial_own_change`) no longer reaches it for the lock. One transaction marks it; then its portrait is
 * withdrawn unless something in public use names it. A mark that changed no row is `stale`, and nothing is
 * recorded.
 */
async function takeDown(
  base: Base,
  locate: (client: MediaClient) => Promise<{ id: string; status: string }>,
  expected: number,
  to: 'pending' | 'withdrawn',
): Promise<ChangeResult> {
  const { client, stores, context } = base;
  await begin(client);
  const photo = await refusing(() =>
    withContext(client, context, async (inner) => {
      const found = await locate(inner);
      // A declined testimonial is not the author's to withdraw (`testimonial_own_change` of 0040 does not
      // reach it), and is refused by name before the lock, which that policy hides it from.
      if (to === 'withdrawn' && found.status === 'declined') throw new ShowcaseError('forbidden');
      const row = await lockTestimonial(inner, found.id, expected);
      const allowed =
        to === 'pending'
          ? row.status === 'published'
          : row.status === 'pending' || row.status === 'published';
      if (!allowed) throw new ShowcaseError('stale');
      const marked = await inner.query(
        `update testimonial set status = $3, version = version + 1 where id = $1 and version = $2`,
        [found.id, expected, to],
      );
      if (marked.rowCount !== 1) throw new ShowcaseError('stale');
      await recordChange(inner, {
        action: to === 'pending' ? 'testimonial.unpublish' : 'testimonial.withdraw',
        entity: 'testimonial',
        entityId: found.id,
        fields: ['status', 'published_at'],
      });
      return row.status === 'published' ? row.photo : null;
    }),
  );
  return withdrawnResult(client, stores, photo);
}

/** Staff take a published testimonial back to waiting (see `takeDown`). */
export async function unpublishTestimonial(
  options: Base & { id: unknown; expected: number },
): Promise<ChangeResult> {
  const id = testimonialId(options.id);
  return takeDown(options, () => Promise.resolve({ id, status: '' }), options.expected, 'pending');
}

/** The author withdraws their testimonial of a season, waiting or shown (see `takeDown`). */
export async function withdrawOwn(
  options: Base & { season: string; expected: number },
): Promise<ChangeResult> {
  return takeDown(
    options,
    async (inner) => {
      const row = rowsOf<{ id: string; status: string }>(
        await inner.query(
          `select id, status from testimonial where season_id = $1 and author_id = ctx_person()`,
          [options.season],
        ),
      )[0];
      if (row === undefined) throw new ShowcaseError('not_found');
      return row;
    },
    options.expected,
    'withdrawn',
  );
}

/**
 * Sets or removes a testimonial's portrait (an image asset, or `null`), on one that is not shown (the
 * database refuses it on a published one: `published`). The change clears the consent; `consent` gives it
 * again in the same write (an author's own, online), unless the author is under 18 today, whose own consent
 * does not count (0070): their testimonial then waits for a guardian's consent that staff record. The
 * replaced picture is then deleted. Whose row it is is `locate`'s: staff name it by its id, an author by
 * their season.
 */
async function setPhoto(
  base: Base,
  locate: (client: MediaClient) => Promise<string>,
  expected: number,
  asset: string | null,
  consent: boolean,
): Promise<ChangeResult> {
  const { client, context } = base;
  await begin(client);
  const replaced = await refusing(() =>
    withContext(client, context, async (inner) => {
      const id = await locate(inner);
      const row = await lockTestimonial(inner, id, expected);
      if (row.status === 'published') throw new ShowcaseError('published');
      if (row.status === 'withdrawn') throw new ShowcaseError('withdrawn');
      const given = consent && !(await authorMinor(inner, id));
      await inner.query(
        given
          ? `update testimonial
                set photo_asset_id = $3, consent_given_by = 'self', consent_means = 'online',
                    consent_recorded_at = clock_timestamp(), version = version + 1
              where id = $1 and version = $2`
          : `update testimonial set photo_asset_id = $3, version = version + 1
              where id = $1 and version = $2`,
        [id, expected, asset],
      );
      await recordChange(inner, {
        action: 'testimonial.set_photo',
        entity: 'testimonial',
        entityId: id,
        fields: given ? ['photo_asset_id', 'consent'] : ['photo_asset_id'],
      });
      return row.photo;
    }),
  );
  const deleted =
    replaced === null || replaced === asset ? [] : await deleteUnnamed(base, replaced);
  return { ...NOTHING, deleted };
}

/**
 * Whether the author of testimonial `id` is under 18 today, as the database reads it (`testimonial_minor`,
 * 0070); an answer it does not give counts as under 18.
 */
async function authorMinor(client: MediaClient, id: string): Promise<boolean> {
  const row = rowsOf<{ minor: boolean }>(
    await client.query(
      `select coalesce(testimonial_minor(author_id, season_id, current_date), true) as minor
         from testimonial where id = $1`,
      [id],
    ),
  )[0];
  return row?.minor ?? true;
}

/** Staff set or remove a testimonial's portrait; the consent is then recorded again. */
export async function setTestimonialPhoto(
  options: Base & { id: unknown; expected: number; asset: string | null },
): Promise<ChangeResult> {
  const id = testimonialId(options.id);
  return setPhoto(options, () => Promise.resolve(id), options.expected, options.asset, false);
}

/** The author sets or removes their own portrait, giving their consent to it in the same write. */
export async function setOwnPhoto(
  options: Base & { season: string; expected: number; asset: string | null },
): Promise<ChangeResult> {
  return setPhoto(
    options,
    async (inner) => {
      const row = rowsOf<{ id: string }>(
        await inner.query(
          `select id from testimonial where season_id = $1 and author_id = ctx_person()`,
          [options.season],
        ),
      )[0];
      if (row === undefined) throw new ShowcaseError('not_found');
      return row.id;
    },
    options.expected,
    options.asset,
    true,
  );
}

/** Deletes a testimonial that is not shown (`published` otherwise), then its portrait. */
export async function deleteTestimonial(
  options: Base & { id: unknown; expected: number },
): Promise<ChangeResult> {
  const { client, context, expected } = options;
  const id = testimonialId(options.id);
  await begin(client);
  const photo = await refusing(() =>
    withContext(client, context, async (inner) => {
      const row = await lockTestimonial(inner, id, expected);
      if (row.status === 'published') throw new ShowcaseError('published');
      await inner.query(`delete from testimonial where id = $1 and version = $2`, [id, expected]);
      await recordChange(inner, {
        action: 'testimonial.delete',
        entity: 'testimonial',
        entityId: id,
      });
      return row.photo;
    }),
  );
  return { ...NOTHING, deleted: await deleteUnnamed(options, photo) };
}

// --- the gallery ------------------------------------------------------------------------------------------

/**
 * Publishes a picture of the gallery, in the order of `publishTestimonial`: a read (`not_found`, `stale`, an
 * English alternative text or `invalid` on `alt`, the consent of who is seen on it or `no_consent`, its season out of
 * draft, the picture ready), the picture made public, then the mark under the lock of public use. A published picture is left as it is.
 */
export async function publishGalleryItem(
  options: Base & { id: unknown; expected: number },
): Promise<ChangeResult> {
  const { client, stores, context, expected } = options;
  const id = galleryId(options.id);
  await begin(client);
  const read = await withContext(client, context, async (inner) => {
    const row = rowsOf<{
      asset_id: string;
      published_at: Date | null;
      version: number;
      has_alt: boolean;
      consent_recorded_at: Date | null;
      season_state: string | null;
    }>(
      await inner.query(
        `select g.asset_id, g.published_at, g.version, g.alt is not null as has_alt, g.consent_recorded_at,
                s.state as season_state
           from gallery_item g left join season s on s.id = g.season_id
          where g.id = $1`,
        [id],
      ),
    )[0];
    if (row === undefined) throw new ShowcaseError('not_found');
    if (row.version !== expected) throw new ShowcaseError('stale');
    return row;
  });
  if (read.published_at !== null) return NOTHING;
  if (!read.has_alt) throw new ShowcaseError('invalid', ['alt']);
  if (read.consent_recorded_at === null) throw new ShowcaseError('no_consent', ['consent']);
  if (read.season_state === 'draft') throw new ShowcaseError('not_visible', ['season']);

  const published: string[] = [];
  try {
    await publishPicture(options, read.asset_id, published);
    await refusing(() =>
      withContext(client, context, async (inner) => {
        await lockPublicUseShared(inner);
        const row = await lockGalleryItem(inner, id, expected);
        await refuseUnshown(inner, row.asset);
        await inner.query(
          `update gallery_item set published_at = now(), version = version + 1
            where id = $1 and version = $2 and published_at is null`,
          [id, expected],
        );
        await recordChange(inner, {
          action: 'gallery_item.publish',
          entity: 'gallery_item',
          entityId: id,
          fields: ['published_at'],
        });
      }),
    );
  } catch (error) {
    return undoAndThrow(client, stores, published, error);
  }
  return { ...NOTHING, published };
}

/**
 * Withdraws a picture of the gallery: the mark first, then the picture unless something else shows it. One that is down
 * already takes no mark and no record, and its picture is withdrawn again: the store may have failed when it was taken
 * down, and its public copy was reached by nothing but a deletion before.
 */
export async function unpublishGalleryItem(
  options: Base & { id: unknown; expected: number },
): Promise<ChangeResult> {
  const { client, stores, context, expected } = options;
  const id = galleryId(options.id);
  await begin(client);
  const asset = await refusing(() =>
    withContext(client, context, async (inner) => {
      const row = await lockGalleryItem(inner, id, expected);
      if (!row.published) return row.asset;
      await inner.query(
        `update gallery_item set published_at = null, version = version + 1
          where id = $1 and version = $2`,
        [id, expected],
      );
      await recordChange(inner, {
        action: 'gallery_item.unpublish',
        entity: 'gallery_item',
        entityId: id,
        fields: ['published_at'],
      });
      return row.asset;
    }),
  );
  return withdrawnResult(client, stores, asset);
}

/** Deletes a picture of the gallery that is not shown (`published` otherwise), then its file. */
export async function deleteGalleryItem(
  options: Base & { id: unknown; expected: number },
): Promise<ChangeResult> {
  const { client, context, expected } = options;
  const id = galleryId(options.id);
  await begin(client);
  const asset = await refusing(() =>
    withContext(client, context, async (inner) => {
      const row = await lockGalleryItem(inner, id, expected);
      if (row.published) throw new ShowcaseError('published');
      await inner.query(`delete from gallery_item where id = $1 and version = $2`, [id, expected]);
      await recordChange(inner, {
        action: 'gallery_item.delete',
        entity: 'gallery_item',
        entityId: id,
      });
      return row.asset;
    }),
  );
  return { ...NOTHING, deleted: await deleteUnnamed(options, asset) };
}
