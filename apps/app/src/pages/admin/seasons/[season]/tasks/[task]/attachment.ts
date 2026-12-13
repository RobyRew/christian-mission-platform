/**
 * The file of a task in the control panel (docs/slices/P3-05.md, choice 8), behind `tasks.manage` for the
 * season the address names. `GET`: the file of a task in reach, as an attachment stored by no one; 404 for
 * none. `POST`: a new file, multipart with `file`, made the task's under `tasks.manage`; the answer leads back
 * to the task's page (components/tasks/attachment.ts).
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';
import { setAttachment } from '@platform/season/tasks/tasks';

import {
  receiveAttachment,
  serveAttachment,
} from '../../../../../../components/tasks/attachment.ts';
import { loadManagedAttachment } from '../../../../../../components/tasks/load.ts';
import { panelTaskPath } from '../../../../../../components/tasks/paths.ts';
import { asStaff } from '../../../../../../staff.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/admin/seasons/[season]/tasks/[task]/attachment';

function notFound(): Response {
  return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error("A task's file was reached without an actor");
  const task = normalId(context.params['task'] ?? '');
  if (task === undefined) return notFound();
  const { pool } = context.locals.services();
  return serveAttachment(() => loadManagedAttachment(pool, actor, task), {
    route: ROUTE,
    requestId: context.locals.requestId,
  });
}) satisfies APIRoute;

export const POST = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error("A task's upload was reached without an actor");
  const season = normalId(context.params['season'] ?? '');
  const task = normalId(context.params['task'] ?? '');
  if (season === undefined || task === undefined) return notFound();
  const { pool } = context.locals.services();
  return receiveAttachment(context, {
    route: ROUTE,
    person: actor.person,
    back: panelTaskPath(season, task),
    attach: (asset, name) =>
      asStaff(pool, actor, 'tasks.manage', (client) =>
        setAttachment(client, { id: task, asset, name }),
      ),
  });
}) satisfies APIRoute;
