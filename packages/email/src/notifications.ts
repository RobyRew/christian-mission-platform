/**
 * A person's choice of the notices they receive (docs/slices/P1-14.md, decision 15): a row of
 * `notification_pref` per kind switched, and no row means on. Both functions run under the person's own
 * context (`ownContext`), on the client `withContext` gives: the table's policy lets a person read and
 * write their own rows and nobody else's, so a call for another person reads nothing and its write is
 * refused by the database. Every value is bound.
 */
import { normalId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';

import { EmailError } from './errors.ts';

/** The kinds of notice a person may switch off; the table's check holds the same list. */
export const NOTIFICATION_KINDS = ['application_digest', 'contact_alert'] as const;

export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export function isNotificationKind(value: unknown): value is NotificationKind {
  return typeof value === 'string' && (NOTIFICATION_KINDS as readonly string[]).includes(value);
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function personId(person: string): string {
  const id = normalId(person);
  if (id === undefined) throw new EmailError('invalid', 'person');
  return id;
}

/** Each kind of notice and whether the person receives it: a kind with no row reads as on. */
export async function notificationsOf(
  client: Queryable,
  person: string,
): Promise<Record<NotificationKind, boolean>> {
  const id = personId(person);
  const choices: Record<NotificationKind, boolean> = {
    application_digest: true,
    contact_alert: true,
  };
  const rows = rowsOf<{ kind: string; enabled: boolean }>(
    await client.query('select kind, enabled from notification_pref where person_id = $1', [id]),
  );
  for (const row of rows) {
    // A kind this code does not know names no notice it sends, and is left out.
    if (isNotificationKind(row.kind)) choices[row.kind] = row.enabled;
  }
  return choices;
}

/** Switches one kind of notice on or off for the person: one row, written or changed. */
export async function setNotification(
  client: Queryable,
  person: string,
  kind: NotificationKind,
  enabled: boolean,
): Promise<void> {
  const id = personId(person);
  if (!isNotificationKind(kind)) throw new EmailError('invalid', 'kind');
  if (typeof enabled !== 'boolean') throw new EmailError('invalid', 'enabled');
  await client.query(
    `insert into notification_pref (person_id, kind, enabled)
     values ($1, $2, $3)
     on conflict (person_id, kind) do update set enabled = excluded.enabled, updated_at = now()`,
    [id, kind, enabled],
  );
}
