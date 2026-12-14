/**
 * The file of the newest export of a season still kept (docs/slices/P4-06.md, part 1), `GET`, behind
 * `seasons.delete_data` held for the organisation with a recent sign-in: the ZIP as an attachment stored by
 * no one, recorded as an export. A season without a kept export is 404; a failure is logged by its name and
 * code and answered 500.
 */
import type { APIRoute } from 'astro';
import { createLogger } from '@platform/core/log';
import { normalId } from '@platform/core/access/scopes';
import { isLifecycleError } from '@platform/db/lifecycle/errors';

import { seasonExportFile } from '../../../../../components/lifecycle/actions.ts';
import { failureFields } from '../../../../../database.ts';

export const prerender = false;

const log = createLogger({ service: 'app' }).child({
  route: '/admin/lifecycle/seasons/[season]/export',
});

function bare(status: number): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = (async ({ params, locals }) => {
  const { actor } = locals.access;
  if (actor === undefined) throw new Error('The season export was reached without an actor');
  const id = normalId(params['season'] ?? '');
  if (id === undefined) return bare(404);
  try {
    const file = await seasonExportFile(locals.services().pool, actor, id);
    return new Response(file.bytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="season-export-${file.createdAt.slice(0, 10)}.zip"`,
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex',
      },
    });
  } catch (error) {
    if (isLifecycleError(error)) return bare(404);
    log.error('season export file failed', {
      ...failureFields(error),
      requestId: locals.requestId,
    });
    return bare(500);
  }
}) satisfies APIRoute;
