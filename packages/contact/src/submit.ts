/**
 * What the public site writes and reads of the contact form (docs/slices/P1-09.md, decisions 3, 12 and 13;
 * 0018_contact.sql). `web` calls these on a connection of the role `web_ro`, which may execute
 * `submit_contact_message` and read the view `contact_route_public`, and nothing of the tables.
 *
 * Raw SQL with bound values only. A failure of the database is a `ContactStoreError` that carries the code
 * of the failure and nothing else (P-185): no `cause`, no value, no statement.
 */
import type { Queryable } from '@platform/db/context';
import type { Translated } from '@platform/forms/definition';
import type { Locale } from '@platform/i18n';

import type { ContactKind, LocationFields, MessageFields } from './fields.ts';

/** One post of a form, as `checkMessage` or `checkLocation` gave its fields. */
export interface Submission {
  /** The submission id of the form token (a UUID): a second post of one drawing is a `duplicate`. */
  id: string;
  kind: ContactKind;
  /** The language of the page, kept for the reply (I18N-02). */
  locale: Locale;
  /** `MessageFields` for a `message`, `LocationFields` for a `location`. */
  fields: MessageFields | LocationFields;
}

/** A route the contact form offers: its key, and its label, which is null for a built-in route without one. */
export interface PublicRoute {
  key: string;
  label: Translated | null;
}

/** The work of this module that failed, as the error's message names it. */
type StoreWork = 'submit' | 'routes';

/**
 * A write or a reading of the contact tables that failed (P-185). `code` is a SQLSTATE from the server
 * (`22023` for an argument the function refuses, `23514` for a check), a code of the system such as
 * `ECONNREFUSED`, or `null`. The driver's error is not its `cause`: the framework logs a thrown error with
 * its cause, and the driver's can quote a statement or a value the visitor typed.
 */
export class ContactStoreError extends Error {
  override readonly name = 'ContactStoreError';
  readonly code: string | null;

  constructor(code: string | null, work: StoreWork = 'submit') {
    super(`contact ${work} failed (${code ?? 'no code'})`);
    this.code = code;
  }
}

/** The code of a failure: a SQLSTATE or a code of the system, or `null`. */
function codeOf(error: unknown): string | null {
  return typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : null;
}

function rowsOf<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

/** The fields of a proposal as the function's `location` argument names them; an absent field is left out. */
function locationArgument(fields: LocationFields): string {
  return JSON.stringify({
    phone: fields.phone,
    country: fields.country,
    region: fields.region,
    place: fields.place,
    site: fields.site,
    site_detail: fields.siteDetail,
    aim: fields.aim,
    reason: fields.reason,
  });
}

/**
 * Stores a message or a proposal through `submit_contact_message`: `stored`, or `duplicate` when the
 * submission id was seen before, in which case nothing is stored. The function takes the route `location`
 * for every proposal and copies the route's addressee into the message (decision 3). Fields of the other
 * kind are passed as the database's nulls, and the function refuses them.
 */
export async function submitContact(
  client: Queryable,
  submission: Submission,
): Promise<'stored' | 'duplicate'> {
  const { fields } = submission;
  const message = submission.kind === 'message' && 'body' in fields ? fields : null;
  const location = submission.kind === 'location' && 'place' in fields ? fields : null;
  let outcome: unknown;
  try {
    const result = await client.query(
      `select submit_contact_message($1::uuid, $2, $3, $4, $5, $6, $7, $8::jsonb) as outcome`,
      [
        submission.id,
        submission.kind,
        message?.route ?? null,
        submission.locale,
        fields.name,
        fields.email,
        message?.body ?? null,
        location === null ? null : locationArgument(location),
      ],
    );
    outcome = rowsOf<{ outcome: unknown }>(result)[0]?.outcome;
  } catch (error) {
    throw new ContactStoreError(codeOf(error));
  }
  if (outcome === 'stored' || outcome === 'duplicate') return outcome;
  throw new ContactStoreError(null);
}

/**
 * The routes the contact form offers, in their order: the listed routes of `contact_route_public`, which
 * gives no addressee. The page shows a choice only when there is more than one.
 */
export async function readRoutes(client: Queryable): Promise<PublicRoute[]> {
  try {
    const result = await client.query(
      'select key, label from contact_route_public order by position, key',
    );
    return rowsOf<{ key: string; label: Translated | null }>(result).map((row) => ({
      key: row.key,
      label: row.label,
    }));
  } catch (error) {
    throw new ContactStoreError(codeOf(error), 'routes');
  }
}
