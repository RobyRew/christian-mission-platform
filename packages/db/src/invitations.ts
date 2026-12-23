/**
 * The invitation to a role by email, for a person without an account (migrations/0061_role_invitation.sql).
 *
 * The token is made here, given to the caller once for the message, and kept as its SHA-256 alone. Accepting
 * grants through `grantRole` as the person who invited, read as they are at that moment: someone who may no
 * longer grant the role lets nobody in by a link sent before. The invitation is closed in the transaction of
 * the grant, so a link grants once and a refused grant leaves it open.
 *
 * The link is read under the named context `role-invitation` (migrations/0077_invitation_accept.sql), the
 * one context `open_role_invitation` answers under. An acceptance names the address it is made by: the one
 * the account's provider verified, or one typed on the page; either is compared with the invitation's in the
 * transaction of the grant, under the row's lock, so no caller grants by a link without it (docs/hardening.md,
 * review H6, P1-S5.1 and P1-S5.4).
 *
 * A resend (`resendInvitation`, migrations/0074_invitation_resend.sql) ends an open invitation and makes
 * another for the same address in one transaction, the message queued in it too. The address is typed
 * again and compared with `address_mark`, an HMAC of the address under a key the caller holds and the
 * database never sees; whether the actor may grant the role is asked before it (review H6, P1-S5.3).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import { checkGrant } from '@platform/core/access/assignments';
import type { Actor } from '@platform/core/access/authorize';
import { normalId, type Scope } from '@platform/core/access/scopes';

import { loadActor } from './actor.ts';
import { type Pool, type Queryable, withContext } from './context.ts';
import { recordChange } from './records.ts';
import {
  definedRole,
  granterContext,
  granterNow,
  grantRole,
  hold,
  regionOf,
  RoleError,
  seasonOf,
} from './roles.ts';

/** How long a link is open. */
export const INVITATION_DAYS = 7;

/** The least time between the making of an invitation and its resend, so that a second press sends nothing. */
export const RESEND_MINUTES = 5;

/**
 * `closed`: unknown, accepted, revoked or past its time, which one answer says alike. `address`: a typed
 * address that is not the invitation's. `elsewhere`: the address the account's provider verified is not the
 * invitation's, so the account does not accept it. `soon`: a resend within `RESEND_MINUTES` of the
 * invitation's making, or of the resend that ended it.
 */
export type InvitationRefusal = 'closed' | 'address' | 'elsewhere' | 'soon';

/**
 * The address an acceptance is made by: `verified`, the one the account's provider holds verified; `typed`,
 * one typed on the page by an account whose provider holds none.
 */
export type AcceptedBy = { verified: string } | { typed: string };

export class InvitationError extends Error {
  readonly reason: InvitationRefusal;

  constructor(reason: InvitationRefusal) {
    super(`The invitation was refused: ${reason}`);
    this.name = 'InvitationError';
    this.reason = reason;
  }
}

export interface OpenInvitation {
  id: string;
  invitedBy: string;
  /** The given name of the person who invited. */
  inviter: string;
  role: string;
  scope: Scope;
  endsAt: Date | null;
  reason: string | null;
  expiresAt: Date;
  /** The name of the season or the region in each language; `null` for the organisation. */
  place: Record<string, string> | null;
  /** Whether an address is the one the invitation was sent to. */
  sentTo: (address: string) => boolean;
}

/** Stands for the person an invitation has none of yet, where the rules of a grant compare people. */
const NO_PERSON = '00000000-0000-0000-0000-000000000000';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

function hashOf(token: string): Buffer {
  if (!TOKEN.test(token)) throw new InvitationError('closed');
  return createHash('sha256').update(token, 'ascii').digest();
}

/** The hash an address is compared by: with the token in it, a row alone lets nobody try addresses. */
function addressHash(token: string, address: string): Buffer {
  return createHash('sha256').update(`${token}\n${address.trim().toLowerCase()}`, 'utf8').digest();
}

/** Whether `kept`, an `address_hash`, is the hash of `address` with `token`, compared in constant time. */
function sameAddress(kept: Buffer, token: string, address: string): boolean {
  const given = addressHash(token, address);
  return kept.length === given.length && timingSafeEqual(kept, given);
}

/** The named context the link of an invitation is read under (migrations/0077_invitation_accept.sql). */
const LINK_CONTEXT = { system: 'role-invitation' } as const;

/**
 * The mark an address is compared by at a resend: HMAC-SHA256 under `key`, which the database never holds,
 * so a row alone lets nobody try addresses either.
 */
function addressMark(key: Uint8Array, address: string): Buffer {
  return createHmac('sha256', key).update(address.trim().toLowerCase(), 'utf8').digest();
}

/** `a…@example.org` of `ana@example.org`: enough for the person who wrote it to know it again. */
export function maskAddress(address: string): string {
  const at = address.lastIndexOf('@');
  const [first] = address;
  if (at < 1 || at === address.length - 1 || first === undefined)
    throw new InvitationError('address');
  return `${first}…${address.slice(at)}`;
}

function rowsOf<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

/** The place of a row of `role_invitation`. */
function scopeOfRecord(row: {
  scope_type: string;
  season_id: string | null;
  region_id: string | null;
}): Scope {
  if (row.scope_type === 'season' && row.season_id !== null) {
    return { type: 'season', id: row.season_id };
  }
  if (row.scope_type === 'region' && row.region_id !== null) {
    return { type: 'region', id: row.region_id };
  }
  return { type: 'org' };
}

/** Writes an invitation and gives its token, which nothing can give again. */
export async function createInvitation(
  target: Queryable | Pool<Queryable>,
  actor: Actor,
  request: {
    role: string;
    scope: Scope;
    address: string;
    endsAt?: Date | null;
    reason?: string | null;
    /** The key of `address_mark`; an invitation made without one cannot be resent. */
    addressKey?: Uint8Array;
  },
): Promise<{ id: string; token: string; expiresAt: Date }> {
  const masked = maskAddress(request.address);
  const token = randomBytes(32).toString('base64url');
  const endsAt = request.endsAt ?? null;
  const given = request.reason?.trim() ?? '';
  const { role, scope } = request;
  return withContext<{ id: string; token: string; expiresAt: Date }, Queryable>(
    target,
    granterContext(actor),
    async (client) => {
      const granter = await granterNow(client, actor);
      const defined = await definedRole(client, role);
      if (defined === undefined) throw new RoleError('unknown-role');
      const now = new Date();
      hold(checkGrant(granter, { role, scope, to: NO_PERSON, endsAt }, [], now, defined));
      const [row] = rowsOf<{ id: string; expires_at: Date }>(
        await client.query(
          `insert into role_invitation
             (token_hash, address_hash, masked, role, scope_type, season_id, region_id, ends_at, reason, expires_at,
              address_mark)
           values ($1, $2, $3, $4, $5, $6::uuid, $7::uuid, $8, $9, now() + make_interval(days => $10), $11)
           returning id::text as id, expires_at`,
          [
            hashOf(token),
            addressHash(token, request.address),
            masked,
            role,
            scope.type,
            seasonOf(scope),
            regionOf(scope),
            endsAt,
            given === '' ? null : given,
            INVITATION_DAYS,
            request.addressKey === undefined
              ? null
              : addressMark(request.addressKey, request.address),
          ],
        ),
      );
      if (row === undefined) throw new TypeError('The insert of an invitation gave no row');
      await recordChange(client, {
        action: 'role_invitation.create',
        entity: 'role_invitation',
        entityId: row.id,
        fields: ['role', 'scope_type', 'masked', 'expires_at'],
      });
      return { id: row.id, token, expiresAt: row.expires_at };
    },
  );
}

/**
 * What an open link is for, read by whoever holds it, with or without a person here, in a transaction of
 * its own under the named context `role-invitation`: `open_role_invitation` answers for the token alone and
 * under no other context (docs/hardening.md, review H6, P1-S5.4). Reading it changes nothing.
 */
export async function readInvitation(
  target: Queryable | Pool<Queryable>,
  token: string,
): Promise<OpenInvitation> {
  const hash = hashOf(token);
  const [row] = await withContext(target, LINK_CONTEXT, async (client) =>
    rowsOf<{
      id: string;
      invited_by: string;
      inviter: string;
      role: string;
      scope_type: string;
      season_id: string | null;
      region_id: string | null;
      ends_at: Date | null;
      reason: string | null;
      expires_at: Date;
      address_hash: Buffer;
      place: Record<string, string> | null;
    }>(await client.query('select * from open_role_invitation($1)', [hash])),
  );
  if (row === undefined) throw new InvitationError('closed');
  const scope = scopeOfRecord(row);
  return {
    id: row.id,
    invitedBy: row.invited_by,
    inviter: row.inviter,
    role: row.role,
    scope,
    endsAt: row.ends_at,
    reason: row.reason,
    expiresAt: row.expires_at,
    place: row.place,
    sentTo: (address) => sameAddress(row.address_hash, token, address),
  };
}

/**
 * Gives the role of an open link to the person who accepts it, by the address `by`. A staff role waits for
 * the second factor as a granted one does, and the answer says so with `active: false`.
 *
 * The address is compared with the invitation's `address_hash` in the transaction of the grant, under the
 * row's lock, in constant time (docs/hardening.md, review H6, P1-S5.1): one the provider verified that is
 * not the invitation's is refused with `elsewhere`, a typed one with `address`, and nothing is granted.
 */
export async function acceptInvitation(
  pool: Pool<Queryable> & Pick<Queryable, 'query'>,
  invitee: Actor,
  token: string,
  by: AcceptedBy,
): Promise<{ id: string; active: boolean }> {
  const invitation = await readInvitation(pool, token);
  const typed = 'typed' in by;
  const address = typed ? by.typed : by.verified;
  // The one who invited did so from a session with the factor their permission asks for (checked when the
  // invitation was written); what they may grant is read again now, from the tables.
  const inviter = await loadActor(pool, invitation.invitedBy, { secondFactor: true });
  if (inviter === undefined) throw new InvitationError('closed');
  return grantRole(
    pool,
    inviter,
    {
      role: invitation.role,
      scope: invitation.scope,
      to: invitee.person,
      endsAt: invitation.endsAt,
      reason: invitation.reason,
      secondFactor: invitee.secondFactor,
    },
    {
      before: async (client) => {
        const [open] = rowsOf<{ address_hash: Buffer }>(
          await client.query(
            `select address_hash from role_invitation
              where id = $1::uuid and accepted_at is null and revoked_at is null and expires_at > now()
                for update`,
            [invitation.id],
          ),
        );
        if (open === undefined) throw new InvitationError('closed');
        if (!sameAddress(open.address_hash, token, address)) {
          throw new InvitationError(typed ? 'address' : 'elsewhere');
        }
      },
      after: async (client, granted) => {
        await client.query(
          `update role_invitation set accepted_at = now(), accepted_by = $2::uuid, assignment_id = $3::uuid
            where id = $1::uuid`,
          [invitation.id, invitee.person, granted.id],
        );
        await recordChange(client, {
          action: 'role_invitation.accept',
          entity: 'role_invitation',
          entityId: invitation.id,
          fields: ['accepted_at', 'accepted_by', 'assignment_id'],
        });
      },
    },
  );
}

/**
 * Closes an open invitation; its link answers as an unknown one from then on. Only someone who may grant its
 * role in its place, as the tables hold them now, closes it, as only such a one makes it: a granter of a
 * season does not close an invitation to a role of that season their own roles do not grant. The refusal of
 * the rules is `RoleError`; an invitation that is not open within reach is `closed`.
 */
export async function revokeInvitation(
  target: Queryable | Pool<Queryable>,
  actor: Actor,
  id: string,
): Promise<void> {
  const invitation = normalId(id);
  if (invitation === undefined) throw new InvitationError('closed');
  await withContext<undefined, Queryable>(target, granterContext(actor), async (client) => {
    const [row] = rowsOf<{
      role: string;
      scope_type: string;
      season_id: string | null;
      region_id: string | null;
    }>(
      await client.query(
        `select role, scope_type, season_id::text as season_id, region_id::text as region_id
           from role_invitation
          where id = $1::uuid and accepted_at is null and revoked_at is null
            for update`,
        [invitation],
      ),
    );
    if (row === undefined) throw new InvitationError('closed');
    const granter = await granterNow(client, actor);
    const defined = await definedRole(client, row.role);
    if (defined === undefined) throw new RoleError('unknown-role');
    // Whether the actor grants the role there at all: the invitation's last day is no part of it.
    hold(
      checkGrant(
        granter,
        { role: row.role, scope: scopeOfRecord(row), to: NO_PERSON, endsAt: null },
        [],
        new Date(),
        defined,
      ),
    );
    await client.query(
      `update role_invitation set revoked_at = now(), revoked_by = $2::uuid where id = $1::uuid`,
      [invitation, actor.person],
    );
    await recordChange(client, {
      action: 'role_invitation.revoke',
      entity: 'role_invitation',
      entityId: invitation,
      fields: ['revoked_at', 'revoked_by'],
    });
    return undefined;
  });
}

/** An open invitation as the roles screen lists it: never the address, its masked form only. */
export interface InvitationView {
  id: string;
  masked: string;
  role: string;
  scope: Scope;
  endsAt: Date | null;
  invitedBy: string;
  /** The names of the person who invited, empty when the context cannot read their row. */
  inviterGivenName: string;
  inviterFamilyName: string;
  createdAt: Date;
  expiresAt: Date;
}

interface InvitationRecord {
  id: string;
  masked: string;
  role: string;
  scope_type: string;
  season_id: string | null;
  region_id: string | null;
  ends_at: Date | null;
  reason: string | null;
  invited_by: string;
  given_name: string | null;
  family_name: string | null;
  created_at: Date;
  expires_at: Date;
}

/**
 * The invitations that are open now (not accepted, not revoked, not past their time) within the actor's
 * reach for `roles.assign`, as `role_invitation_read` (0061) gives it; of one season when `season` is given.
 * The newest first.
 */
export async function listOpenInvitations(
  target: Queryable | Pool<Queryable>,
  actor: Actor,
  filter: { season?: string } = {},
): Promise<InvitationView[]> {
  const season = filter.season === undefined ? undefined : normalId(filter.season);
  if (filter.season !== undefined && season === undefined) throw new RoleError('scope');
  return withContext<InvitationView[], Queryable>(target, granterContext(actor), async (client) => {
    const rows = rowsOf<InvitationRecord>(
      await client.query(
        `select i.id::text as id, i.masked, i.role, i.scope_type, i.season_id::text as season_id,
                i.region_id::text as region_id, i.ends_at, i.reason, i.invited_by::text as invited_by,
                p.given_name, p.family_name, i.created_at, i.expires_at
           from role_invitation i
           left join person p on p.id = i.invited_by
          where i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
            and ($1::uuid is null or (i.scope_type = 'season' and i.season_id = $1::uuid))
          order by i.created_at desc, i.id`,
        [season ?? null],
      ),
    );
    return rows.map((row) => ({
      id: row.id,
      masked: row.masked,
      role: row.role,
      scope: scopeOfRecord(row),
      endsAt: row.ends_at,
      invitedBy: row.invited_by,
      inviterGivenName: row.given_name ?? '',
      inviterFamilyName: row.family_name ?? '',
      createdAt: row.created_at,
      expiresAt: row.expires_at,
    }));
  });
}

/** What a resend made, for the message it queues in its transaction. */
export interface ResentInvitation {
  id: string;
  token: string;
  expiresAt: Date;
  role: string;
  scope: Scope;
}

/**
 * Sends an open invitation again: in one transaction under the actor's context, ends it and makes another for
 * the same address with a new token and a new `INVITATION_DAYS`, the same role, place, last day and reason,
 * then runs `queue` with what it made, so the message goes or stays with the change. A throw of `queue`
 * undoes all.
 *
 * Refused with `closed` for an invitation that is not open within reach; then with the refusal of the rules
 * when the actor, as the tables hold them now, may not grant its role there, whatever address was typed;
 * then with `address` when `address` is not the one it was sent to, which the refusal does not name; and
 * with `soon` within `RESEND_MINUTES` of its making, or of the resend that ended it (a second press of one
 * button, which finds it ended by the first). The row is locked first, so two resends of one invitation
 * make one.
 */
export async function resendInvitation(
  target: Queryable | Pool<Queryable>,
  actor: Actor,
  request: { id: string; address: string; addressKey: Uint8Array },
  queue: (client: Queryable, made: ResentInvitation) => Promise<unknown>,
): Promise<ResentInvitation> {
  const id = normalId(request.id);
  if (id === undefined) throw new InvitationError('closed');
  const token = randomBytes(32).toString('base64url');
  return withContext<ResentInvitation, Queryable>(target, granterContext(actor), async (client) => {
    const [row] = rowsOf<InvitationRecord & { address_mark: Buffer | null; recent: boolean }>(
      await client.query(
        `select i.id::text as id, i.masked, i.role, i.scope_type, i.season_id::text as season_id,
                i.region_id::text as region_id, i.ends_at, i.reason, i.invited_by::text as invited_by,
                null::text as given_name, null::text as family_name, i.created_at, i.expires_at,
                i.address_mark,
                i.created_at > now() - make_interval(mins => $2) as recent
           from role_invitation i
          where i.id = $1::uuid and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
            for update`,
        [id, RESEND_MINUTES],
      ),
    );
    if (row === undefined) {
      // Ended already: by a resend of moments ago, which a second press finds, or otherwise.
      const resent = await client.query(
        `select 1 from role_invitation
          where resent_from = $1::uuid and created_at > now() - make_interval(mins => $2)`,
        [id, RESEND_MINUTES],
      );
      throw new InvitationError(rowsOf(resent).length > 0 ? 'soon' : 'closed');
    }
    // Whether the actor may grant the role there is asked before the address is compared, so that someone
    // who reads the invitation but may not grant its role gets one answer for any address and learns
    // nothing of the kept one (docs/hardening.md, review H6, P1-S5.3).
    const scope = scopeOfRecord(row);
    const granter = await granterNow(client, actor);
    const defined = await definedRole(client, row.role);
    if (defined === undefined) throw new RoleError('unknown-role');
    hold(
      checkGrant(
        granter,
        { role: row.role, scope, to: NO_PERSON, endsAt: row.ends_at },
        [],
        new Date(),
        defined,
      ),
    );

    const mark = row.address_mark;
    const typed = addressMark(request.addressKey, request.address);
    // An invitation made without the key, or under another, has no mark that matches.
    const matches = mark?.length === typed.length && timingSafeEqual(mark, typed);
    if (!matches) throw new InvitationError('address');
    if (row.recent) throw new InvitationError('soon');

    await client.query(
      `update role_invitation set revoked_at = now(), revoked_by = $2::uuid where id = $1::uuid`,
      [id, actor.person],
    );
    await recordChange(client, {
      action: 'role_invitation.resend',
      entity: 'role_invitation',
      entityId: id,
      fields: ['revoked_at', 'revoked_by'],
    });
    const [made] = rowsOf<{ id: string; expires_at: Date }>(
      await client.query(
        `insert into role_invitation
           (token_hash, address_hash, masked, role, scope_type, season_id, region_id, ends_at, reason, expires_at,
            address_mark, resent_from)
         values ($1, $2, $3, $4, $5, $6::uuid, $7::uuid, $8, $9, now() + make_interval(days => $10), $11, $12::uuid)
         returning id::text as id, expires_at`,
        [
          hashOf(token),
          addressHash(token, request.address),
          row.masked,
          row.role,
          scope.type,
          seasonOf(scope),
          regionOf(scope),
          row.ends_at,
          row.reason,
          INVITATION_DAYS,
          typed,
          id,
        ],
      ),
    );
    if (made === undefined) throw new TypeError('The insert of an invitation gave no row');
    await recordChange(client, {
      action: 'role_invitation.create',
      entity: 'role_invitation',
      entityId: made.id,
      fields: ['role', 'scope_type', 'masked', 'expires_at', 'resent_from'],
    });
    const resent = { id: made.id, token, expiresAt: made.expires_at, role: row.role, scope };
    await queue(client, resent);
    return resent;
  });
}
