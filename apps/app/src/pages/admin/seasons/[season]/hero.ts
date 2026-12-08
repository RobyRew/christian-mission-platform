/**
 * The hero picture of a season (docs/slices/P1-01.md, part 2, rulings 27 and 28; decision 16): `POST` only,
 * under `seasons.manage` for the season of the address. Two forms post here.
 *
 * - An upload, `multipart/form-data` with the file in `file` and `expected`: refused with 413 before a
 *   byte is read when it has no `Content-Length` or one above the cap, and with 429 beyond 30 uploads per
 *   person in ten minutes (src/upload.ts). The picture is stored with `acceptUpload`. On a season that is
 *   not public it is set as the hero at once (`?done=hero.upload`): announcing publishes it (part 1); the
 *   hero it replaced is then withdrawn when nothing else in public use names it (ruling 45). On a public
 *   season it is stored only (`?done=hero.stored&asset=<id>`), and the editor offers `hero.use` for it
 *   once it is ready.
 * - `hero.use`, `application/x-www-form-urlencoded` with `action=use`, `asset` and `expected`: an image
 *   this person uploaded, ready and not failed, set as the hero. On a public season it follows the order of
 *   P1-04's publication (its decision 13): the picture made public first (`publishAsset`), then the season
 *   changed in one transaction under the lock of public use taken shared, with the picture read again
 *   there. After it, on a season of any state, the hero it replaced is withdrawn when nothing else in public
 *   use names it (ruling 45): archiving may have left a picture public whose withdrawal failed
 *   (`?done=hero.use`).
 *
 * Every other outcome is a redirect to the editor with `?error=hero.<code>`: `type`, `not_ready`,
 * `not_found`, `failed`, `stale` or `not_allowed`. A failure that is no refusal is logged by its name and
 * code under the route's pattern and answered `failed`. Every redirect keeps `?lang` of the request
 * (`withQuery`, ruling 44).
 *
 * The functions of `@platform/media` begin their own transactions, so each runs on a connection of its own
 * taken from the pool outside any transaction, and each transaction of the season is one `asStaff`. One
 * connection is held at a time: a request never waits for a second connection while it holds a first.
 */
import type { APIContext, APIRoute } from 'astro';
import type { Actor } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { PUBLIC_STATES } from '@platform/core/season/states';
import { lockPublicUseShared } from '@platform/content/publish';
import {
  deleteAsset,
  getAsset,
  isAssetId,
  type MediaAsset,
  type MediaClient,
} from '@platform/media/assets';
import { AssetError, UploadError } from '@platform/media/errors';
import { publishAsset } from '@platform/media/publish';
import { SeasonError } from '@platform/season/errors';
import { getSeason, type Season, setHeroAsset } from '@platform/season/store';
import type pg from 'pg';

import { withdrawIfUnused } from '../../../../components/season-editor/media.ts';
import { seasonPath } from '../../../../components/season-editor/paths.ts';
import { withQuery } from '../../../../components/staff/paths.ts';
import { failureFields } from '../../../../database.ts';
import { asStaff, FormRefusal, readForm, seeOther } from '../../../../staff.ts';
import { appStores } from '../../../../stores.ts';
import {
  acceptImage,
  capUpload,
  mediaTypeOf,
  onConnection,
  plainRefusal,
  readUploadForm,
  takeUpload,
  UploadRefusal,
} from '../../../../upload.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/admin/seasons/[season]/hero';

/** The permission this route's guard passed, which every transaction of it acts with. */
const PERMISSION = 'seasons.manage';

const log = createLogger({ service: 'app' });

/** What the editor is told on success (`?done=`). */
type HeroDone = 'hero.upload' | 'hero.stored' | 'hero.use';

/** What the editor is told on a refusal (`?error=hero.<code>`). */
type HeroErrorCode = 'type' | 'not_ready' | 'not_found' | 'failed' | 'stale' | 'not_allowed';

/** A refusal of this route, by the code the editor is told. */
class HeroRefusal extends Error {
  readonly code: HeroErrorCode;

  constructor(code: HeroErrorCode) {
    super(`The hero was refused: ${code}`);
    this.name = 'HeroRefusal';
    this.code = code;
  }
}

/** The outcome of an action that ended well: what the editor is told, and the stored asset's id. */
interface HeroOutcome {
  done: HeroDone;
  asset?: string;
}

/**
 * Runs `work` in one transaction of `asStaff` with `seasons.manage`, on a connection of the driver: the
 * functions of `@platform/media` and `@platform/content` that run inside it take such a connection.
 */
function inSeasons<T>(
  pool: pg.Pool,
  actor: Actor,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  return asStaff(pool, actor, PERMISSION, work);
}

/** Whether a season in this state is shown on the public site. */
function isPublic(season: Season): boolean {
  return PUBLIC_STATES.includes(season.state);
}

/** The version a form carries in `expected`, or `undefined` when it is no whole number from 1. */
function versionOf(value: FormDataEntryValue | null): number | undefined {
  if (typeof value !== 'string' || !/^[0-9]{1,10}$/.test(value)) return undefined;
  const version = Number(value);
  return Number.isSafeInteger(version) && version >= 1 && version <= 2_147_483_647
    ? version
    : undefined;
}

/** The editor's path with the outcome in its query, and the language of the request when it named one. */
function editorPath(context: APIContext, season: string, query: Record<string, string>): string {
  return withQuery(seasonPath(season), context.url, query);
}

/** The answer after a post (ruling 26): 303 to `path`, which the middleware writes from `seeOther`. */
function redirect(context: APIContext, path: string): Response {
  context.locals.seeOther = path;
  return seeOther(path);
}

/** The code the editor is told for an error of a call; `failed` for one that is no refusal. */
function codeOf(error: unknown): HeroErrorCode {
  if (error instanceof HeroRefusal) return error.code;
  if (error instanceof SeasonError) {
    switch (error.code) {
      case 'not_found':
      case 'stale':
      case 'not_allowed':
      case 'not_ready':
        return error.code;
      case 'invalid':
        return error.fields?.includes('hero_asset_id') === true ? 'type' : 'failed';
      default:
        return 'failed';
    }
  }
  if (error instanceof UploadError) return 'type';
  if (error instanceof AssetError) {
    if (error.code === 'not_found' || error.code === 'not_ready') return error.code;
    return 'failed';
  }
  return 'failed';
}

/**
 * Runs `work` and answers with the redirect to the editor: its outcome, or the code of its error. A file
 * over its kind's size within the cap of the body is answered 413, as the cap would have. A failure that is
 * no refusal of this route, of the season or of the media package is logged by its name and code.
 */
async function answered(
  context: APIContext,
  season: string,
  work: () => Promise<HeroOutcome>,
): Promise<Response> {
  let outcome: HeroOutcome;
  try {
    outcome = await work();
  } catch (error) {
    if (error instanceof UploadError && error.code === 'too_large') return plainRefusal(413);
    const code = codeOf(error);
    if (code === 'failed' && !(error instanceof HeroRefusal)) {
      log.error('hero action failed', { route: ROUTE, ...failureFields(error) });
    }
    return redirect(context, editorPath(context, season, { error: `hero.${code}` }));
  }
  const query: Record<string, string> = { done: outcome.done };
  if (outcome.asset !== undefined) query['asset'] = outcome.asset;
  return redirect(context, editorPath(context, season, query));
}

/** The season of `id` read in a transaction of the actor: `not_found` without it, `stale` at another version. */
async function seasonAt(
  client: pg.PoolClient,
  id: string,
  expected: number,
  options: { lock?: boolean } = {},
): Promise<Season> {
  const season = await getSeason(client, id, options);
  if (season === null) throw new HeroRefusal('not_found');
  if (season.version !== expected) throw new HeroRefusal('stale');
  return season;
}

/**
 * The asset `hero.use` may set (ruling 27): one this person uploaded (any other, or none, is `not_found`,
 * so that the answer tells nothing of another person's files), an image (`type`), whose variants were made
 * (`failed` when they could not be, `not_ready` while they are not yet).
 */
function usable(asset: MediaAsset | null, person: string): MediaAsset {
  if (asset?.uploadedBy?.toLowerCase() !== person.toLowerCase()) {
    throw new HeroRefusal('not_found');
  }
  if (asset.kind !== 'image') throw new HeroRefusal('type');
  if (asset.state === 'failed') throw new HeroRefusal('failed');
  if (asset.state !== 'ready') throw new HeroRefusal('not_ready');
  return asset;
}

/**
 * Whether the asset is public, read `for share` under the lock of public use: a withdrawal under way holds
 * its row, so this waits for it to end and reads what it left, and the row stays public until the
 * transaction ends.
 */
async function stillPublic(client: MediaClient, id: string): Promise<boolean> {
  const { rows } = await client.query<{ visibility: string }>(
    `select visibility from media_asset where id = $1 for share`,
    [id],
  );
  return rows[0]?.visibility === 'public';
}

/**
 * An upload: capped, counted and limited (src/upload.ts), then the season read at `expected`, the picture
 * stored, and on a season that is not public set as the hero. A picture stored for a hero that could not
 * then be set is deleted again, so that no upload is kept that nothing names; a deletion that fails is
 * logged. After the hero is set, the one it replaced is withdrawn when nothing else in public use names it
 * (ruling 45): a draft's hero is private, but an archived season's may have been left public.
 */
async function upload(context: APIContext, actor: Actor, season: string): Promise<Response> {
  const capped = capUpload(context.request);
  if (capped !== null) return capped;
  const limited = takeUpload(actor.person);
  if (limited !== null) return limited;
  let form: FormData;
  try {
    form = await readUploadForm(context.request);
  } catch (error) {
    if (error instanceof UploadRefusal) return plainRefusal(error.status);
    throw error;
  }
  const expected = versionOf(form.get('expected'));
  const file = form.get('file');
  const { pool } = context.locals.services();

  return answered(context, season, async () => {
    if (expected === undefined) throw new HeroRefusal('stale');
    if (file === null || typeof file === 'string' || file.size === 0) {
      throw new HeroRefusal('type');
    }
    const read = await inSeasons(pool, actor, (client) => seasonAt(client, season, expected));
    const stores = appStores();
    const stored = await onConnection(pool, (client) =>
      acceptImage({ client, stores, file, name: file.name, uploadedBy: actor.person }),
    );
    if (isPublic(read)) return { done: 'hero.stored', asset: stored.id };
    try {
      await inSeasons(pool, actor, (client) =>
        // The alternative text is kept: it was written by a person in three languages, and the editor
        // shows it beside the new picture to be changed there (`hero.alt`).
        setHeroAsset(client, { season, asset: stored.id, alt: read.hero?.alt ?? null, expected }),
      );
    } catch (error) {
      await onConnection(pool, (client) => deleteAsset({ client, stores, id: stored.id })).catch(
        (deletion: unknown) => {
          log.warn('upload not deleted', {
            route: ROUTE,
            asset: stored.id,
            ...failureFields(deletion),
          });
        },
      );
      throw error;
    }
    // The hero read at `expected` is the one replaced: `setHeroAsset` wrote at that version.
    const replaced = read.hero?.asset.toLowerCase() ?? null;
    if (replaced !== null && replaced !== stored.id.toLowerCase()) {
      await withdrawIfUnused(pool, replaced, context.locals.requestId);
    }
    return { done: 'hero.upload' };
  });
}

/**
 * `hero.use`: the season read at `expected` with the asset (`usable`); on a public season the asset made
 * public when it is private; then one transaction that, on a public season, takes the lock of public use
 * shared and reads the asset again `for share` (`stale` when it is no longer public: a withdrawal came in
 * between, and the next attempt publishes it again), and sets the hero against `expected`. After it, the
 * hero it replaced is withdrawn unless something else in public use names it, whatever the season's state
 * (ruling 45). When the transaction fails, the asset this call made public is withdrawn again under the
 * same question.
 */
async function use(context: APIContext, actor: Actor, season: string): Promise<Response> {
  let form: URLSearchParams;
  try {
    form = await readForm(context.request);
  } catch (error) {
    if (error instanceof FormRefusal) return plainRefusal(error.status);
    throw error;
  }
  if (form.get('action') !== 'use') return plainRefusal(400);
  const expected = versionOf(form.get('expected'));
  const given = form.get('asset') ?? '';
  const { pool } = context.locals.services();

  return answered(context, season, async () => {
    if (expected === undefined) throw new HeroRefusal('stale');
    if (!isAssetId(given)) throw new HeroRefusal('not_found');
    const id = given.toLowerCase();
    const read = await inSeasons(pool, actor, async (client) => {
      const found = await seasonAt(client, season, expected);
      const asset = usable(await getAsset(client, id), actor.person);
      return { season: found, asset };
    });
    const makePublic = isPublic(read.season);
    const stores = appStores();

    const published: string[] = [];
    let replaced: string | null;
    try {
      if (makePublic && read.asset.visibility === 'private') {
        await onConnection(pool, (client) => publishAsset({ client, stores, id }));
        published.push(id);
      }
      replaced = await inSeasons(pool, actor, async (client) => {
        if (makePublic) {
          await lockPublicUseShared(client);
          if (!(await stillPublic(client, id))) throw new HeroRefusal('stale');
        }
        const locked = await seasonAt(client, season, expected, { lock: true });
        // The season's state is held by its version: a change of state raises it, so a season that left
        // or entered a public state since the read is `stale` here.
        await setHeroAsset(client, { season, asset: id, alt: locked.hero?.alt ?? null, expected });
        return locked.hero?.asset.toLowerCase() ?? null;
      });
    } catch (error) {
      for (const asset of published) await withdrawIfUnused(pool, asset, context.locals.requestId);
      throw error;
    }
    if (replaced !== null && replaced !== id) {
      await withdrawIfUnused(pool, replaced, context.locals.requestId);
    }
    return { done: 'hero.use' };
  });
}

export const POST = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The hero route was reached without an actor');
  // The guard answered 404 for an address that names no season; this reads it in the same form.
  const season = normalId(context.params['season'] ?? '');
  if (season === undefined) return new Response(null, { status: 404 });
  const type = mediaTypeOf(context.request);
  if (type === 'multipart/form-data') return upload(context, actor, season);
  if (type === 'application/x-www-form-urlencoded') return use(context, actor, season);
  return plainRefusal(415);
}) satisfies APIRoute;
