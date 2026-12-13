/**
 * The file of the export pack (docs/slices/P3-04.md; FIN-13), `GET`, behind `exports.money` held anywhere with
 * a recent sign-in: the season, the filters, the columns and the format the address names
 * (components/finance/closing/export.ts), in the reader's language, answered as an attachment stored by no
 * one. The rows are read under `money.view` and the export is recorded in the same transaction. A format that
 * is none is 400, a season out of reach 404; a refusal answers its status, anything else is logged by its
 * name and code and answered 500.
 */
import type { APIRoute } from 'astro';
import { LANGUAGE_COOKIE, resolveLocale } from '@platform/i18n';

import { exportAskOf, makeExport } from '../../../../components/finance/closing/export.ts';
import { refusalOf } from '../../../../components/finance/refusal.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/admin/money/export/file';

function bare(status: number): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The money export was reached without an actor');
  const ask = exportAskOf(context.url.searchParams);
  if (ask === undefined) return bare(400);
  const locale = resolveLocale({
    parameter: context.url.searchParams.get('lang'),
    cookie: context.cookies.get(LANGUAGE_COOKIE)?.value,
    acceptLanguage: context.request.headers.get('accept-language'),
  });
  try {
    const file = await makeExport(context.locals.services().pool, actor, ask, locale);
    if (file === undefined) return bare(404);
    return new Response(file.bytes, {
      status: 200,
      headers: {
        'Content-Type': file.contentType,
        'Content-Disposition': `attachment; filename="${file.name}"`,
        'Content-Length': String(file.bytes.byteLength),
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
