/**
 * The page of an invitation to a role (migrations/0061_role_invitation.sql), behind the session guard: a read
 * shows who invites to what and changes nothing, so a mail program that opens the link accepts nothing; a
 * post accepts.
 *
 * An account without a person gets one here. The provider may know no address of it, so the page asks for the
 * one the invitation was sent to and compares it (`sentTo`): the link came to that mailbox, which is what
 * makes the address verified. With an address the provider verified, that one is taken and none is asked.
 */
import { isApplyError } from '@platform/apply/errors';
import { claimPerson } from '@platform/apply/person';
import {
  acceptInvitation,
  InvitationError,
  type OpenInvitation,
  readInvitation,
} from '@platform/db/invitations';
import { RoleError } from '@platform/db/roles';
import type { Locale } from '@platform/i18n';
import type pg from 'pg';

import type { Session } from '../../guard.ts';
import { SECOND_FACTOR_PATH } from '../roles/notice.ts';

export type InviteFault = 'address' | 'names' | 'held' | 'role';

export type InviteState =
  | { view: 'done'; to: string }
  | { view: 'gone'; status: 410 }
  | {
      view: 'form';
      status: 200 | 409 | 422;
      invitation: OpenInvitation;
      /** Whether the names, and the address, are asked: an account without a person here. */
      asks: { names: boolean; address: boolean };
      fault?: InviteFault;
      values: { email: string; givenName: string; familyName: string };
    };

const NAME_MAX = 100;

/** A name of a form: trimmed, of one line and of a length a person's name is kept in; else none. */
function nameOf(form: URLSearchParams, field: string): string | undefined {
  const value = (form.get(field) ?? '').trim();
  return value === '' || value.length > NAME_MAX || /\p{Cc}/u.test(value) ? undefined : value;
}

/** What the request of an invitation's page draws or leads to; `form` is the post, absent for a read. */
export async function handleInvite(
  pool: pg.Pool,
  request: {
    token: string;
    session: Session;
    person: string | undefined;
    locale: Locale;
    form?: URLSearchParams | undefined;
  },
): Promise<InviteState> {
  const { session, locale, form, token } = request;
  let invitation: OpenInvitation;
  try {
    invitation = await readInvitation(pool, token);
  } catch (error) {
    if (error instanceof InvitationError) return { view: 'gone', status: 410 };
    throw error;
  }
  const asks = {
    names: request.person === undefined,
    address: request.person === undefined && session.verifiedEmail === undefined,
  };
  const values = {
    email: form?.get('email') ?? '',
    givenName: form?.get('givenName') ?? '',
    familyName: form?.get('familyName') ?? '',
  };
  const drawn = (status: 200 | 409 | 422, fault?: InviteFault): InviteState => ({
    view: 'form',
    status,
    invitation,
    asks,
    values,
    ...(fault === undefined ? {} : { fault }),
  });
  if (form === undefined) return drawn(200);

  let { person } = request;
  if (person === undefined) {
    // In lower case, as `claim_person` and the outbox keep an address.
    const email = session.verifiedEmail ?? values.email.trim().toLowerCase();
    if (asks.address && !invitation.sentTo(email)) return drawn(422, 'address');
    const givenName = nameOf(form, 'givenName');
    const familyName = nameOf(form, 'familyName');
    if (givenName === undefined || familyName === undefined) return drawn(422, 'names');
    try {
      const made = await claimPerson(pool, {
        sub: session.sub,
        email,
        givenName,
        familyName,
        locale,
      });
      if (made === null) return drawn(422, 'names');
      person = made;
    } catch (error) {
      if (isApplyError(error) && error.code === 'email-held') return drawn(409, 'held');
      throw error;
    }
  }

  try {
    // The factor is never taken from here: a staff role waits, and the page of the second step, where the
    // answer leads, activates it for an account that has one (P1-02, decision 7).
    const granted = await acceptInvitation(
      pool,
      { person, secondFactor: false, assignments: [] },
      token,
    );
    return { view: 'done', to: granted.active ? '/home' : SECOND_FACTOR_PATH };
  } catch (error) {
    if (error instanceof InvitationError) return { view: 'gone', status: 410 };
    if (error instanceof RoleError) return drawn(409, 'role');
    throw error;
  }
}
