/**
 * `ops first-admin`: the instance step that makes the first System Admin of a production database, which the
 * seed never writes to, and the way back when the only one is gone (docs/slices/P1-20.md).
 *
 * The rows go in with the superuser's credentials, as the seed's do (P-55): no role of a service may write an
 * assignment nobody granted, and one that might would exist in production for good. The person, the
 * assignment, its audit entry and, with `--admin-gone`, the notices are written in one transaction, under
 * the lock every change of assignments takes (packages/db/src/roles.ts). The transaction acts for the
 * system `instance`: `ctx_system()` gives that name to a superuser's session alone (0075), and the database
 * writes it as the actor of the audit entry and the sender of the notices.
 *
 * The assignment is stored waiting, as any staff role given to an account without a second factor: it opens
 * nothing until the person has signed in and added one, on the page the command names.
 */
import { withDatabase } from '@platform/db/address';
import { type Client, withClient } from '@platform/db/client';
import { recordChange } from '@platform/db/records';
import { lock } from '@platform/db/roles';
import { environmentOf } from '@platform/db/seed';
import { SettingsError } from '@platform/core/settings';
import { tellInstanceAdmin } from '@platform/email/notices/instance';
import { readTemplateSettings, type TemplateSettings } from '@platform/email/settings';
import { charCount, normaliseText } from '@platform/forms/text';

import {
  ADMIN,
  type Env,
  HOST,
  markOf,
  MIGRATOR,
  Refusal,
  refuseElsewhere,
  required,
  requireAddress,
  SettingFault,
  targetOf,
} from './settings.ts';

/**
 * Why a System Admin is added beside the ones there are. A list and not a text: it becomes part of the audit
 * entry's action, and the audit trail holds no value anyone typed. `left` is also someone who died.
 */
export const GONE = ['left', 'lost_access', 'unreachable', 'wrong_account'] as const;
export type Gone = (typeof GONE)[number];

export interface FirstAdminArguments {
  account: string;
  givenName: string;
  familyName: string;
  gone?: Gone | undefined;
}

/** The provider's ids of accounts, as `app` reads them (apps/app/src/settings.ts). */
const ACCOUNT = /^[A-Za-z0-9_-]{1,128}$/;
/** The page of `app` that activates a role that waits (apps/app/src/routes.ts). */
export const SECOND_FACTOR_PATH = '/account/second-factor';
/** The longest name the table holds. */
const NAME_CHARACTERS = 100;

export function isGone(value: string): value is Gone {
  return GONE.some((reason) => reason === value);
}

/** The account's id and the two names in form, or the option at fault; none repeats what was typed. */
export function checkedArguments(
  given: FirstAdminArguments,
): FirstAdminArguments | { fault: string } {
  if (!ACCOUNT.test(given.account)) {
    return { fault: "--account takes the account's id at the sign-in service" };
  }
  const names: string[] = [];
  for (const [option, value] of [
    ['--given-name', given.givenName],
    ['--family-name', given.familyName],
  ] as const) {
    const read = normaliseText(value, false);
    if (!('text' in read) || read.text === '' || charCount(read.text) > NAME_CHARACTERS) {
      return { fault: `${option} takes a name of 1 to ${String(NAME_CHARACTERS)} characters` };
    }
    names.push(read.text);
  }
  const [givenName = '', familyName = ''] = names;
  return { account: given.account, givenName, familyName, gone: given.gone };
}

/** What the notices are written with, read before anything is sent; a fault names the settings. */
function noticeSettings(env: Env): TemplateSettings {
  try {
    return readTemplateSettings(env);
  } catch (error) {
    if (error instanceof SettingsError) {
      throw new SettingFault(`not set or out of form: ${error.settings.join(', ')}`);
    }
    throw error;
  }
}

/** The transaction acts for the instance: the two settings `ctx_live()` and `ctx_system()` read. */
async function actAsInstance(client: Client): Promise<void> {
  await client.query(
    `select set_config('platform.at', now()::text, true), set_config('platform.system', 'instance', true)`,
  );
}

/**
 * How the role is held: `active`, someone holds it; `waits`, everyone who has it waits for a second factor;
 * `past`, every assignment of it is revoked or ended; `never`, there was none.
 */
type Held = 'active' | 'waits' | 'past' | 'never';

/**
 * How the role is held, or a refusal. `--admin-gone` is taken when the role was held once, also when nothing
 * of it stands: the erasure of the only System Admin's data revokes their role, and whoever steps in then
 * often has a person already, which the plain command does not take.
 */
async function checkHolders(client: Client, gone: Gone | undefined): Promise<Held> {
  const { rows } = await client.query<{ held: Held }>(
    `select case
              when bool_or(stands and active) then 'active'
              when bool_or(stands) then 'waits'
              when count(*) > 0 then 'past'
              else 'never'
            end as held
       from (select active,
                    revoked_at is null and (ends_at is null or ends_at > now()) as stands
               from role_assignment
              where role = 'system_admin'
                and permission is null) as assignment`,
  );
  const [row] = rows;
  if (row === undefined) throw new Error('the database gave no row');
  const { held } = row;
  if (gone === undefined && held === 'active') {
    throw new Refusal(
      'there is a System Admin already: they grant the role in the panel; when they are gone, give --admin-gone',
    );
  }
  if (gone === undefined && held === 'waits') {
    throw new Refusal(
      'a System Admin waits for their second factor: they add it at sign-in; for a mistyped account, give --admin-gone wrong_account',
    );
  }
  if (gone !== undefined && held === 'never') {
    throw new Refusal(
      'nobody has ever held the role of System Admin: run it without --admin-gone, for an account that has no person',
    );
  }
  return held;
}

/**
 * The person the role goes to: a new one, or, with `--admin-gone` alone, the account's own when the names
 * given are theirs (choice 6). A name that differs says the account's id was mistyped.
 */
async function personFor(
  client: Client,
  given: FirstAdminArguments,
  held: Held,
): Promise<{ id: string; made: boolean }> {
  const found = await client.query<{
    id: string;
    same: boolean;
    suspended: boolean;
    holds: boolean;
  }>(
    `select p.id::text as id,
            lower(p.given_name) = lower($2) and lower(p.family_name) = lower($3) as same,
            p.suspended_at is not null as suspended,
            exists (
              select from role_assignment a
               where a.person_id = p.id
                 and a.role = 'system_admin'
                 and a.permission is null
                 and a.revoked_at is null
                 and (a.ends_at is null or a.ends_at > now())
            ) as holds
       from person p
      where p.account_sub = $1`,
    [given.account, given.givenName, given.familyName],
  );
  const [person] = found.rows;
  if (person !== undefined) {
    if (given.gone === undefined) {
      throw new Refusal(
        held === 'past'
          ? 'the account has a person already: to give them the role, give --admin-gone and their names as People shows them'
          : 'the account has a person already',
      );
    }
    if (!person.same) throw new Refusal('the account has a person of another name');
    if (person.suspended) throw new Refusal("the account's person is suspended");
    if (person.holds) throw new Refusal("the account's person holds the role, or waits for it");
    return { id: person.id, made: false };
  }
  const made = await client.query<{ id: string }>(
    `insert into person (given_name, family_name, source, account_sub)
     values ($1, $2, 'staff', $3)
     returning id::text as id`,
    [given.givenName, given.familyName, given.account],
  );
  const [row] = made.rows;
  if (row === undefined) throw new Error('the insert of the person gave no row');
  return { id: row.id, made: true };
}

/** Writes the assignment, waiting for the second factor, and its audit entry. */
async function giveRole(
  client: Client,
  person: { id: string; made: boolean },
  gone: Gone | undefined,
): Promise<void> {
  const reason =
    gone === undefined
      ? 'Given on the server: the first System Admin'
      : `Given on the server; the System Admin there was: ${gone}`;
  const { rows } = await client.query<{ id: string }>(
    `insert into role_assignment (person_id, role, scope_type, reason, active)
     values ($1, 'system_admin', 'org', $2, false)
     returning id::text as id`,
    [person.id, reason],
  );
  const [assignment] = rows;
  if (assignment === undefined) throw new Error('the insert of the assignment gave no row');
  await recordChange(client, {
    action:
      gone === undefined
        ? 'role_assignment.grant.first_admin'
        : `role_assignment.grant.admin_${gone}`,
    entity: 'role_assignment',
    entityId: assignment.id,
    fields: [
      ...(person.made ? ['given_name', 'family_name', 'source', 'account_sub'] : []),
      'person_id',
      'role',
      'scope_type',
      'reason',
      'active',
    ],
  });
}

export async function firstAdminCommand(
  env: Env,
  given: FirstAdminArguments,
  write: (line: string) => void,
): Promise<void> {
  const settings = required(env, [ADMIN, MIGRATOR, HOST] as const);
  const mark = markOf(env);
  requireAddress(ADMIN, settings[ADMIN]);
  requireAddress(MIGRATOR, settings[MIGRATOR]);
  const notices = given.gone === undefined ? undefined : noticeSettings(env);
  const target = targetOf(settings[HOST], settings[ADMIN], settings[MIGRATOR]);
  refuseElsewhere(ADMIN, settings[ADMIN], target, { database: false });
  refuseElsewhere(MIGRATOR, settings[MIGRATOR], target, { database: true });
  const inside = withDatabase(settings[ADMIN], target.database);
  refuseElsewhere(ADMIN, inside, target, { database: true });
  if (mark !== null) {
    throw new Refusal('this step is for production: the people of staging come from the seed');
  }

  const { queued, held } = await withClient(inside, async (client) => {
    // The mark of the database itself, whatever the setting says of it.
    if ((await environmentOf(client)) !== undefined) {
      throw new Refusal('the database carries the mark of another environment than production');
    }
    await client.query('begin');
    await actAsInstance(client);
    await lock(client);
    const held = await checkHolders(client, given.gone);
    const person = await personFor(client, given, held);
    await giveRole(client, person, given.gone);
    const queued =
      notices === undefined ? undefined : await tellInstanceAdmin(client, person.id, notices);
    await client.query('commit');
    return { queued, held };
  });
  // The page is named because `/admin` does not lead there: to a role that waits it answers `forbidden`.
  write(
    `first-admin done: the role waits until its person signs in and adds a second factor at ${SECOND_FACTOR_PATH}`,
  );
  if (queued === undefined) return;
  write(
    queued === 0
      ? 'no other System Admin or Director has an address: nobody was told, so tell them yourself'
      : `${String(queued)} notices queued to the other System Admins and Directors`,
  );
  if (held !== 'past') {
    write('next: the new System Admin revokes, under Roles, the assignment that should not stay');
  }
}
