/**
 * A file of an application (docs/slices/P1-13.md, decision 19), behind `applications.read` in any place: a
 * PDF as it was uploaded, a picture as its largest WebP variant, which carries no camera data, each as an
 * attachment with the headers of a private file (P1-03). The row is read, and its reading recorded, in one
 * transaction; the file is read after it ends. Another application's file under this one's address, an
 * application out of reach and a file missing from the store are 404 without a body; a picture still being
 * made is 409. A failure is logged by its name and code under the route's pattern, never the file's name.
 */
import type { APIRoute } from 'astro';
import { readDocument } from '@platform/apply/staff/documents';
import { createLogger } from '@platform/core/log';
import { getAsset, originalKey, variantKey } from '@platform/media/assets';
import { privateFileHeaders } from '@platform/media/serve';

import { failureFields } from '../../../../../database.ts';
import { asStaff } from '../../../../../staff.ts';
import { appStores } from '../../../../../stores.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/admin/applications/[application]/documents/[document]';

const log = createLogger({ service: 'app' });

function bare(status: 404 | 409 | 500): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined)
    throw new Error('The file of an application was reached without an actor');
  const application = context.params['application'] ?? '';
  const document = context.params['document'] ?? '';
  try {
    const { pool } = context.locals.services();
    const found = await asStaff(pool, actor, 'applications.read', async (client) => {
      const row = await readDocument(client, application, document);
      if (row === null) return null;
      const asset = await getAsset(client, row.asset);
      return asset === null ? null : { asset, name: row.name };
    });
    if (found === null) return bare(404);
    const { asset, name } = found;
    const store = appStores().private;
    if (asset.kind === 'pdf') {
      const file = await store.get(originalKey(asset.id));
      if (file === null) return bare(404);
      return new Response(file.body, {
        status: 200,
        headers: {
          ...privateFileHeaders({ id: asset.id, contentType: asset.contentType, name }),
          'Content-Length': String(file.size),
        },
      });
    }
    if (asset.state !== 'ready') return bare(asset.state === 'pending' ? 409 : 404);
    const [largest] = asset.variants
      .filter((variant) => variant.format === 'webp')
      .sort((one, other) => other.width - one.width);
    if (largest === undefined) return bare(404);
    const file = await store.get(variantKey(asset.id, largest.width, 'webp'));
    if (file === null) return bare(404);
    return new Response(file.body, {
      status: 200,
      headers: {
        ...privateFileHeaders(asset, { format: 'webp', width: largest.width }),
        'Content-Length': String(file.size),
      },
    });
  } catch (error) {
    log.error('application file failed', {
      route: ROUTE,
      requestId: context.locals.requestId,
      ...failureFields(error),
    });
    return bare(500);
  }
}) satisfies APIRoute;
