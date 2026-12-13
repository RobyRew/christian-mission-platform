/**
 * What the public site checks and writes of the newsletter box (docs/slices/P1-S3.md; PUB-11): one field, the
 * address, and one function, `submit_newsletter_request` (0046_newsletter_box_saved_views.sql), which `web_ro`
 * executes and which stores a request and reads nothing back. Whether the address is subscribed is never
 * asked here: the job of the confirmations decides what to send.
 *
 * Raw SQL with bound values only. A failure of the database is a `ContactStoreError` carrying its code alone.
 */
import type { Queryable } from '@platform/db/context';
import type { Locale } from '@platform/i18n';

import { checkAddress, type FieldError } from './fields.ts';
import { ContactStoreError } from './submit.ts';

/**
 * The version of the consent sentence drawn beside the box's button (`newsletter.consent` in three
 * languages). It is stored with each request; a change of those words moves it.
 */
export const NEWSLETTER_CONSENT_VERSION = '1';

/** The fields the newsletter form posts, in its order. */
export const NEWSLETTER_FIELDS: readonly string[] = ['email'];

/** The box's one field, checked. */
export interface NewsletterFields {
  /** Trimmed and in lower case, in the form of `MAIL_ADDRESS`, at most 254 characters. */
  email: string;
}

/** The address as `checkAddress` holds it: `blank` when empty, `address` when out of form. */
export function checkNewsletter(
  input: Readonly<Record<string, string>>,
): { fields: NewsletterFields } | { errors: FieldError[] } {
  const raw = typeof input['email'] === 'string' ? input['email'] : '';
  const checked = checkAddress(raw);
  if ('error' in checked) return { errors: [{ field: 'email', code: checked.error }] };
  return { fields: { email: checked.value } };
}

/** One sending of the box, as the guards passed it. */
export interface NewsletterSubmission {
  /** The submission id of the form token: a second post of one drawing is a `duplicate`. */
  id: string;
  email: string;
  /** The language of the page, for every later email (I18N-02). */
  locale: Locale;
}

/**
 * Stores a request through `submit_newsletter_request`: `stored`, or `duplicate` when the submission id was
 * seen before. The same work whatever the address, so the answer says nothing of a subscription.
 */
export async function submitNewsletter(
  client: Queryable,
  submission: NewsletterSubmission,
): Promise<'stored' | 'duplicate'> {
  let outcome: unknown;
  try {
    const result = await client.query(
      `select submit_newsletter_request($1::uuid, $2, $3, $4) as outcome`,
      [submission.id, submission.email, submission.locale, NEWSLETTER_CONSENT_VERSION],
    );
    outcome = (result as { rows: { outcome: unknown }[] }).rows[0]?.outcome;
  } catch (error) {
    throw new ContactStoreError(
      typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        typeof error.code === 'string'
        ? error.code
        : null,
    );
  }
  if (outcome === 'stored' || outcome === 'duplicate') return outcome;
  throw new ContactStoreError(null);
}
