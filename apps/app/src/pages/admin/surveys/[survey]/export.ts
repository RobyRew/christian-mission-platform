/**
 * The results of a survey as a file (docs/slices/P3-07.md; SUR-03), `GET`, behind `surveys.manage` held
 * anywhere with a recent sign-in: `?format=xlsx` (the default) or `csv`, in the reader's language, answered
 * as an attachment stored by no one. One row per person the survey was sent to, of the team the results page
 * showed: `?team=` (an id of a team of the survey, or `none`) as the page reads it, every team without one or
 * with a team the survey does not have. The file's name ends with the team's id when it holds one team. The
 * cells are neutralised by `packages/sheet`, and the export is recorded with its team (choice 9). A format
 * that is none is 400, a survey the database does not give 404; a failure is logged by its name and code and
 * answered 500.
 *
 * docs/hardening.md, review H4, P3-07.4: the route read no `?team=`, so the download of a page narrowed to one
 * team held the named answers and notes of every team. The results page now passes its team, and the route
 * passes it to `resultsSheet`.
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
  const askedTeam = context.url.searchParams.get('team');
  const team = askedTeam === 'none' ? 'none' : (normalId(askedTeam ?? '') ?? null);
  try {
    const {
      survey,
      sheet,
      team: held,
    } = await asStaff(context.locals.services().pool, actor, 'surveys.manage', (client) =>
      resultsSheet(client, id, {
        locale,
        team,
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
    const part = held === null ? '' : `-${held.slice(0, 8)}`;
    const name = `survey-${survey.seasonSlug}-${survey.id.slice(0, 8)}${part}.${asked}`;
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
