/**
 * The emails of the teams that were opened (docs/slices/P1-24.md, section 5), under the system context
 * `team-opening`, in the caller's transaction. `team_openings_tell` of 0089_team_opening.sql decides who is told,
 * marks them, writes their notices and gives one row for each, in an order that chance makes: thirty seconds after an
 * opening, a place or a move, and nobody while an evening on the big screen lasts.
 *
 * In a season with the secret a row holds neither the team nor the function, and the email is `team.ready`. In a
 * season without one it is `team.assignment_published`, which names both; the database refuses that key for any other
 * season.
 *
 * A name or an address no email takes keeps back that person's email and nobody else's: the one transaction would
 * otherwise be undone at every run, and the whole season would hear nothing. Any other failure does undo it, for the
 * next run to try again.
 */
import type { Queryable } from '@platform/db/context';
import { isLocale, type Locale, MESSAGES, type MessageKey, translate } from '@platform/i18n';

import { EmailError } from '../errors.ts';
import { sendTemplate, type SendSettings } from '../templates/render.ts';

/** The page of one's own team, where it is opened. */
export const TEAM_PATH = '/portal/team';

interface ToldRow {
  season_slug: string;
  season_name: Record<string, string>;
  given_name: string;
  locale: string;
  email: string | null;
  placed: boolean;
  team_name: string | null;
  function: string | null;
}

/**
 * What one run did: the people told, the emails queued among them, those no email takes, and the people told of what
 * had waited for their team (`team_waiting_notices` of 0090): a notice on their page, and no email.
 */
export interface OpeningsTold {
  told: number;
  emailed: number;
  refused: number;
  waited: number;
}

/** Whether an email was refused for what is this person's own, before anything of it was written. */
function refusedForThem(error: unknown): boolean {
  return (
    error instanceof EmailError &&
    error.code === 'invalid' &&
    (error.field === 'givenName' || error.field === 'recipient')
  );
}

function functionText(locale: Locale, value: string): string {
  const key = `teams.function.${value}`;
  return Object.hasOwn(MESSAGES.en, key) ? translate(locale, key as MessageKey) : value;
}

/** Tells everybody whose team was opened since the last run, and gives how many. */
export async function tellOpenings(
  client: Queryable,
  settings: SendSettings,
): Promise<OpeningsTold> {
  const { rows } = (await client.query(
    `select season_slug, season_name, given_name, locale, email, placed, team_name, function
       from team_openings_tell()`,
  )) as { rows: ToldRow[] };
  const action = { href: new URL(TEAM_PATH, settings.appOrigin).href };
  let emailed = 0;
  let refused = 0;
  for (const row of rows) {
    if (row.email === null) continue;
    const locale: Locale = isLocale(row.locale) ? row.locale : 'en';
    const about = { recipient: row.email, locale, action };
    const values = {
      givenName: row.given_name,
      season: row.season_name[locale] ?? row.season_name['en'] ?? row.season_slug,
      organisation: settings.orgName,
    };
    try {
      if (row.placed && row.team_name !== null && row.function !== null) {
        await sendTemplate(
          client,
          {
            ...about,
            key: 'team.assignment_published',
            values: {
              ...values,
              team: row.team_name,
              function: functionText(locale, row.function),
            },
          },
          settings,
        );
      } else {
        await sendTemplate(client, { ...about, key: 'team.ready', values }, settings);
      }
      emailed += 1;
    } catch (error) {
      if (!refusedForThem(error)) throw error;
      refused += 1;
    }
  }
  const waiting = (await client.query('select team_waiting_notices() as waited')) as {
    rows: { waited: number }[];
  };
  return { told: rows.length, emailed, refused, waited: waiting.rows[0]?.waited ?? 0 };
}
