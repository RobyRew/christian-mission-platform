/**
 * The invitation to a season out of All people (docs/slices/P1-23.md, section 7): one email a person and a season, to
 * people of the directory and to whoever only left an email.
 *
 * Who would get one and why somebody gets none is read by `invitation_people`, for the question before it is sent, and
 * read again by `invitation_take`, which holds the one (0102_everyone.sql). Both ask for `campaigns.send` for the
 * organisation. In place of somebody under 18 their parent is written to: the address is opened by the server in a
 * transaction of its own under `guardian-consent` (`inviteGuardian`), and stands in no answer.
 */
import { normalId } from '@platform/core/access/scopes';
import { openGuardianForInvitation } from '@platform/db/c3/guardian';
import type { KeyRing } from '@platform/db/c3/core';
import { maskAddress } from '@platform/db/invitations';
import { recordAccess, recordChange } from '@platform/db/records';
import { newToken, tokenHash, unsubscribeLink } from '@platform/email/campaigns/unsubscribe';
import { invitationMessage, type InvitedSeason } from '@platform/email/invitation';
import { isMailAddress } from '@platform/email/message';
import { enqueue } from '@platform/email/outbox';
import type { SendSettings, TemplateSettings } from '@platform/email/templates/render';
import { isLocale, type Locale } from '@platform/i18n';

import { type Client, seasonText } from '../application.ts';

/**
 * Why somebody gets none, in the order the question names them.
 *
 * - `applied`: they sent an application for the season, whatever became of it.
 * - `invited`: they were invited to it already.
 * - `address`: they have no address, never proved the one they typed, or it sends emails back.
 * - `unsubscribed`: from these emails or from the news.
 * - `parent`: they are under 18, and no parent's address is kept.
 * - `suspended`: the person is suspended.
 * - `closed`: the season takes no applications now.
 * - `not_found`: nobody the context reaches.
 */
export const INVITE_LEFT = [
  'applied',
  'invited',
  'address',
  'unsubscribed',
  'parent',
  'suspended',
  'closed',
  'not_found',
] as const;
export type InviteLeft = (typeof INVITE_LEFT)[number];

/** One of the list: somebody of the directory, or an address of the news. */
export interface Entry {
  kind: 'person' | 'address';
  id: string;
}

export interface AskedInvitation extends Entry {
  /** Their name, or the address they left, masked; empty for one that is not reached. */
  name: string;
  givenName: string;
  /** Whether a parent is written to in their stead. */
  parent: boolean;
  /** Null for one that would be sent. */
  left: InviteLeft | null;
}

/** An invitation taken in place of somebody under 18, for `inviteGuardian`. It holds nothing of the parent's. */
export interface ParentClaim {
  invitation: string;
  givenName: string;
  season: InvitedSeason & { names: unknown };
  token: string;
}

export type SentInvitation = { left: InviteLeft } | { left: null; parent: ParentClaim | null };

function leftOf(value: string | null): InviteLeft | null {
  return value === null ? null : (INVITE_LEFT.find((reason) => reason === value) ?? 'not_found');
}

function localeOf(value: unknown): Locale {
  return isLocale(value) ? value : 'en';
}

/** Whom an invitation to `season` would reach among `entries`, and who is left out and why. Records the read. */
export async function askInvitations(
  client: Client,
  a: { season: string; entries: readonly Entry[] },
): Promise<AskedInvitation[]> {
  const ids = (kind: Entry['kind']): string[] =>
    a.entries.flatMap((entry) => (entry.kind === kind ? (normalId(entry.id) ?? []) : []));
  const { rows } = await client.query(
    `select entry::text as entry, kind, given_name, family_name, email, recipient, left_out
       from invitation_people($1, $2::uuid[], $3::uuid[])`,
    [a.season, ids('person'), ids('address')],
  );
  const read = new Map(
    (
      rows as {
        entry: string;
        kind: Entry['kind'];
        given_name: string | null;
        family_name: string | null;
        email: string | null;
        recipient: string;
        left_out: string | null;
      }[]
    ).map((row) => [`${row.kind} ${row.entry}`, row]),
  );
  const filter = { asked: 'invitation', season_id: a.season };
  const addresses = [...read.values()].filter(({ kind }) => kind === 'address').length;
  await recordAccess(client, {
    kind: 'read',
    subject: 'person',
    filter,
    rowCount: read.size - addresses,
  });
  if (addresses > 0) {
    await recordAccess(client, {
      kind: 'read',
      subject: 'newsletter_subscription',
      filter,
      rowCount: addresses,
    });
  }
  return a.entries.map((entry): AskedInvitation => {
    const row = read.get(`${entry.kind} ${entry.id}`);
    if (row === undefined) {
      return { ...entry, name: '', givenName: '', parent: false, left: 'not_found' };
    }
    const givenName = row.given_name ?? '';
    return {
      ...entry,
      name:
        row.email === null
          ? `${givenName} ${row.family_name ?? ''}`.trim()
          : maskAddress(row.email),
      givenName,
      parent: row.recipient === 'guardian',
      left: leftOf(row.left_out),
    };
  });
}

/** Of the people of a message: who can be written to, and by name who cannot. Records the read. */
export async function askMessage(
  client: Client,
  people: readonly string[],
): Promise<{ reached: string[]; left: { id: string; name: string }[] }> {
  const { rows } = await client.query(
    `select entry::text as entry, given_name, family_name, reached from message_people($1::uuid[])`,
    [people.flatMap((id) => normalId(id) ?? [])],
  );
  const read = new Map(
    (rows as { entry: string; given_name: string; family_name: string; reached: boolean }[]).map(
      (row) => [row.entry, row],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'person',
    filter: { asked: 'message' },
    rowCount: read.size,
  });
  const known = people.flatMap((id) => read.get(id) ?? []);
  return {
    reached: known.filter((row) => row.reached).map((row) => row.entry),
    left: known
      .filter((row) => !row.reached)
      .map((row) => ({ id: row.entry, name: `${row.given_name} ${row.family_name}`.trim() })),
  };
}

/**
 * Takes the invitation of one of the list and queues its email, in one transaction, recorded as `season.invite`. In
 * place of somebody under 18 it is taken and recorded, and the answer holds what `inviteGuardian` needs to send it.
 */
export async function sendInvitation(
  client: Client,
  a: { season: string; entry: Entry; settings: SendSettings },
): Promise<SentInvitation> {
  const id = normalId(a.entry.id);
  if (id === undefined) return { left: 'not_found' };
  const token = newToken();
  const { rows } = await client.query(
    `select invitation::text as invitation, left_out, given_name, email, locale, recipient, season_name, slug,
            starts_on::text as starts_on, ends_on::text as ends_on, closes_on::text as closes_on
       from invitation_take($1, $2, $3, $4)`,
    [
      a.season,
      a.entry.kind === 'person' ? id : null,
      a.entry.kind === 'address' ? id : null,
      tokenHash(token),
    ],
  );
  const [row] = rows as {
    invitation: string | null;
    left_out: string | null;
    given_name: string | null;
    email: string | null;
    locale: string;
    recipient: string;
    season_name: unknown;
    slug: string;
    starts_on: string | null;
    ends_on: string | null;
    closes_on: string | null;
  }[];
  if (row === undefined) return { left: 'not_found' };
  if (row.invitation === null) return { left: leftOf(row.left_out) ?? 'invited' };
  await recordChange(client, {
    action: 'season.invite',
    entity: a.entry.kind === 'person' ? 'person' : 'newsletter_subscription',
    entityId: id,
  });
  const locale = localeOf(row.locale);
  const season = {
    name: seasonText(row.season_name, locale),
    slug: row.slug,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    closesOn: row.closes_on,
  };
  if (row.recipient === 'guardian') {
    const { invitation } = row;
    const givenName = row.given_name ?? '';
    return {
      left: null,
      parent: { invitation, givenName, season: { ...season, names: row.season_name }, token },
    };
  }
  if (row.email === null) throw new Error('An invitation was taken without an address');
  await enqueue(
    client,
    invitationMessage(
      {
        address: row.email,
        locale,
        givenName: row.given_name,
        season,
        unsubscribe: unsubscribeLink(a.settings.appOrigin, token, locale),
      },
      a.settings,
    ),
  );
  return { left: null, parent: null };
}

/**
 * Writes to the parent an invitation was taken for, on the connection of a transaction under the context
 * `guardian-consent`. When no email leaves, the invitation is given back in the same transaction, so that it can be sent
 * again once there is an address.
 */
export async function inviteGuardian(
  client: Client,
  ring: KeyRing,
  a: { claim: ParentClaim; settings: TemplateSettings & { addressSecret: Uint8Array } },
): Promise<'sent' | 'no-email'> {
  const { claim, settings } = a;
  const details = await openGuardianForInvitation(client, ring, claim.invitation);
  const address = details?.['email'];
  if (typeof address !== 'string' || !isMailAddress(address)) {
    await client.query('select invitation_give_back($1)', [claim.invitation]);
    return 'no-email';
  }
  const locale = localeOf(details?.['locale']);
  const name = details?.['name'];
  await enqueue(
    client,
    invitationMessage(
      {
        address,
        locale,
        givenName: claim.givenName,
        guardian: { name: typeof name === 'string' ? name : '' },
        season: { ...claim.season, name: seasonText(claim.season.names, locale) },
        unsubscribe: unsubscribeLink(settings.appOrigin, claim.token, locale),
      },
      settings,
    ),
    { addressSecret: settings.addressSecret },
  );
  return 'sent';
}
