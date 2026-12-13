/**
 * Suspending an account and lifting the suspension (docs/slices/P2-01.md, choice 3; ADM-03). Runs in a
 * context made for `system.manage`; the database holds the same rules for every role
 * (`person_directory_guard`, `person_suspend`, 0032_people.sql).
 *
 * A suspended person has no person for their account (`person_of_account`), so every permission is refused
 * to them, and `claim_person` refuses them; the caller drops the account's sessions once the change is
 * committed, with the account's id this gives back. Nobody suspends their own account.
 */
import { recordChange } from '@platform/db/records';

import type { Client } from '../application.ts';
import { PeopleError, requireId } from './errors.ts';

/**
 * Suspends the account of `person` (`suspended: true`) or lifts its suspension, acting as `actor`. Gives the
 * account's id. Refused: `own`, `not_found`, `account` (no account), `state` (already so).
 */
export async function setSuspension(
  client: Client,
  a: { person: string; actor: string; suspended: boolean },
): Promise<{ sub: string }> {
  const person = requireId(a.person);
  if (person === a.actor) throw new PeopleError('own');
  const { rows } = await client.query(
    `select account_sub as sub, suspended_at is not null as suspended from person where id = $1`,
    [person],
  );
  const [row] = rows as { sub: string | null; suspended: boolean }[];
  if (row === undefined) throw new PeopleError('not_found');
  if (row.sub === null) throw new PeopleError('account');
  if (row.suspended === a.suspended) throw new PeopleError('state');

  const changed = await client.query(
    a.suspended
      ? `update person set suspended_at = now(), suspended_by = $2, updated_at = now()
          where id = $1 and suspended_at is null`
      : `update person set suspended_at = null, suspended_by = null, updated_at = now()
          where id = $1 and suspended_at is not null and $2::uuid is not null`,
    [person, a.actor],
  );
  if (changed.rowCount !== 1) throw new PeopleError('state');
  await recordChange(client, {
    action: a.suspended ? 'person.suspend' : 'person.reinstate',
    entity: 'person',
    entityId: person,
    fields: ['suspended_at', 'suspended_by'],
  });
  return { sub: row.sub };
}
