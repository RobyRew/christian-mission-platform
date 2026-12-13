/**
 * The results of a survey as a file (docs/slices/P3-07.md; SUR-03), `GET`, behind `surveys.manage` held
 * anywhere with a recent sign-in: `?format=xlsx` (the default) or `csv`, in the reader's language, answered
 * as an attachment stored by no one. One row per person the survey was sent to; the cells are neutralised by
 * `packages/sheet`, and the export is recorded (choice 9). A format that is none is 400, a survey the
 * database does not give 404; a failure is logged by its name and code and answered 500.
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';
import { formatDate } from '@platform/forms/format';
import { LANGUAGE_COOKIE, resolveLocale, translator } from '@platform/i18n';
import { resultsSheet } from '@platform/season/surveys/results';
import { writeCsv } from '@platform/sheet/csv';
import { writeXlsx } from '@platform/sheet/xlsx';

import { asStaff } from '../../../../staff.ts';
import { refusalOf } from '../../../../components/surveys/refusal.ts';
import { respondentText } from '../../../../components/surveys/words.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/admin/surveys/[survey]/export';

function bare(status: number): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The survey file was reached without an actor');
  const id = normalId(context.params['survey'] ?? '');
  if (id === undefined) return bare(404);
  const asked = context.url.searchParams.get('format') ?? 'xlsx';
  if (asked !== 'xlsx' && asked !== 'csv') return bare(400);
  const locale = resolveLocale({
    parameter: context.url.searchParams.get('lang'),
    cookie: context.cookies.get(LANGUAGE_COOKIE)?.value,
    acceptLanguage: context.request.headers.get('accept-language'),
  });
  const t = translator(locale);
  try {
    const { survey, sheet } = await asStaff(
      context.locals.services().pool,
      actor,
      'surveys.manage',
      (client) =>
        resultsSheet(client, id, {
          locale,
          words: {
            sheet: t('survey.export.sheet'),
            familyName: t('survey.export.familyName'),
            givenName: t('survey.export.givenName'),
            team: t('survey.results.team'),
            stateHead: t('survey.list.state'),
            state: (state) => respondentText(t, state),
            sentAt: t('survey.response.sentAt'),
            day: (day) => t('survey.export.day', { day: formatDate(day, locale) }),
          },
        }),
    );
    const bytes = asked === 'xlsx' ? writeXlsx(sheet) : writeCsv(sheet, { separator: ',' });
    const name = `survey-${survey.seasonSlug}-${survey.id.slice(0, 8)}.${asked}`;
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
