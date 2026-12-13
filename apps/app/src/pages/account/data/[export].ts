/**
 * A person's own export (docs/slices/P4-02.md, part 1; 04 §4.7 "the export file is handed to whoever
 * requested it"), `GET`, behind the session: the database gives a person, in their own context, an export
 * that answers their request while it is kept, and nothing else. The ZIP is an attachment stored by no one,
 * recorded as an export. Anything else is 404; a failure is logged by its name and code and answered 500.
 */
import type { APIRoute } from 'astro';
import { createLogger } from '@platform/core/log';
import { normalId } from '@platform/core/access/scopes';
import { isLifecycleError } from '@platform/db/lifecycle/errors';

import { ownExportFile } from '../../../components/lifecycle/actions.ts';
import { failureFields } from '../../../database.ts';

export const prerender = false;

const log = createLogger({ service: 'app' }).child({ route: '/account/data/[export]' });

function bare(status: number): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = (async ({ params, locals }) => {
  const { person } = locals.access;
  const id = normalId(params['export'] ?? '');
  if (person === undefined || id === undefined) return bare(404);
  try {
    const file = await ownExportFile(locals.services().pool, person, id);
    if (file.person !== person) return bare(404);
    return new Response(file.bytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="my-data-${file.createdAt.slice(0, 10)}.zip"`,
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex',
      },
    });
  } catch (error) {
    if (isLifecycleError(error)) return bare(404);
    log.error('own export file failed', { ...failureFields(error), requestId: locals.requestId });
    return bare(500);
  }
}) satisfies APIRoute;
