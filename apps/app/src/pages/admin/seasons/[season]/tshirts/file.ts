/**
 * The file of a season's T-shirt order (docs/slices/P2-04.md; TEA-07), `GET`, behind `teams.read` for the
 * season the address names: `?format=xlsx` (the default) or `csv`, in the reader's language, answered as an
 * attachment stored by no one. Counts name nobody, so the file asks no recent sign-in and records no read
 * (the slice's choice 7). A format that is none is 400; a failure is logged by its name
 * and code and answered 500.
 */
import type { APIRoute } from 'astro';
import type { ChildSize, TshirtSize } from '@platform/apply/options';
import { orderSheet } from '@platform/apply/trip/tshirts';
import { normalId } from '@platform/core/access/scopes';
import { LANGUAGE_COOKIE, resolveLocale, translator } from '@platform/i18n';
import { writeCsv } from '@platform/sheet/csv';
import { writeXlsx } from '@platform/sheet/xlsx';

import { loadTshirtsPage } from '../../../../../components/trip/load.ts';
import { refusalOf } from '../../../../../components/trip/refusal.ts';
import { fitText, sizeText } from '../../../../../components/trip/words.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/admin/seasons/[season]/tshirts/file';

function bare(status: number): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The T-shirt file was reached without an actor');
  const season = normalId(context.params['season'] ?? '');
  if (season === undefined) return bare(404);
  const asked = context.url.searchParams.get('format') ?? 'xlsx';
  if (asked !== 'xlsx' && asked !== 'csv') return bare(400);
  const locale = resolveLocale({
    parameter: context.url.searchParams.get('lang'),
    cookie: context.cookies.get(LANGUAGE_COOKIE)?.value,
    acceptLanguage: context.request.headers.get('accept-language'),
  });
  const t = translator(locale);
  try {
    const page = await loadTshirtsPage(context.locals.services().pool, actor, season);
    const sheet = orderSheet(page.order, {
      sheet: t('trip.tshirts.sheet'),
      size: t('trip.tshirts.size'),
      sizeName: (size: TshirtSize | ChildSize) => sizeText(t, size),
      fit: { fitted: fitText(t, 'fitted'), straight: fitText(t, 'straight') },
      noFit: t('trip.tshirts.noFit'),
      noSize: t('trip.tshirts.noSize'),
      total: t('trip.tshirts.total'),
      children: t('trip.tshirts.children'),
    });
    const bytes = asked === 'xlsx' ? writeXlsx(sheet) : writeCsv(sheet, { separator: ',' });
    const name = `tshirts-${page.season.slug}.${asked}`;
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type':
          asked === 'xlsx'
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${name}"`,
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    // A refusal answers its status; anything else is logged there by its name and code and answered 500.
    return bare(refusalOf(error, { requestId: context.locals.requestId, page: ROUTE }).status);
  }
}) satisfies APIRoute;
