/**
 * What the rows of Settings say at their end (docs/slices/P1-23.md, sections 4 and 5): how many there are of what a
 * section holds, or what waits in it. A section without a value has none here, and its row says its name alone.
 *
 * Each is read under the permission of its own page, in a transaction of its own, and only for a section that opens to
 * the person. One that cannot be read is logged and left out: the row still leads to its section.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { PermissionKey } from '@platform/core/access/catalogue';
import type { Queryable } from '@platform/db/context';
import { type Locale, plural, type Translate } from '@platform/i18n';

import type { SettingsSection } from '../../panel/nav.ts';
import { asStaff } from '../../staff.ts';
import { failure } from '../staff/refusal.ts';

interface ValueOf {
  permission: PermissionKey;
  /** One row with one number, `count`. */
  sql: string;
  /** The message its number is said with, in the three forms of a plural. */
  words: string;
  /** Said only when there is one: what waits. */
  waits?: true;
}

const VALUES: Readonly<Partial<Record<SettingsSection, ValueOf>>> = {
  // Whoever is always in the office: a role of the organisation or of a region, given to the person themselves.
  access: {
    permission: 'roles.assign',
    sql: `select count(distinct a.person_id)::integer as count from role_assignment a
           where a.scope_type in ('org', 'region') and a.revoked_at is null and a.delegated_from is null
             and (a.ends_at is null or a.ends_at > now())`,
    words: 'settings.value.people',
  },
  places: {
    permission: 'teams.manage',
    sql: `select count(*)::integer as count from location where not archived`,
    words: 'settings.value.places',
  },
  churches: {
    permission: 'seasons.manage',
    sql: `select count(*)::integer as count from church`,
    words: 'settings.value.churches',
  },
  contact: {
    permission: 'inbox.manage',
    sql: `select count(*)::integer as count from contact_route`,
    words: 'settings.value.subjects',
  },
  data: {
    permission: 'exports.people',
    sql: `select count(*)::integer as count from data_request where state = 'open'`,
    words: 'settings.value.requests',
    waits: true,
  },
};

/** The values of `sections`, in the words of the page's language. */
export async function settingsValues(
  locals: App.Locals,
  actor: Actor,
  sections: readonly SettingsSection[],
  { locale, t }: { locale: Locale; t: Translate },
): Promise<ReadonlyMap<SettingsSection, string>> {
  const values = new Map<SettingsSection, string>();
  for (const section of sections) {
    const value = VALUES[section];
    if (value === undefined) continue;
    try {
      const count = await asStaff(locals.services().pool, actor, value.permission, (client) =>
        countOf(client, value.sql),
      );
      if (value.waits === true && count === 0) continue;
      values.set(
        section,
        t(plural(locale, value.words, count), {
          count: new Intl.NumberFormat(locale).format(count),
        }),
      );
    } catch (error) {
      failure(error, 'value of a section not read', {
        requestId: locals.requestId,
        page: `settings.${section}`,
      });
    }
  }
  return values;
}

async function countOf(client: Queryable, sql: string): Promise<number> {
  const { rows } = (await client.query(sql)) as { rows: { count: number }[] };
  const [row] = rows;
  if (row === undefined) throw new TypeError('A count gave no row');
  return row.count;
}
