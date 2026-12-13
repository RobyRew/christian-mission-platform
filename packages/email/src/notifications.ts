/**
 * A person's choice of the notices they receive (docs/slices/P1-14.md, decision 15): a row of
 * `notification_pref` per kind switched, and no row means on. Both functions run under the person's own
 * context (`ownContext`), on the client `withContext` gives: the table's policy lets a person read and
 * write their own rows and nobody else's, so a call for another person reads nothing and its write is
 * refused by the database. Every value is bound.
 */
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import { normalId, ORGANISATION, type Target } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';

import { EmailError } from './errors.ts';

/** The kinds of notice a person may switch off; the table's check holds the same list. */
export const NOTIFICATION_KINDS = ['application_digest', 'contact_alert'] as const;

export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export function isNotificationKind(value: unknown): value is NotificationKind {
  return typeof value === 'string' && (NOTIFICATION_KINDS as readonly string[]).includes(value);
}

/**
 * The kinds of notice a person's roles would bring them, in the order of `NOTIFICATION_KINDS`, as the two
 * jobs choose their recipients (docs/slices/P1-14.md, decisions 17 and 19; notices/recipients.ts): the
 * digest to whoever holds `applications.read` plainly for the organisation or for a season they hold a
 * role in, the alert to whoever holds `inbox.manage` for the organisation in any way. The actor is read as
 * the jobs read it, with a second factor: a staff role is stored inactive until a factor exists. What the
 * person receives also needs a verified address, which this does not ask.
 */
export function noticesOf(actor: Actor): NotificationKind[] {
  const reader: Actor = { ...actor, secondFactor: true };
  const seasons = new Set<string>();
  for (const assignment of reader.assignments) {
    if (assignment.scope.type === 'season') seasons.add(assignment.scope.id);
    if (assignment.scope.type === 'team') seasons.add(assignment.scope.season);
  }
  const targets: Target[] = [ORGANISATION, ...[...seasons].map((season) => ({ season }))];
  const digest = targets.some((target) => isPlain(authorize(reader, 'applications.read', target)));
  const alert = authorize(reader, 'inbox.manage', ORGANISATION).allowed;
  return NOTIFICATION_KINDS.filter((kind) => (kind === 'application_digest' ? digest : alert));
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

/**
 * Of `seasons`, those whose daily digest the person's roles would bring them (docs/slices/P2-11.md, choice
 * 12): where they hold `applications.read` plainly, as `readersOf` chooses the readers of one season.
 */
export function digestSeasonsOf(actor: Actor, seasons: readonly string[]): string[] {
  const reader: Actor = { ...actor, secondFactor: true };
  return seasons.filter((season) => isPlain(authorize(reader, 'applications.read', { season })));
}

/**
 * The seasons whose digest the person switched off or on, by season: a season with no row reads as on.
 * Under the person's own context, as `notificationsOf`.
 */
export async function seasonDigestsOf(
  client: Queryable,
  person: string,
): Promise<Map<string, boolean>> {
  const id = personId(person);
  const rows = rowsOf<{ season: string; enabled: boolean }>(
    await client.query(
      `select season_id::text as season, enabled from notification_season_pref
        where person_id = $1 and kind = 'application_digest'`,
      [id],
    ),
  );
  return new Map(rows.map((row) => [row.season, row.enabled]));
}

/** Switches the digest of one season on or off for the person: one row, written or changed. */
export async function setSeasonDigest(
  client: Queryable,
  person: string,
  season: string,
  enabled: boolean,
): Promise<void> {
  const id = personId(person);
  const seasonId = normalId(season);
  if (seasonId === undefined) throw new EmailError('invalid', 'season');
  if (typeof enabled !== 'boolean') throw new EmailError('invalid', 'enabled');
  await client.query(
    `insert into notification_season_pref (person_id, season_id, kind, enabled)
     values ($1, $2, 'application_digest', $3)
     on conflict (person_id, season_id, kind)
       do update set enabled = excluded.enabled, updated_at = now()`,
    [id, seasonId, enabled],
  );
}
