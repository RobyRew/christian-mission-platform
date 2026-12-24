/**
 * Suspending a person and lifting the suspension (docs/slices/P2-01.md, choice 3; ADM-03). Runs in a
 * context made for `system.manage`; the database holds the same rules for every role
 * (`person_directory_guard`, 0032_people.sql; `person_suspend`, 0080_loose_ends.sql).
 *
 * A suspended person has no person for their account (`person_of_account`), so every permission is refused
 * to them, and `claim_person` refuses them; the caller drops the account's sessions once the change is
 * committed, with the account's id this gives back. Of a suspended person who has no account, `claim_person`
 * refuses the record's address to an account that is new here; the pass of someone who applied with a code ends
 * with the suspension, and their next code is refused (docs/slices/P1-19.md, rules 6 and 7). Nobody suspends
 * themselves.
 */
import { recordChange } from '@platform/db/records';

import type { Client } from '../application.ts';
import { PeopleError, requireId } from './errors.ts';

/**
 * Suspends `person` (`suspended: true`) or lifts the suspension, acting as `actor`. Gives the account's id as
 * the change found it, none for a person without an account. Refused: `own`, `not_found`, `state` (already so).
 */
export async function setSuspension(
  client: Client,
  a: { person: string; actor: string; suspended: boolean },
): Promise<{ sub: string | null }> {
  const person = requireId(a.person);
  if (person === a.actor) throw new PeopleError('own');
  const { rows } = await client.query(
    `select suspended_at is not null as suspended from person where id = $1`,
    [person],
  );
  const [row] = rows as { suspended: boolean }[];
  if (row === undefined) throw new PeopleError('not_found');
  if (row.suspended === a.suspended) throw new PeopleError('state');

  const changed = await client.query(
    a.suspended
      ? `update person set suspended_at = now(), suspended_by = $2, updated_at = now()
          where id = $1 and suspended_at is null
         returning account_sub as sub`
      : `update person set suspended_at = null, suspended_by = null, updated_at = now()
          where id = $1 and suspended_at is not null and $2::uuid is not null
         returning account_sub as sub`,
    [person, a.actor],
  );
  const [after] = changed.rows as { sub: string | null }[];
  if (after === undefined) throw new PeopleError('state');
  await recordChange(client, {
    action: a.suspended ? 'person.suspend' : 'person.reinstate',
    entity: 'person',
    entityId: person,
    fields: ['suspended_at', 'suspended_by'],
  });
  return { sub: after.sub };
}
