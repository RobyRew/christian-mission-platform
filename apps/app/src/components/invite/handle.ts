/**
 * The page of an invitation to a role (migrations/0061_role_invitation.sql), behind the session guard: a read
 * shows who invites to what and changes nothing, so a mail program that opens the link accepts nothing; a
 * post accepts.
 *
 * Who accepts (docs/hardening.md, review H6, P1-S5.1 and P1-S5.2):
 *
 * - An account whose provider holds a verified address accepts only when that address is the invitation's.
 *   With another, the page says the invitation was sent to another address, and that whoever invited can
 *   give the role to this account's address directly; it draws no form.
 * - An account whose provider holds none always types the address the invitation was sent to, with or
 *   without a person here, and it is compared with the invitation's (`sentTo`). A wrong one is told to the
 *   caller (`missed`), which counts it against the page's limit (review H6, P1-S5.5). The claim of the
 *   person says the address was typed (`byLink`): it links no imported person, and records the address for
 *   the account's own person as the link verified it.
 * - An account without a person here gets one, by its names.
 *
 * `acceptInvitation` compares the address again, in the grant's own transaction under the row's lock.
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
  /** The provider's verified address of the account is not the invitation's. */
  | { view: 'elsewhere'; status: 403; inviter: string }
  | {
      view: 'form';
      status: 200 | 409 | 422;
      invitation: OpenInvitation;
      /**
       * What is asked: the names of an account without a person here, and the address of an account whose
       * provider holds none.
       */
      asks: { names: boolean; address: boolean };
      fault?: InviteFault;
      values: { email: string; givenName: string; familyName: string };
    };

const NAME_MAX = 100;

/** The SQLSTATE `claim_person` refuses a suspended account with. */
const SUSPENDED = '42501';

function isSuspended(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === SUSPENDED
  );
}

/** A name of a form: trimmed, of one line and of a length a person's name is kept in; else none. */
function nameOf(form: URLSearchParams, field: string): string | undefined {
  const value = (form.get(field) ?? '').trim();
  return value === '' || value.length > NAME_MAX || /\p{Cc}/u.test(value) ? undefined : value;
}

/**
 * What the request of an invitation's page draws or leads to; `form` is the post, absent for a read.
 * `missed` is called once for each typed address that is not the invitation's.
 */
export async function handleInvite(
  pool: pg.Pool,
  request: {
    token: string;
    session: Session;
    person: string | undefined;
    locale: Locale;
    form?: URLSearchParams | undefined;
    missed?: (() => void) | undefined;
  },
): Promise<InviteState> {
  const { session, locale, form, token, person } = request;
  let invitation: OpenInvitation;
  try {
    invitation = await readInvitation(pool, token);
  } catch (error) {
    if (error instanceof InvitationError) return { view: 'gone', status: 410 };
    throw error;
  }
  // The provider's address as the session holds it, as every other claim passes it; `sentTo` compares it
  // trimmed and in lower case.
  const verified = session.verifiedEmail;
  const elsewhere: InviteState = { view: 'elsewhere', status: 403, inviter: invitation.inviter };
  if (verified !== undefined && !invitation.sentTo(verified)) return elsewhere;
  const asks = { names: person === undefined, address: verified === undefined };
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

  // In lower case, as `claim_person` and the outbox keep an address.
  const typed = verified === undefined ? values.email.trim().toLowerCase() : undefined;
  if (typed !== undefined && !invitation.sentTo(typed)) {
    request.missed?.();
    return drawn(422, 'address');
  }
  const email = verified ?? typed ?? '';
  let accepting = person;
  if (person === undefined || typed !== undefined) {
    const givenName = nameOf(form, 'givenName');
    const familyName = nameOf(form, 'familyName');
    if (person === undefined && (givenName === undefined || familyName === undefined))
      return drawn(422, 'names');
    try {
      // A person here keeps theirs: no names are passed, and the typed address is recorded for them.
      const made = await claimPerson(pool, {
        sub: session.sub,
        email,
        ...(person === undefined ? { givenName, familyName } : {}),
        locale,
        byLink: typed !== undefined,
      });
      if (made === null) return drawn(422, 'names');
      accepting = made;
    } catch (error) {
      if (isApplyError(error) && error.code === 'email-held') return drawn(409, 'held');
      if (isSuspended(error)) return drawn(409, 'role');
      throw error;
    }
  }
  if (accepting === undefined) return drawn(422, 'names');

  try {
    // The factor is never taken from here: a staff role waits, and the page of the second step, where the
    // answer leads, activates it for an account that has one (P1-02, decision 7).
    const granted = await acceptInvitation(
      pool,
      { person: accepting, secondFactor: false, assignments: [] },
      token,
      typed === undefined ? { verified: email } : { typed },
    );
    return { view: 'done', to: granted.active ? '/home' : SECOND_FACTOR_PATH };
  } catch (error) {
    if (error instanceof InvitationError) {
      if (error.reason === 'address') return drawn(422, 'address');
      if (error.reason === 'elsewhere') return elsewhere;
      return { view: 'gone', status: 410 };
    }
    if (error instanceof RoleError) return drawn(409, 'role');
    throw error;
  }
}
