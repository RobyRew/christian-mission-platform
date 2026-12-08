/**
 * The private preview of a season's hero (docs/slices/P1-01.md, part 2, acceptance test 29): `GET`, under
 * `seasons.manage` for the season of the address. It answers one variant of the picture that is that
 * season's hero now, from the private store, with `privateFileHeaders` (an attachment, never kept by a
 * cache, under a policy that runs nothing). Any other asset, a width or format the picture has no variant
 * in, or a variant missing from the store is 404, with nothing said of which.
 *
 * The season and the asset are read in one transaction of the actor (`asStaff`); the file is read after it
 * ends, so that no connection is held while the bytes are sent.
 *
 * A failure of the services, the pool, the reads or the store is logged by its name and code under the
 * route's pattern (`failureFields`) and answered 500 without a body, stored by no one (ruling 43): a
 * driver's error is not left to the framework, whose log line and page would carry its message.
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { getAsset, isAssetId, variantKey } from '@platform/media/assets';
import { privateFileHeaders } from '@platform/media/serve';
import { VARIANT_FORMATS, type VariantFormat } from '@platform/media/variants';
import { getSeason } from '@platform/season/store';
import type pg from 'pg';

import { failureFields } from '../../../../../../database.ts';
import { asStaff } from '../../../../../../staff.ts';
import { appStores } from '../../../../../../stores.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/admin/seasons/[season]/files/[asset]/[width].[format]';

const log = createLogger({ service: 'app' });

/** A width as a variant's name writes it: a whole number from 1, without a leading zero. */
const WIDTH = /^[1-9][0-9]{0,4}$/;

/** An answer without a body that no one stores. */
function bare(status: 404 | 500): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

/** The answer for everything this route does not serve. */
function notFound(): Response {
  return bare(404);
}

function formatOf(value: string | undefined): VariantFormat | undefined {
  return VARIANT_FORMATS.find((format) => format === value);
}

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The preview route was reached without an actor');
  const season = normalId(context.params['season'] ?? '');
  const given = context.params['asset'] ?? '';
  const widthText = context.params['width'] ?? '';
  const format = formatOf(context.params['format']);
  if (season === undefined || !isAssetId(given) || !WIDTH.test(widthText) || format === undefined) {
    return notFound();
  }
  const id = given.toLowerCase();
  const width = Number(widthText);

  try {
    const { pool } = context.locals.services();
    const asset = await asStaff(pool, actor, 'seasons.manage', async (client: pg.PoolClient) => {
      const found = await getSeason(client, season);
      if (found?.hero?.asset.toLowerCase() !== id) return null;
      return getAsset(client, id);
    });
    if (asset?.kind !== 'image') return notFound();
    const variant = asset.variants.find(
      (candidate) => candidate.width === width && candidate.format === format,
    );
    if (variant === undefined) return notFound();

    const file = await appStores().private.get(variantKey(asset.id, variant.width, variant.format));
    if (file === null) return notFound();
    return new Response(file.body, {
      status: 200,
      headers: {
        ...privateFileHeaders(asset, { format: variant.format, width: variant.width }),
        'Content-Length': String(file.size),
      },
    });
  } catch (error) {
    log.error('hero preview failed', {
      route: ROUTE,
      requestId: context.locals.requestId,
      ...failureFields(error),
    });
    return bare(500);
  }
}) satisfies APIRoute;
