/**
 * The file of the newest export that answers a request (docs/slices/P4-02.md, part 1), `GET`, behind
 * `exports.people` held for the organisation: the ZIP as an attachment stored by no one, recorded as an
 * export. A request without a live export is 404; a failure is logged by its name and code and answered 500.
 */
import type { APIRoute } from 'astro';
import { createLogger } from '@platform/core/log';
import { normalId } from '@platform/core/access/scopes';
import { isLifecycleError } from '@platform/db/lifecycle/errors';

import { requestExportFile } from '../../../../components/lifecycle/actions.ts';
import { failureFields } from '../../../../database.ts';

export const prerender = false;

const log = createLogger({ service: 'app' }).child({ route: '/admin/requests/[request]/export' });

function bare(status: number): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = (async ({ params, locals }) => {
  const { actor } = locals.access;
  if (actor === undefined) throw new Error('The export file was reached without an actor');
  const id = normalId(params['request'] ?? '');
  if (id === undefined) return bare(404);
  try {
    const file = await requestExportFile(locals.services().pool, actor, id);
    return new Response(file.bytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="data-export-${file.createdAt.slice(0, 10)}.zip"`,
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex',
      },
    });
  } catch (error) {
    if (isLifecycleError(error)) return bare(404);
    log.error('export file failed', { ...failureFields(error), requestId: locals.requestId });
    return bare(500);
  }
}) satisfies APIRoute;
