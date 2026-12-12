/**
 * The private file of an item (docs/slices/P1-08.md, part 2, ruling 23): `GET`, under `content.manage` for
 * the organisation. It answers the PDF of an item of the resource of the address, published or not, from the
 * private store, with `privateFileHeaders` (an attachment, never kept by a cache, under a policy that runs
 * nothing). The file is offered under the title and the item's language, as the public page names it
 * (`downloadName`). Any other asset, or a file missing from the store, is 404 without a body, with nothing
 * said of which.
 *
 * The resource and the asset are read in one transaction of the actor (`asStaff`); the file is read after
 * it ends, so that no connection is held while the bytes are sent.
 *
 * A failure of the services, the pool, the reads or the store is logged by its name and code under the
 * route's pattern (`failureFields`) and answered 500 without a body, stored by no one (P1-01 ruling 43): a
 * driver's error is not left to the framework, whose log line and page would carry its message.
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { getAsset, isAssetId, originalKey } from '@platform/media/assets';
import { privateFileHeaders } from '@platform/media/serve';
import { downloadName } from '@platform/resources/listing';
import { getResource } from '@platform/resources/store';

import { PERMISSION } from '../../../../../components/resource-editor/change.ts';
import { failureFields } from '../../../../../database.ts';
import { asStaff } from '../../../../../staff.ts';
import { appStores } from '../../../../../stores.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/admin/resources/[resource]/files/[asset]';

const log = createLogger({ service: 'app' });

/** An answer without a body that no one stores. */
function bare(status: 404 | 500): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The resource file route was reached without an actor');
  const id = normalId(context.params['resource'] ?? '');
  const given = context.params['asset'] ?? '';
  if (id === undefined || !isAssetId(given)) return bare(404);
  const wanted = given.toLowerCase();

  try {
    const { pool } = context.locals.services();
    const found = await asStaff(pool, actor, PERMISSION, async (client) => {
      const resource = await getResource(client, id);
      const item = resource?.items.find((held) => held.file?.asset.toLowerCase() === wanted);
      if (resource === null || item === undefined) return null;
      const asset = await getAsset(client, wanted);
      return asset === null ? null : { asset, name: downloadName(resource.title, item.locale) };
    });
    if (found?.asset.kind !== 'pdf') return bare(404);
    const { asset, name } = found;

    const file = await appStores().private.get(originalKey(asset.id));
    if (file === null) return bare(404);
    return new Response(file.body, {
      status: 200,
      headers: {
        ...privateFileHeaders({ id: asset.id, contentType: asset.contentType, name }),
        'Content-Length': String(file.size),
      },
    });
  } catch (error) {
    log.error('resource file failed', {
      route: ROUTE,
      requestId: context.locals.requestId,
      ...failureFields(error),
    });
    return bare(500);
  }
}) satisfies APIRoute;
