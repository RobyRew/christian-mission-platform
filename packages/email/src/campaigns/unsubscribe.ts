/**
 * The unsubscribe links of campaigns and newsletters (docs/slices/P2-08.md, choice 8; COM-04; 02 §6). Each
 * message gets a token of its own: 32 random bytes in base64url in the link, their SHA-256 in
 * `mail_unsubscribe`. The job makes them under `campaign-delivery`; the link page of `app` reads and uses one
 * under `mail-unsubscribe`, through the two functions of 0039_campaigns.sql. No secret is needed to make or to
 * check one, and no token is stored as it stands in a link.
 */
import { createHash, randomBytes } from 'node:crypto';

import type { Queryable } from '@platform/db/context';
import { isLocale, type Locale } from '@platform/i18n';

/** The path of the link page of `app`. */
export const UNSUBSCRIBE_PATH = '/unsubscribe';

/** A token as it stands in a link: 43 characters of base64url. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** A new token for a link. */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** The SHA-256 of a token as it stands in a link, or undefined for a text that is no token. */
export function tokenHash(token: string): Buffer | undefined {
  if (!TOKEN.test(token)) return undefined;
  return createHash('sha256').update(token, 'utf8').digest();
}

/** The address of a link: the page of `app`, the token, and the reader's language. */
export function unsubscribeLink(appOrigin: string, token: string, locale: Locale): string {
  const url = new URL(UNSUBSCRIBE_PATH, appOrigin);
  url.searchParams.set('t', token);
  url.searchParams.set('lang', locale);
  return url.href;
}

/**
 * Makes the token of one message and stores its digest, for a person's campaigns or a subscription; gives the
 * link. Under `campaign-delivery`.
 */
export async function makeUnsubscribe(
  client: Queryable,
  options: {
    appOrigin: string;
    locale: Locale;
    campaign: string;
    person?: string | undefined;
    subscription?: string | undefined;
  },
): Promise<string> {
  const token = newToken();
  await client.query(
    `insert into mail_unsubscribe (token_hash, person_id, subscription_id, campaign_id)
     values ($1, $2, $3, $4)`,
    [tokenHash(token), options.person ?? null, options.subscription ?? null, options.campaign],
  );
  return unsubscribeLink(options.appOrigin, token, options.locale);
}

/** What a link stops: a person's campaigns or a subscription, in its reader's language, and whether used. */
export interface UnsubscribeView {
  kind: 'campaign' | 'newsletter';
  locale: Locale;
  used: boolean;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** What the token of a link stops, or undefined for a text that is no token of a message. */
export async function viewUnsubscribe(
  client: Queryable,
  token: string,
): Promise<UnsubscribeView | undefined> {
  const hash = tokenHash(token);
  if (hash === undefined) return undefined;
  const [row] = rowsOf<{ kind: 'campaign' | 'newsletter'; locale: string; used: boolean }>(
    await client.query(`select kind, locale, used from mail_unsubscribe_view($1)`, [hash]),
  );
  if (row === undefined) return undefined;
  return { kind: row.kind, locale: isLocale(row.locale) ? row.locale : 'en', used: row.used };
}

/** Uses the token of a link: `done` (also for one used before), or `unknown`. */
export async function useUnsubscribe(
  client: Queryable,
  token: string,
): Promise<'done' | 'unknown'> {
  const hash = tokenHash(token);
  if (hash === undefined) return 'unknown';
  const [row] = rowsOf<{ answer: string }>(
    await client.query(`select mail_unsubscribe_use($1) as answer`, [hash]),
  );
  return row?.answer === 'done' ? 'done' : 'unknown';
}
