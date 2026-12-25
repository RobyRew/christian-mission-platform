/**
 * A person's change of a season's state, and the feature (docs/slices/P1-01.md, decisions 7, 9, 10, 12, 16
 * and 17, "src/change.ts"; the lead's rulings L4 and L5).
 *
 * `changeState` follows the order of P1-04's publication (its decision 13): the hero is made public before
 * the season's mark, and withdrawn after it. The functions of `@platform/media` begin their own
 * transactions, so `changeState` takes one connection outside a transaction and opens each transaction of
 * its own on it with `withContext`.
 */
import { personMay, needsReadiness, type SeasonState } from '@platform/core/season/states';
import { lockPublicUseShared, assetInPublicUse } from '@platform/content/publish';
import { type Context, type Queryable, withContext } from '@platform/db/context';
import { recordChange } from '@platform/db/records';
import { getAsset, type MediaClient, refuseInTransaction } from '@platform/media/assets';
import { AssetError } from '@platform/media/errors';
import { publishAsset, withdrawAsset } from '@platform/media/publish';
import type { MediaStores } from '@platform/media/store';

import { type ReadinessItem, SeasonError } from './errors.ts';
import { readiness } from './readiness.ts';
import { getSeason, type Season, seasonRefusal } from './store.ts';

export interface ChangeResult {
  /** The season as the change left it, read in the transaction of the change. */
  season: Season;
  /** The warnings of the readiness check: listed, never stored. */
  items: ReadinessItem[];
  /** The assets this call made public: the hero, on announcing. */
  published: string[];
  /** The assets this call withdrew: the hero, on archiving, when nothing else in public use names it. */
  withdrawn: string[];
  /**
   * The assets this call was to withdraw and could not: the season is changed all the same, and the
   * question of public use stays with the asset.
   */
  notWithdrawn: string[];
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function rowCountOf(result: unknown): number {
  return (result as { rowCount: number | null }).rowCount ?? 0;
}

function isVersion(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 2_147_483_647
  );
}

/** Runs `work` and turns a refusal of the database into this package's error. */
async function refused<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const refusal = seasonRefusal(error);
    if (refusal !== null) throw refusal;
    throw error;
  }
}

/**
 * The season locked for the transaction when its version is `expected`: `not_found` when there is no such
 * season, `stale` when its version is another.
 */
async function lockedSeason(client: Queryable, id: string, expected: number): Promise<Season> {
  const season = await getSeason(client, id, { lock: true });
  if (season === null) throw new SeasonError('not_found');
  if (!isVersion(expected) || season.version !== expected) throw new SeasonError('stale');
  return season;
}

/** The id of the season featured other than `id`, locked for the transaction; null when there is none. */
async function otherFeatured(client: Queryable, id: string): Promise<string | null> {
  const [row] = rowsOf<{ id: string }>(
    await client.query(`select id from season where featured and id <> $1 for update`, [id]),
  );
  return row?.id ?? null;
}

/**
 * Whether the context of the transaction on `client` may change season `id`: `seasons.manage` for the
 * organisation, or a context made for `seasons.manage` with the season among its seasons.
 */
async function reaches(client: Queryable, id: string): Promise<boolean> {
  const [row] = rowsOf<{ reaches: boolean | null }>(
    await client.query(
      `select ctx_has('seasons.manage')
              or (ctx_for('seasons.manage') and $1::uuid = any (ctx_seasons())) as reaches`,
      [id],
    ),
  );
  return row?.reaches === true;
}

/**
 * Withdraws `id` when nothing in public use names it: one transaction of `withdrawAsset`, which asks
 * `assetInPublicUse` first, under the lock of public use taken alone (decision 16, the lead's ruling L4).
 * An asset that is private already is left alone. It throws nothing: a question or a withdrawal that fails
 * gives `failed`.
 */
export async function withdrawUnused(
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

/**
 * Moves a season to `target` for the person of `context`, in this order:
 *
 * 1. one `withContext`: the season (`not_found`), the context's reach of it as `season_guard` asks it
 *    (`not_allowed`), its version against `expected` (`stale`), the step one a person may make
 *    (`not_allowed`), the readiness check before a public state (`not_ready` with the blocking items);
 * 2. to `announced`, the hero made public when it is set, ready and private (`publishAsset`); a hero that
 *    is not ready stays private, and the check lists `hero_not_ready` as a warning;
 * 3. one `withContext`: the lock of public use taken shared when the season has a hero and is announced,
 *    and a hero that step 1 found public or step 2 published read again under it (`for share`), `stale`
 *    when it is no longer public; the row locked and its version compared again, the season featured
 *    before locked, `state`, `version` and `updated_at` written; the database writes the transition,
 *    moves the feature on announcing and clears it on archiving; one `recordChange`
 *    (`season.change_state`) names `state`, and `featured` when it moved, and the season the feature left
 *    has its own (`season.set_featured`, `featured`);
 * 4. to `archived`, the hero withdrawn unless a current page revision or another public season uses it.
 *
 * A connection inside a transaction is `in_transaction` before anything is read; a context that is not a
 * person's is `not_allowed`. A failure in step 2 or 3 withdraws again what step 2 made public, unless
 * something in public use names it, and is thrown on. Nothing is thrown after step 3: a withdrawal that
 * fails is in `notWithdrawn`.
 */
export async function changeState(options: {
  client: MediaClient;
  stores: MediaStores;
  context: Context;
  season: string;
  target: SeasonState;
  expected: number;
}): Promise<ChangeResult> {
  const { client, stores, context, season: id, target, expected } = options;
  if (!('actor' in context)) throw new SeasonError('not_allowed');
  try {
    await refuseInTransaction(client, '');
  } catch (error) {
    if (error instanceof AssetError && error.code === 'in_transaction') {
      throw new SeasonError('in_transaction');
    }
    throw error;
  }

  // Step 1: the read and the checks, nothing written.
  const read = await refused(() =>
    withContext(client, context, async (inner) => {
      const season = await getSeason(inner, id);
      if (season === null) throw new SeasonError('not_found');
      // The reach `season_guard` asks of a person (decision 18), asked here before the readiness check and
      // before step 2, so that a context that cannot mark the season publishes no picture first.
      if (!(await reaches(inner, season.id))) throw new SeasonError('not_allowed');
      if (!isVersion(expected) || season.version !== expected) throw new SeasonError('stale');
      if (!personMay(season.state, target)) throw new SeasonError('not_allowed');
      const items = needsReadiness(target) ? await readiness(inner, season, target) : [];
      const blocking = items.filter((item) => item.weight === 'blocking');
      if (blocking.length > 0) throw new SeasonError('not_ready', { items: blocking });
      const hero = season.hero === null ? null : await getAsset(inner, season.hero.asset);
      return { season, items, hero };
    }),
  );

  const published: string[] = [];
  let changed: Season;
  try {
    // Step 2: the hero in the public store before the season is public.
    const { hero } = read;
    if (
      target === 'announced' &&
      hero !== null &&
      hero.kind === 'image' &&
      hero.state === 'ready' &&
      hero.visibility === 'private'
    ) {
      await publishAsset({ client, stores, id: hero.id });
      published.push(hero.id);
    }

    // Step 3: the mark.
    changed = await refused(() =>
      withContext(client, context, async (inner) => {
        if (target === 'announced' && read.season.hero !== null) {
          await lockPublicUseShared(inner);
          // A withdrawal between step 2 and this lock would leave a public season with a private hero
          // that nothing publishes again: the hero is read again under the lock, and a hero no longer
          // public makes the change `stale`, so that the next attempt publishes it again.
          if (hero?.visibility === 'public' || published.length > 0) {
            const [current] = rowsOf<{ visibility: string }>(
              await inner.query(`select visibility from media_asset where id = $1 for share`, [
                read.season.hero.asset,
              ]),
            );
            if (current?.visibility !== 'public') throw new SeasonError('stale');
          }
        }
        const season = await lockedSeason(inner, read.season.id, expected);
        if (!personMay(season.state, target)) throw new SeasonError('not_allowed');
        // The season featured before, locked: the database moves the feature from it on an announcement,
        // and that save of it has its own audit entry (decision 9).
        const before = await otherFeatured(inner, season.id);
        const result = await inner.query(
          `update season set state = $3, version = version + 1, updated_at = now()
            where id = $1 and version = $2`,
          [season.id, season.version, target],
        );
        if (rowCountOf(result) !== 1) throw new SeasonError('stale');
        const after = await getSeason(inner, season.id);
        if (after === null) throw new SeasonError('not_found');
        await recordChange(inner, {
          action: 'season.change_state',
          entity: 'season',
          entityId: season.id,
          fields: after.featured === season.featured ? ['state'] : ['state', 'featured'],
        });
        if (before !== null) {
          const left = await getSeason(inner, before);
          if (left !== null && !left.featured) {
            await recordChange(inner, {
              action: 'season.set_featured',
              entity: 'season',
              entityId: before,
              fields: ['featured'],
            });
          }
        }
        return after;
      }),
    );
  } catch (error) {
    // The season is not public by this call: a hero it made public is served by nothing unless something
    // else in public use names it, so it is withdrawn again.
    for (const asset of published) await withdrawUnused(client, stores, asset);
    throw error;
  }

  // Step 4: the hero out of the public store once the season is archived.
  const withdrawn: string[] = [];
  const notWithdrawn: string[] = [];
  if (target === 'archived' && changed.hero !== null) {
    const asset = changed.hero.asset;
    const outcome = await withdrawUnused(client, stores, asset);
    if (outcome === 'withdrawn') withdrawn.push(asset);
    if (outcome === 'failed') notWithdrawn.push(asset);
  }

  return { season: changed, items: read.items, published, withdrawn, notWithdrawn };
}

/**
 * Features or unfeatures a season (decision 10) against the version the caller read, inside the caller's
 * `withContext` made for `seasons.manage` for the organisation. Featuring moves the feature: the season
 * featured before is locked and unfeatured first, in the same transaction, with its version raised and an
 * audit entry of its own, so that the home page is never left without a featured season between two
 * actions; the version compared is the named season's. Unfeaturing changes the named season only.
 * `instead` is the season the caller was told gives way, or `null` for none: the feature another season has
 * by then is not taken from it.
 * Refused: a value that is not a boolean (`invalid`, `featured`); no such season (`not_found`); another
 * version, or another season to give way than `instead` (`stale`); a season outside a public state, by the table's checks (`invalid`, `featured`); a
 * context without `seasons.manage` for the organisation, by `season_guard` (`not_allowed`). Writes one
 * `recordChange` (`season.set_featured`) for each season, naming `featured` when it changed.
 */
export async function setFeatured(
  client: Queryable,
  options: { season: string; featured: boolean; expected: number; instead?: string | null },
): Promise<Season> {
  const featured: unknown = options.featured;
  if (typeof featured !== 'boolean') throw new SeasonError('invalid', { fields: ['featured'] });
  const season = await lockedSeason(client, options.season, options.expected);
  if (featured) {
    const before = await otherFeatured(client, season.id);
    if (options.instead !== undefined && options.instead !== before) throw new SeasonError('stale');
    if (before !== null) {
      await refused(() =>
        client.query(
          `update season set featured = false, version = version + 1, updated_at = now()
            where id = $1`,
          [before],
        ),
      );
      await recordChange(client, {
        action: 'season.set_featured',
        entity: 'season',
        entityId: before,
        fields: ['featured'],
      });
    }
  }
  const result = await refused(() =>
    client.query(
      `update season set featured = $3, version = version + 1, updated_at = now()
        where id = $1 and version = $2`,
      [season.id, season.version, featured],
    ),
  );
  if (rowCountOf(result) !== 1) throw new SeasonError('stale');
  await recordChange(client, {
    action: 'season.set_featured',
    entity: 'season',
    entityId: season.id,
    fields: season.featured === featured ? [] : ['featured'],
  });
  const after = await getSeason(client, season.id);
  if (after === null) throw new SeasonError('not_found');
  return after;
}
