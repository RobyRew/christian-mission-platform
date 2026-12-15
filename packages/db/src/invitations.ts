/**
 * The invitation to a role by email, for a person without an account (migrations/0061_role_invitation.sql).
 *
 * The token is made here, given to the caller once for the message, and kept as its SHA-256 alone. Accepting
 * grants through `grantRole` as the person who invited, read as they are at that moment: someone who may no
 * longer grant the role lets nobody in by a link sent before. The invitation is closed in the transaction of
 * the grant, so a link grants once and a refused grant leaves it open.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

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

/** `closed`: unknown, accepted, revoked or past its time, which one answer says alike. */
export type InvitationRefusal = 'closed' | 'address';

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
             (token_hash, address_hash, masked, role, scope_type, season_id, region_id, ends_at, reason, expires_at)
           values ($1, $2, $3, $4, $5, $6::uuid, $7::uuid, $8, $9, now() + make_interval(days => $10))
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
 * What an open link is for, read by whoever holds it, with or without a person here: the function answers for
 * the token alone and needs no context. Reading it changes nothing.
 */
export async function readInvitation(
  client: Pick<Queryable, 'query'>,
  token: string,
): Promise<OpenInvitation> {
  const [row] = rowsOf<{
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
  }>(await client.query('select * from open_role_invitation($1)', [hashOf(token)]));
  if (row === undefined) throw new InvitationError('closed');
  const scope: Scope =
    row.scope_type === 'season' && row.season_id !== null
      ? { type: 'season', id: row.season_id }
      : row.scope_type === 'region' && row.region_id !== null
        ? { type: 'region', id: row.region_id }
        : { type: 'org' };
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
    sentTo: (address) => timingSafeEqual(row.address_hash, addressHash(token, address)),
  };
}

/**
 * Gives the role of an open link to the person who accepts it. A staff role waits for the second factor as a
 * granted one does, and the answer says so with `active: false`.
 */
export async function acceptInvitation(
  pool: Pool<Queryable> & Pick<Queryable, 'query'>,
  invitee: Actor,
  token: string,
): Promise<{ id: string; active: boolean }> {
  const invitation = await readInvitation(pool, token);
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
        const open = await client.query(
          `select 1 from role_invitation
            where id = $1::uuid and accepted_at is null and revoked_at is null and expires_at > now()
              for update`,
          [invitation.id],
        );
        if (rowsOf(open).length === 0) throw new InvitationError('closed');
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

/** Closes an open invitation; its link answers as an unknown one from then on. */
export async function revokeInvitation(
  target: Queryable | Pool<Queryable>,
  actor: Actor,
  id: string,
): Promise<void> {
  const invitation = normalId(id);
  if (invitation === undefined) throw new InvitationError('closed');
  await withContext<undefined, Queryable>(target, granterContext(actor), async (client) => {
    const ended = await client.query(
      `update role_invitation set revoked_at = now(), revoked_by = $2::uuid
        where id = $1::uuid and accepted_at is null and revoked_at is null
        returning id`,
      [invitation, actor.person],
    );
    if (rowsOf(ended).length === 0) throw new InvitationError('closed');
    await recordChange(client, {
      action: 'role_invitation.revoke',
      entity: 'role_invitation',
      entityId: invitation,
      fields: ['revoked_at', 'revoked_by'],
    });
    return undefined;
  });
}
