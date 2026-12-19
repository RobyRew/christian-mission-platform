/**
 * The file of the export pack (docs/slices/P3-04.md; FIN-13), `GET`, behind `exports.money` held anywhere with
 * a recent sign-in: the season, the filters, the columns and the format the address names
 * (components/finance/closing/export.ts), in the reader's language, answered as an attachment stored by no
 * one. The season is one the reader reaches under `exports.money`; the rows are read under `money.view` and
 * the export is recorded in the same transaction. A format that is none is 400, a season asked out of the
 * reach of `exports.money` 404 (it was answered with another season's file before, hardening review H2,
 * P3-04.3); a refusal answers its status, anything else is logged by its name and code and answered 500. The photographs are a pack the worker makes (docs/slices/P4-09.md): an
 * address of `format=zip` leads to the packs, with the same scope, where one is asked.
 */
import type { APIRoute } from 'astro';
import { LANGUAGE_COOKIE, resolveLocale } from '@platform/i18n';

import {
  exportAskOf,
  isFileAsk,
  makeExport,
} from '../../../../components/finance/closing/export.ts';
import { PACKS_PATH } from '../../../../components/finance/closing/paths.ts';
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
  if (!isFileAsk(ask)) {
    const packs = new URL(PACKS_PATH, context.url);
    packs.search = context.url.search;
    return new Response(null, {
      status: 303,
      headers: { Location: `${packs.pathname}${packs.search}`, 'Cache-Control': 'no-store' },
    });
  }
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
