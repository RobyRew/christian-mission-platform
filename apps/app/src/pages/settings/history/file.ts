/**
 * The file of the history as its address narrows it (docs/slices/P1-22.md, 3.9), `GET` only, behind `exports.people` for
 * the organisation with a recent sign-in, as every file with people in it is (docs/plan/04-security-privacy.md §7), and
 * for whoever may read the history: `audit.read` is asked here, since a route has one permission. Counted with the other
 * exports of a person: ten in ten minutes, then 429 with `Retry-After`.
 *
 * The export is recorded before a row is given; the file is written in memory and stored by no one. A filter out of form
 * leads back to the page, which says so.
 */
import { createLogger } from '@platform/core/log';
import { ORGANISATION } from '@platform/core/access/scopes';
import { ReportError } from '@platform/db/reports/errors';
import { translator } from '@platform/i18n';
import type { APIRoute } from 'astro';

import { EXPORT_BUCKET } from '../../../components/applications/actions.ts';
import { mayUse } from '../../../components/applications/load.ts';
import { makeHistoryFile } from '../../../components/audit/file.ts';
import { HISTORY_FILE_PATH, HISTORY_PATH } from '../../../components/audit/paths.ts';
import { failureFields } from '../../../database.ts';
import { seeOther, staffLocale } from '../../../staff.ts';
import { plainRefusal } from '../../../upload.ts';

export const prerender = false;

const log = createLogger({ service: 'app' });

function bare(status: number): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = (async (context) => {
  const { locals, url } = context;
  const { actor } = locals.access;
  if (actor === undefined) throw new Error('The file of the history was reached without an actor');
  if (!mayUse(actor, 'audit.read', ORGANISATION)) return bare(403);
  const taken = EXPORT_BUCKET.take(actor.person);
  if (!taken.allowed) return plainRefusal(429, taken.retryAfterSeconds);
  const locale = staffLocale(context);
  try {
    const file = await makeHistoryFile(locals.services().pool, actor, {
      url,
      locale,
      t: translator(locale),
      now: new Date(),
    });
    log.info('history exported', {
      route: HISTORY_FILE_PATH,
      requestId: locals.requestId,
      rows: file.rows,
      columns: file.columns,
    });
    return new Response(file.bytes, {
      status: 200,
      headers: {
        'Content-Type': file.contentType,
        'Content-Disposition': `attachment; filename="${file.name}"`,
        'Content-Length': String(file.bytes.byteLength),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    if (error instanceof ReportError) {
      const path = `${HISTORY_PATH}${url.search}`;
      locals.seeOther = path;
      return seeOther(path);
    }
    log.error('history export failed', {
      route: HISTORY_FILE_PATH,
      requestId: locals.requestId,
      ...failureFields(error),
    });
    return bare(500);
  }
}) satisfies APIRoute;
