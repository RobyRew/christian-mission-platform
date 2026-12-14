/**
 * The ZIP of one pack of receipt photographs (docs/slices/P4-09.md), `GET`, behind `exports.money` held
 * anywhere with a recent sign-in: read under `exports.money`, so the database gives a pack only to whoever
 * exports its season's money, recorded as an export, and answered from the private store as an attachment
 * stored by no one. A pack out of reach, removed or whose file the store no longer holds is 404, one not ready
 * 409; anything else is logged by its name and code and answered 500.
 */
import type { APIRoute } from 'astro';

import { packDownload } from '../../../../../components/finance/closing/packs.ts';
import { refusalOf } from '../../../../../components/finance/refusal.ts';
import { appStores } from '../../../../../stores.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/admin/money/export/packs/[pack]';

function bare(status: number): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('A money pack was reached without an actor');
  try {
    const pack = await packDownload(
      context.locals.services().pool,
      actor,
      context.params['pack'] ?? '',
    );
    const file = await appStores().private.get(pack.file);
    if (file === null) return bare(404);
    return new Response(file.body, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${pack.name}"`,
        'Content-Length': String(file.size),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    // A refusal answers its status; anything else is logged there by its name and code and answered 500.
    return bare(refusalOf(error, { requestId: context.locals.requestId, page: ROUTE }).status);
  }
}) satisfies APIRoute;
