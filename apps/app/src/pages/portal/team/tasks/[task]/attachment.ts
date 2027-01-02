/**
 * The file of a task in the portal (docs/slices/P3-05.md, choice 8). `GET`, behind the session guard: the file
 * of a task the person reads in their own context, a picture as its copy without the phone's data, as an attachment
 * stored by no one; 404 for none. `POST`,
 * behind `tasks.manage` in any place: a new file from a leader of the task's team, multipart with `file`, made
 * the task's under `tasks.manage`; the answer leads back to the task's page of changes
 * (components/tasks/attachment.ts).
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';
import { setAttachment } from '@platform/season/tasks/tasks';

import { receiveAttachment, serveAttachment } from '../../../../../components/tasks/attachment.ts';
import { loadOwnAttachment } from '../../../../../components/tasks/load.ts';
import { portalEditPath } from '../../../../../components/tasks/paths.ts';
import { asStaff } from '../../../../../staff.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/portal/team/tasks/[task]/attachment';

function notFound(): Response {
  return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = (async (context) => {
  const { session, person } = context.locals.access;
  if (session === undefined) throw new Error("A task's file was reached without a session");
  const task = normalId(context.params['task'] ?? '');
  if (task === undefined || person === undefined) return notFound();
  const { pool } = context.locals.services();
  return serveAttachment(() => loadOwnAttachment(pool, person, task), {
    route: ROUTE,
    requestId: context.locals.requestId,
  });
}) satisfies APIRoute;

export const POST = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error("A task's upload was reached without an actor");
  const task = normalId(context.params['task'] ?? '');
  if (task === undefined) return notFound();
  const { pool } = context.locals.services();
  return receiveAttachment(context, {
    route: ROUTE,
    person: actor.person,
    back: portalEditPath(task),
    attach: (asset, name) =>
      asStaff(pool, actor, 'tasks.manage', (client) =>
        setAttachment(client, { id: task, asset, name }),
      ),
  });
}) satisfies APIRoute;
