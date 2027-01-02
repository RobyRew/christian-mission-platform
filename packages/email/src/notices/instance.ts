/**
 * The mail `role.instance` to every other System Admin and every Director with a verified address, when the
 * server's own command gave someone the role of System Admin beside those there are (`ops first-admin
 * --admin-gone`; docs/slices/P1-20.md). Nobody of the panel granted that role, so nobody would otherwise
 * hear of it.
 *
 * It runs in the transaction of the grant, on the superuser's connection of the command: the notices are
 * queued with the role or neither is there. A suspended person, and a role that waits or has ended, are
 * passed over.
 */
import type { Queryable } from '@platform/db/context';
import { isLocale, type Locale } from '@platform/i18n';

import { sendTemplate, type SendSettings } from '../templates/render.ts';

/** The audit trail of the panel, where the entry says why; both roles may read it. */
const AUDIT_PATH = '/settings/history';

interface ReaderRow {
  given_name: string;
  locale: string;
  email: string;
}

/** Queues the notice about the person `person`, and gives how many were queued. */
export async function tellInstanceAdmin(
  client: Queryable,
  person: string,
  settings: SendSettings,
): Promise<number> {
  const named = (await client.query('select given_name, family_name from person where id = $1', [
    person,
  ])) as { rows: { given_name: string; family_name: string }[] };
  const [admin] = named.rows;
  if (admin === undefined) throw new TypeError('The person of the notice could not be read');
  const { rows } = (await client.query(
    `select p.given_name, p.locale, c.email
       from person p
       join person_contact c on c.person_id = p.id and c.verified_at is not null
      where p.id <> $1
        and p.suspended_at is null
        and exists (
          select from role_assignment a
           where a.person_id = p.id
             and a.role in ('system_admin', 'director')
             and a.permission is null
             and a.active
             and a.revoked_at is null
             and a.starts_at <= now()
             and (a.ends_at is null or a.ends_at > now())
        )
      order by p.id`,
    [person],
  )) as { rows: ReaderRow[] };
  for (const row of rows) {
    const locale: Locale = isLocale(row.locale) ? row.locale : 'en';
    await sendTemplate(
      client,
      {
        key: 'role.instance',
        recipient: row.email,
        locale,
        values: {
          givenName: row.given_name,
          personName: `${admin.given_name} ${admin.family_name}`,
          organisation: settings.orgName,
        },
        action: { href: new URL(AUDIT_PATH, settings.appOrigin).href },
      },
      settings,
    );
  }
  return rows.length;
}
