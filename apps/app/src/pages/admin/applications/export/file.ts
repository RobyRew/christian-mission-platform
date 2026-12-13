/**
 * The file of an export (docs/slices/P1-13.md, decisions 21 to 25), `POST` only, behind `exports.people` in any
 * place with a recent sign-in, which the guard asks for (403 `recent-sign-in` without one, before anything
 * is read or recorded). In this order: the view of the address, read strictly, 400 for a parameter out of its
 * form, since an ignored filter would export more than was meant; ten exports in ten minutes for a person,
 * 429 with `Retry-After`; the form; the rows under `exports.people`, which records the export before it gives
 * one; the file, written in memory and answered as an attachment stored by no one.
 *
 * A view of more than 5,000 applications or 20 MiB of text, and a choice of columns that is none, are sent
 * back to the export's page with the view and `?error=` (`too_many`, `columns`), which says what to change.
 * The log line of an export has its format, its numbers of rows and columns and the request's id.
 */
import type { APIRoute } from 'astro';
import { isStaffError } from '@platform/apply/staff/errors';
import { strictViewOf } from '@platform/apply/staff/view';
import { createLogger } from '@platform/core/log';
import { LANGUAGE_COOKIE, resolveLocale, translator } from '@platform/i18n';

import {
  EXPORT_BUCKET,
  makeExport,
  parseExport,
} from '../../../../components/applications/actions.ts';
import { EXPORT_PATH, viewAddress } from '../../../../components/applications/paths.ts';
import { FieldFaults } from '../../../../components/staff/form.ts';
import { failureFields } from '../../../../database.ts';
import { FormRefusal, readForm, seeOther } from '../../../../staff.ts';
import { plainRefusal } from '../../../../upload.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/admin/applications/export/file';

const log = createLogger({ service: 'app' });

function bare(status: 400 | 413 | 415 | 500): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const POST = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The export was reached without an actor');
  const view = strictViewOf(context.url.searchParams);
  if (view === undefined) return bare(400);
  const taken = EXPORT_BUCKET.take(actor.person);
  if (!taken.allowed) return plainRefusal(429, taken.retryAfterSeconds);
  const locale = resolveLocale({
    parameter: context.url.searchParams.get('lang'),
    cookie: context.cookies.get(LANGUAGE_COOKIE)?.value,
    acceptLanguage: context.request.headers.get('accept-language'),
  });
  const back = (error: string): Response => {
    const path = viewAddress(EXPORT_PATH, view, context.url, { error });
    context.locals.seeOther = path;
    return seeOther(path);
  };

  try {
    const post = parseExport(await readForm(context.request));
    const { pool } = context.locals.services();
    const file = await makeExport(pool, actor, {
      view,
      post,
      locale,
      now: new Date(),
      sheetName: translator(locale)('panel.page.applications'),
    });
    log.info('applications exported', {
      route: ROUTE,
      requestId: context.locals.requestId,
      format: post.format,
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
    if (error instanceof FormRefusal) return bare(error.status);
    if (error instanceof FieldFaults) return back('columns');
    if (isStaffError(error, 'too_many')) return back('too_many');
    if (isStaffError(error, 'invalid')) return back('columns');
    log.error('applications export failed', {
      route: ROUTE,
      requestId: context.locals.requestId,
      ...failureFields(error),
    });
    return bare(500);
  }
}) satisfies APIRoute;
