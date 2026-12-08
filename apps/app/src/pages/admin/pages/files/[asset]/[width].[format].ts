/**
 * The private files of the pages (docs/slices/P1-04.md, part 2, ruling 35): `GET`, under `content.manage`
 * for the organisation. It answers one variant of an image that some revision of some page uses (a row of
 * `page_revision_media`), from the private store, with `privateFileHeaders` (an attachment, never kept by a
 * cache, under a policy that runs nothing), which the editor's pictures and the preview draw. Any other
 * asset, a width or format the image has no variant in, or a variant missing from the store is 404 without
 * a body, with nothing said of which.
 *
 * Whether a revision uses the asset and the asset itself are read in one transaction of the actor
 * (`asStaff`); the file is read after it ends, so that no connection is held while the bytes are sent.
 *
 * A failure of the services, the pool, the reads or the store is logged by its name and code under the
 * route's pattern (`failureFields`) and answered 500 without a body, stored by no one (P1-01 ruling 43): a
 * driver's error is not left to the framework, whose log line and page would carry its message.
 */
import type { APIRoute } from 'astro';
import { createLogger } from '@platform/core/log';
import { getAsset, isAssetId, variantKey } from '@platform/media/assets';
import { privateFileHeaders } from '@platform/media/serve';
import { VARIANT_FORMATS, type VariantFormat } from '@platform/media/variants';
import type pg from 'pg';

import { failureFields } from '../../../../../database.ts';
import { asStaff } from '../../../../../staff.ts';
import { appStores } from '../../../../../stores.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/admin/pages/files/[asset]/[width].[format]';

const log = createLogger({ service: 'app' });

/** A width as a variant's name writes it: a whole number from 1, without a leading zero. */
const WIDTH = /^[1-9][0-9]{0,4}$/;

/** An answer without a body that no one stores. */
function bare(status: 404 | 500): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

function formatOf(value: string | undefined): VariantFormat | undefined {
  return VARIANT_FORMATS.find((format) => format === value);
}

/** Whether a revision of a page, draft or published, names the asset. */
async function usedByAPage(client: pg.PoolClient, id: string): Promise<boolean> {
  const { rows } = await client.query<{ used: boolean }>(
    `select exists (select 1 from page_revision_media where asset_id = $1) as used`,
    [id],
  );
  return rows[0]?.used === true;
}

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The page files route was reached without an actor');
  const given = context.params['asset'] ?? '';
  const widthText = context.params['width'] ?? '';
  const format = formatOf(context.params['format']);
  if (!isAssetId(given) || !WIDTH.test(widthText) || format === undefined) return bare(404);
  const id = given.toLowerCase();
  const width = Number(widthText);

  try {
    const { pool } = context.locals.services();
    const asset = await asStaff(pool, actor, 'content.manage', async (client) =>
      (await usedByAPage(client, id)) ? getAsset(client, id) : null,
    );
    if (asset?.kind !== 'image') return bare(404);
    const variant = asset.variants.find(
      (candidate) => candidate.width === width && candidate.format === format,
    );
    if (variant === undefined) return bare(404);

    const file = await appStores().private.get(variantKey(asset.id, variant.width, variant.format));
    if (file === null) return bare(404);
    return new Response(file.body, {
      status: 200,
      headers: {
        ...privateFileHeaders(asset, { format: variant.format, width: variant.width }),
        'Content-Length': String(file.size),
      },
    });
  } catch (error) {
    log.error('page file failed', {
      route: ROUTE,
      requestId: context.locals.requestId,
      ...failureFields(error),
    });
    return bare(500);
  }
}) satisfies APIRoute;
