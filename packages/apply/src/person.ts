/**
 * The person of an account (docs/slices/P1-12.md, decision 2), through the definer function `claim_person`
 * of `0021_application.sql`: the person linked to the account, else the one imported person whose address
 * is the account's verified email, else a new person when both names are given, else none.
 *
 * The address is the provider's verified claim, never a value of a form (APL-04 "verified email
 * (locked)"), with one exception: the page of an invitation to a role, whose account's provider holds no
 * address, takes the one typed and compared with the invitation's, and says so with `byLink`. Such a claim
 * never links an imported person (docs/hardening.md, review H6, P1-S5.2; migrations/0077_invitation_accept.sql):
 * the account gets or keeps a person of its own, and the address is recorded for it as the link verified it.
 * An address verified by a link gives way to the provider: a claim without `byLink` sets the other person's
 * contact back to unverified and goes on (migrations/0078_address_by_link.sql).
 * The person who applied with a code and without an account (code.ts; migrations/0081_one_page_application.sql)
 * is found by the provider's verified address as an imported one is, and gets the account.
 * The function runs before the guard knows the person (P-134), so it needs no context.
 */
import { type Locale, isLocale } from '@platform/i18n';

import { ApplyError, SuspendedPersonError } from './errors.ts';

/** What the functions of this module send statements through: a connection, or one in a context. */
interface Client {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
}

/** The constraint `claim_person` names when another person holds the address verified. */
const HELD = 'person_contact_verified_email';

/** The SQLSTATE of a unique violation. */
const UNIQUE_VIOLATION = '23505';

/** What `claim_person` refuses a suspended person with (0080_loose_ends.sql). */
const SUSPENDED = 'person_suspended';
const INSUFFICIENT_PRIVILEGE = '42501';

function isRefusal(error: unknown, state: string, name: string): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === state && constraint === name;
}

/**
 * The id of the account's person, made or linked when there is none, or `null` when there is none and no
 * names were given to make one. An address another person holds verified, by the provider, or by a link when
 * this claim is by a link too, is refused as `email-held`, an `ApplyError` that holds no address; so is a
 * suspended person's account or address, as a `SuspendedPersonError`. Any other refusal of the database is
 * thrown as it came.
 */
export async function claimPerson(
  client: Client,
  a: {
    sub: string;
    email: string;
    givenName?: string | undefined;
    familyName?: string | undefined;
    locale: Locale;
    /** The address was typed on an invitation's page, not given by the provider: no imported person is linked. */
    byLink?: boolean | undefined;
  },
): Promise<string | null> {
  const locale: Locale = isLocale(a.locale) ? a.locale : 'en';
  let rows: unknown[];
  try {
    ({ rows } = await client.query(`select claim_person($1, $2, $3, $4, $5, $6)::text as person`, [
      a.sub,
      a.email,
      a.givenName ?? null,
      a.familyName ?? null,
      locale,
      a.byLink === true,
    ]));
  } catch (error) {
    // The database's own refusal names the constraint and never the address; it is replaced so that
    // nothing of the driver's error (the statement's values among its fields) travels further.
    if (isRefusal(error, UNIQUE_VIOLATION, HELD)) throw new ApplyError('email-held');
    if (isRefusal(error, INSUFFICIENT_PRIVILEGE, SUSPENDED)) throw new SuspendedPersonError();
    throw error;
  }
  const [row] = rows as { person: string | null }[];
  return row?.person ?? null;
}
