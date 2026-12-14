/**
 * A person's choice of campaign emails (docs/slices/P4-07.md, choice 6; COM-04, PUB-11): the `campaigns` row
 * of `notification_pref` that an unsubscribe link turns off (`mail_unsubscribe_use` of 0039) and the person's
 * own switch turns back on. No row means on. Both run in the person's own context, where the policy of
 * `notification_pref` gives a person their own rows alone. Raw SQL with bound values.
 */
import { normalId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';

import { EmailError } from '../errors.ts';

function personId(person: string): string {
  const id = normalId(person);
  if (id === undefined) throw new EmailError('invalid', 'person');
  return id;
}

/** Whether the person receives campaign emails: true without a row. */
export async function campaignsOn(client: Queryable, person: string): Promise<boolean> {
  const { rows } = (await client.query(
    `select enabled from notification_pref where person_id = $1 and kind = 'campaigns'`,
    [personId(person)],
  )) as { rows: { enabled: boolean }[] };
  return rows[0]?.enabled ?? true;
}

/** Switches the person's campaign emails on or off: one row, written or changed. */
export async function setCampaigns(
  client: Queryable,
  person: string,
  enabled: boolean,
): Promise<void> {
  if (typeof enabled !== 'boolean') throw new EmailError('invalid', 'enabled');
  await client.query(
    `insert into notification_pref (person_id, kind, enabled)
     values ($1, 'campaigns', $2)
     on conflict (person_id, kind) do update set enabled = excluded.enabled, updated_at = now()`,
    [personId(person), enabled],
  );
}
