/**
 * The emails of delegations (docs/slices/P4-07.md, choice 7; ADM-01, 03 §4), under the system context
 * `reminders`, in the caller's transaction: `delegation_notices_due` of 0058_more_gaps.sql notes the
 * delegations that reached their end day, gives each notice not yet sent once per person of it who has a
 * verified address, and marks it sent. Each person gets the email of what happened, from their side: the
 * delegate `delegation.received` or `delegation.waiting`, the delegator `delegation.made` or
 * `delegation.pending`, both `delegation.ended`, each naming the other person.
 */
import type { Queryable } from '@platform/db/context';
import { isLocale, type Locale, MESSAGES, type MessageKey, translate } from '@platform/i18n';

import { sendTemplate, type SendSettings } from '../templates/render.ts';

/** The page a delegation's email leads to: the delegations of the control panel. */
export const DELEGATIONS_PATH = '/admin/delegations';
/** The page a waiting delegation's email leads to: the second sign-in step. */
export const SECOND_FACTOR_PATH = '/account/second-factor';

type Happened = 'made' | 'waiting' | 'ended';
type Side = 'delegate' | 'delegator';

/** The five emails of delegations in the template catalogue; they share their holes. */
export type DelegationKey =
  | 'delegation.received'
  | 'delegation.waiting'
  | 'delegation.made'
  | 'delegation.pending'
  | 'delegation.ended';

/** The key of the email each side gets of what happened. */
const KEYS: Readonly<Record<Happened, Readonly<Record<Side, DelegationKey>>>> = {
  made: { delegate: 'delegation.received', delegator: 'delegation.made' },
  waiting: { delegate: 'delegation.waiting', delegator: 'delegation.pending' },
  ended: { delegate: 'delegation.ended', delegator: 'delegation.ended' },
};

/** The email one side gets of what happened, or nothing for a value this code does not know. */
export function delegationKey(happened: string, side: string): DelegationKey | undefined {
  if (happened !== 'made' && happened !== 'waiting' && happened !== 'ended') return undefined;
  if (side !== 'delegate' && side !== 'delegator') return undefined;
  return KEYS[happened][side];
}

function isMessageKey(key: string): key is MessageKey {
  return Object.hasOwn(MESSAGES.en, key);
}

/** A name of the platform's languages, as seasons and regions hold theirs. */
type Names = Record<string, string> | null;

function nameIn(names: Names, locale: Locale): string | undefined {
  return names?.[locale] ?? names?.['en'];
}

/**
 * What is delegated, in `locale`: the role's name, or one permission of it named with its role. A role a
 * System Admin added has no message, and is named by its key.
 */
export function delegatedText(role: string, permission: string | null, locale: Locale): string {
  const roleKey = `roles.role.${role}`;
  const roleText = isMessageKey(roleKey) ? translate(locale, roleKey) : role;
  if (permission === null) return roleText;
  const permissionKey = `roles.permission.${permission}`;
  const permissionText = isMessageKey(permissionKey)
    ? translate(locale, permissionKey)
    : permission;
  return translate(locale, 'delegations.mail.permissionOf', {
    permission: permissionText,
    role: roleText,
  });
}

interface DueRow {
  notice: string;
  happened: string;
  side: string;
  given_name: string;
  locale: string;
  email: string;
  other_given_name: string;
  other_family_name: string;
  role: string;
  permission: string | null;
  scope_type: string;
  season_name: Names;
  region_name: Names;
}

/** What one run did: the notices handled and the emails queued. */
export interface Told {
  notices: number;
  emailed: number;
}

/** Emails what happened to the delegations since the last run, and gives how many notices and emails. */
export async function tellDelegations(client: Queryable, settings: SendSettings): Promise<Told> {
  const { rows } = (await client.query(
    `select notice::text as notice, happened, side, given_name, locale, email, other_given_name,
            other_family_name, role, permission, scope_type, season_name, region_name
       from delegation_notices_due()`,
  )) as { rows: DueRow[] };
  const notices = new Set<string>();
  let emailed = 0;
  for (const row of rows) {
    notices.add(row.notice);
    const key = delegationKey(row.happened, row.side);
    if (key === undefined) continue;
    const locale: Locale = isLocale(row.locale) ? row.locale : 'en';
    const scope =
      row.scope_type === 'season'
        ? nameIn(row.season_name, locale)
        : row.scope_type === 'region'
          ? nameIn(row.region_name, locale)
          : undefined;
    const path = key === 'delegation.waiting' ? SECOND_FACTOR_PATH : DELEGATIONS_PATH;
    await sendTemplate(
      client,
      {
        key,
        recipient: row.email,
        locale,
        values: {
          givenName: row.given_name,
          personName: `${row.other_given_name} ${row.other_family_name}`,
          role: delegatedText(row.role, row.permission, locale),
          scope: scope ?? settings.orgName,
        },
        action: { href: new URL(path, settings.appOrigin).href },
      },
      settings,
    );
    emailed += 1;
  }
  return { notices: notices.size, emailed };
}
