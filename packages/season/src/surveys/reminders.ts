/**
 * The automatic reminders of surveys (docs/slices/P4-06.md, part 5 and choice 7; SUR-02), under the system
 * context `reminders`, in the caller's transaction: `survey_reminders_due` of 0057_season_erasure.sql picks
 * each open survey that is due (seven days after it opened or was last reminded, and once more when two days
 * remain before its closing day, never within 20 hours of another), marks it and its people reminded, and
 * gives those to email; each gets `survey.reminder`, as the press of P3-07 sends it, with its button to the
 * survey's page in the portal.
 */
import type { Queryable } from '@platform/db/context';
import { sendTemplate, type SendSettings } from '@platform/email/templates/render';
import { formatDate } from '@platform/forms/format';
import { isLocale, type Locale } from '@platform/i18n';

/** The address of a survey in the portal, as the app's `ownSurveyPath` writes it. */
export function surveyHref(appOrigin: string, survey: string): string {
  return new URL(`/surveys/${encodeURIComponent(survey)}`, appOrigin).href;
}

interface DueRow {
  survey: string;
  season: string;
  title: Record<string, string>;
  closes_on: string;
  season_name: Record<string, string>;
  season_slug: string;
  given_name: string;
  locale: string;
  email: string;
}

/** What one run did: the surveys reminded and the emails queued. */
export interface Reminded {
  surveys: number;
  emailed: number;
}

/** Reminds the surveys that are due, and gives how many surveys and emails. */
export async function remindDueSurveys(
  client: Queryable,
  settings: SendSettings,
): Promise<Reminded> {
  const { rows } = (await client.query(
    `select survey::text as survey, season::text as season, title, closes_on::text as closes_on,
            season_name, season_slug, given_name, locale, email
       from survey_reminders_due()`,
  )) as { rows: DueRow[] };
  const surveys = new Set<string>();
  for (const row of rows) {
    surveys.add(row.survey);
    const locale: Locale = isLocale(row.locale) ? row.locale : 'en';
    await sendTemplate(
      client,
      {
        key: 'survey.reminder',
        recipient: row.email,
        locale,
        seasonId: row.season,
        values: {
          givenName: row.given_name,
          survey: row.title[locale] ?? row.title['en'] ?? '',
          due: formatDate(row.closes_on, locale),
          season: row.season_name[locale] ?? row.season_name['en'] ?? row.season_slug,
          organisation: settings.orgName,
        },
        action: { href: surveyHref(settings.appOrigin, row.survey) },
      },
      settings,
    );
  }
  return { surveys: surveys.size, emailed: rows.length };
}
