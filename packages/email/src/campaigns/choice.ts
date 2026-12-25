/**
 * A person's choice of the two emails they may switch off themselves, whatever their roles: the campaigns
 * (docs/slices/P4-07.md, choice 6; COM-04, PUB-11), the `campaigns` row of `notification_pref` that an unsubscribe
 * link turns off too (`mail_unsubscribe_use` of 0039), and the reminders of what they still have to do for a season
 * (docs/slices/P1-22.md, section 6, item 2), the `trip_reminder` row, which `reminder_state` of 0086 reads before a
 * reminder is taken. No row means on. Everything runs in the person's own context, where the policy of
 * `notification_pref` gives a person their own rows alone. Raw SQL with bound values.
 */
import { normalId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';

import { EmailError } from '../errors.ts';

type OwnEmail = 'campaigns' | 'trip_reminder';

function personId(person: string): string {
  const id = normalId(person);
  if (id === undefined) throw new EmailError('invalid', 'person');
  return id;
}

async function isOn(client: Queryable, person: string, kind: OwnEmail): Promise<boolean> {
  const { rows } = (await client.query(
    `select enabled from notification_pref where person_id = $1 and kind = $2`,
    [personId(person), kind],
  )) as { rows: { enabled: boolean }[] };
  return rows[0]?.enabled ?? true;
}

/** One row, written or changed. */
async function set(
  client: Queryable,
  person: string,
  kind: OwnEmail,
  enabled: boolean,
): Promise<void> {
  if (typeof enabled !== 'boolean') throw new EmailError('invalid', 'enabled');
  await client.query(
    `insert into notification_pref (person_id, kind, enabled)
     values ($1, $2, $3)
     on conflict (person_id, kind) do update set enabled = excluded.enabled, updated_at = now()`,
    [personId(person), kind, enabled],
  );
}

/** Whether the person receives campaign emails: true without a row. */
export function campaignsOn(client: Queryable, person: string): Promise<boolean> {
  return isOn(client, person, 'campaigns');
}

/** Switches the person's campaign emails on or off. */
export function setCampaigns(client: Queryable, person: string, enabled: boolean): Promise<void> {
  return set(client, person, 'campaigns', enabled);
}

/** Whether the person receives the reminders of their own trip: true without a row. */
export function remindersOn(client: Queryable, person: string): Promise<boolean> {
  return isOn(client, person, 'trip_reminder');
}

/** Switches the reminders of the person's own trip on or off. */
export function setReminders(client: Queryable, person: string, enabled: boolean): Promise<void> {
  return set(client, person, 'trip_reminder', enabled);
}
