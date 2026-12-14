/**
 * The mail `role.activated` to the person who granted a role that waited for a second factor, or who made a
 * delegation that waited (docs/slices/P4-08.md, choice 1; P1-02 ruling 26), under the system context
 * `reminders`, in the caller's transaction: `role_activation_notices_due` of 0059_owed_notices.sql gives each
 * activation not yet told once, with the granter's verified address, and marks it sent. A granter without a
 * verified address, or suspended, gives no row: the notice is marked sent and nothing is queued.
 */
import type { Queryable } from '@platform/db/context';
import { isLocale, type Locale } from '@platform/i18n';

import { sendTemplate, type SendSettings } from '../templates/render.ts';
import { delegatedText } from './delegations.ts';

/** A name of the platform's languages, as seasons and regions hold theirs. */
type Names = Record<string, string> | null;

interface DueRow {
  notice: string;
  given_name: string;
  locale: string;
  email: string;
  person_given_name: string;
  person_family_name: string;
  role: string;
  permission: string | null;
  scope_type: string;
  season_name: Names;
  region_name: Names;
  team_name: string | null;
}

/** Where the role is held, in `locale`: a season's, a region's or a team's name, else the organisation's. */
export function activationScope(
  row: Pick<DueRow, 'scope_type' | 'season_name' | 'region_name' | 'team_name'>,
  locale: Locale,
  orgName: string,
): string {
  const names =
    row.scope_type === 'season'
      ? row.season_name
      : row.scope_type === 'region'
        ? row.region_name
        : null;
  const named = names?.[locale] ?? names?.['en'];
  if (named !== undefined) return named;
  if (row.scope_type === 'team' && row.team_name !== null) return row.team_name;
  return orgName;
}

/** Queues `role.activated` for each activation since the last run, and gives how many were queued. */
export async function tellActivations(client: Queryable, settings: SendSettings): Promise<number> {
  const { rows } = (await client.query(
    `select notice::text as notice, given_name, locale, email, person_given_name, person_family_name, role,
            permission, scope_type, season_name, region_name, team_name
       from role_activation_notices_due()`,
  )) as { rows: DueRow[] };
  let queued = 0;
  for (const row of rows) {
    const locale: Locale = isLocale(row.locale) ? row.locale : 'en';
    await sendTemplate(
      client,
      {
        key: 'role.activated',
        recipient: row.email,
        locale,
        values: {
          givenName: row.given_name,
          personName: `${row.person_given_name} ${row.person_family_name}`,
          role: delegatedText(row.role, row.permission, locale),
          scope: activationScope(row, locale, settings.orgName),
        },
      },
      settings,
    );
    queued += 1;
  }
  return queued;
}
