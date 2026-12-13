/**
 * Who receives a notice (docs/slices/P1-14.md, decisions 17, 19 and 23): the daily digest of a season's
 * applications, and the alert of new messages in the contact inbox.
 *
 * Both functions run inside the caller's `withContext`, under the system context `digest` or
 * `contact-alert`, and read only what those contexts are given: `role_assignment`, the `person` row of
 * whoever holds an assignment, `person_contact` and `notification_pref` (and, through `readActor`, the
 * roles and what they give). The candidates are the persons with an assignment that holds now; each one's
 * actor is read on the same connection and asked `authorize`; then a person who switched the kind off, or
 * who has no verified address, is dropped. Under any other context they return no one, without reading a
 * table. Every value is bound.
 */
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import { normalId, ORGANISATION, type Target } from '@platform/core/access/scopes';
import { readActor } from '@platform/db/actor';
import type { Queryable } from '@platform/db/context';
import { BASE_LOCALE, isLocale, type Locale } from '@platform/i18n';

import type { NotificationKind } from '../notifications.ts';

/** A person a notice goes to, with what the message is written from. */
export interface Recipient {
  person: string;
  /** The person's verified address. */
  address: string;
  locale: Locale;
  givenName: string;
}

/** The two contexts whose policies admit what these functions read. */
const NOTICE_CONTEXTS: readonly string[] = ['digest', 'contact-alert'];

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** Whether the transaction runs under one of the two notice contexts. */
async function underNoticeContext(client: Queryable): Promise<boolean> {
  const [row] = rowsOf<{ system: string | null }>(
    await client.query('select public.ctx_system() as system'),
  );
  return row?.system !== null && row?.system !== undefined && NOTICE_CONTEXTS.includes(row.system);
}

/**
 * The persons with an assignment that holds now (active, not revoked, begun and not ended), narrowed to
 * one role or one person. `readActor` applies the same rules; this list only says whose actor to read.
 */
async function candidates(
  client: Queryable,
  narrow: { role: string } | { person: string } | undefined,
): Promise<string[]> {
  const current = `a.active and a.revoked_at is null and a.starts_at <= now()
    and (a.ends_at is null or a.ends_at > now())`;
  let rows: { person: string }[];
  if (narrow === undefined) {
    rows = rowsOf(
      await client.query(
        `select distinct a.person_id::text as person from role_assignment a
         where ${current} order by person`,
      ),
    );
  } else if ('role' in narrow) {
    rows = rowsOf(
      await client.query(
        `select distinct a.person_id::text as person from role_assignment a
         where ${current} and a.role = $1 order by person`,
        [narrow.role],
      ),
    );
  } else {
    rows = rowsOf(
      await client.query(
        `select distinct a.person_id::text as person from role_assignment a
         where ${current} and a.person_id = $1 order by person`,
        [narrow.person],
      ),
    );
  }
  return rows.map((row) => row.person);
}

/**
 * Of the persons `allowed`, those with a verified address who have not switched `kind` off, nor, for a
 * season's digest, that season's (docs/slices/P2-11.md, choice 12).
 */
async function reachable(
  client: Queryable,
  allowed: readonly string[],
  kind: NotificationKind,
  season: string | null = null,
): Promise<Recipient[]> {
  if (allowed.length === 0) return [];
  const rows = rowsOf<{ person: string; address: string; locale: string; given_name: string }>(
    await client.query(
      `select p.id::text as person, c.email as address, p.locale, p.given_name
       from person p
       join person_contact c on c.person_id = p.id and c.verified_at is not null
       where p.id = any($1::uuid[])
         and not exists (
           select from notification_pref n
            where n.person_id = p.id and n.kind = $2 and not n.enabled
         )
         and not exists (
           select from notification_season_pref s
            where s.person_id = p.id and s.kind = $2 and s.season_id = $3::uuid and not s.enabled
         )
       order by p.id`,
      [allowed, kind, season],
    ),
  );
  return rows.map((row) => ({
    person: row.person,
    address: row.address,
    // `person.locale` defaults to the base language; a value outside the list is read as it too.
    locale: isLocale(row.locale) ? row.locale : BASE_LOCALE,
    givenName: row.given_name,
  }));
}

/** Of the candidates, those whose actor (read with a second factor, as for a job) passes `decide`. */
async function allowedOf(
  client: Queryable,
  persons: readonly string[],
  decide: (actor: Actor) => boolean,
): Promise<string[]> {
  const allowed: string[] = [];
  for (const person of persons) {
    // A staff role is stored inactive until a factor exists, so a second factor is assumed (P-136, P-173).
    const actor = await readActor(client, person, { secondFactor: true });
    if (actor !== undefined && decide(actor)) allowed.push(person);
  }
  return allowed;
}

/**
 * The recipients of a season's digest (decision 17): the persons holding `applications.read` for the
 * season plainly (System Admin, Director, a Coordinator of the organisation or of that season). A holder
 * under a condition is not sent it in v1.
 */
export async function readersOf(client: Queryable, seasonId: string): Promise<Recipient[]> {
  const season = normalId(seasonId);
  if (season === undefined) return [];
  if (!(await underNoticeContext(client))) return [];
  const target: Target = { season };
  const allowed = await allowedOf(client, await candidates(client, undefined), (actor) =>
    isPlain(authorize(actor, 'applications.read', target)),
  );
  return reachable(client, allowed, 'application_digest', season);
}

/**
 * The recipients of an alert of messages addressed to a person or to a role (decision 19): the person, or
 * the holders of the role, who hold `inbox.manage` in any way, plainly or under `addressed_to_actor`. The
 * inbox lies in no season or region, so the target is the organisation, as the inbox's guard names it.
 *
 * A role counts where its own assignment opens the inbox (docs/slices/P1-09.md, ruling 35): a Treasurer who
 * also coordinates one season cannot open a message to the role `coordinator`, and is not alerted to it.
 */
export async function inboxReaders(
  client: Queryable,
  addressee: { person: string } | { role: string },
): Promise<Recipient[]> {
  let narrow: { person: string } | { role: string };
  if ('person' in addressee) {
    const person = normalId(addressee.person);
    if (person === undefined) return [];
    narrow = { person };
  } else {
    narrow = { role: addressee.role };
  }
  if (!(await underNoticeContext(client))) return [];
  const allowed = await allowedOf(client, await candidates(client, narrow), (actor) => {
    const through =
      'role' in narrow
        ? { ...actor, assignments: actor.assignments.filter((held) => held.role === narrow.role) }
        : actor;
    return authorize(through, 'inbox.manage', ORGANISATION).allowed;
  });
  return reachable(client, allowed, 'contact_alert');
}
