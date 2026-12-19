/**
 * The confirmation of the newsletter box's addresses (docs/slices/P1-S3.md, decisions 7 and 9 to 13; PUB-11).
 *
 * - The job `newsletter-confirm` takes the waiting requests of the box, oldest first, and for each, behind a
 *   savepoint of its own: makes a pending subscription of the address or takes the request into the pending
 *   one (a confirmed subscription is left as it is and sent nothing); decides by `planConfirmation` whether
 *   to send; to send, makes a link's token, keeps its SHA-256 with its expiry, and queues the email
 *   `newsletter.confirm` with a link to leave in its footer; records what it changed; removes the request.
 * - The page of a confirmation link uses its token through `confirm_newsletter`, under the same context.
 *
 * No token is stored as it stands in a link. Raw SQL with bound values only.
 */
import { createHash, randomBytes } from 'node:crypto';

import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';
import { isLocale, type Locale, type MessageKey, translate } from '@platform/i18n';

import { renderLayout } from '../layout.ts';
import { parseQueuedMessage } from '../message.ts';
import { enqueue } from '../outbox.ts';
import type { TemplateSettings } from '../settings.ts';
import { newToken, tokenHash, unsubscribeLink } from './unsubscribe.ts';

/** The most confirmation emails one address receives in a UTC day (PUB-11, 04 §2). */
export const CONFIRMS_PER_DAY = 3;
/** A pending subscription whose link is younger than this gets no new one: the first is still valid. */
export const CONFIRM_GAP_MINUTES = 10;
/** How long a confirmation link is accepted. */
export const CONFIRM_HOURS = 48;
/** The most requests one run takes. */
export const CONFIRM_BATCH = 50;

/** The path of the confirmation page of `app`. */
export const CONFIRM_PATH = '/newsletter/confirm';

/** The kind of the email in the outbox. */
export const CONFIRM_KIND = 'newsletter.confirm';

/** The consent a request of the box was given under, as `consent_ref` holds it. */
export function boxConsentRef(version: string): string {
  return `text:newsletter.consent@${version}`;
}

/** The address of a confirmation link: the page of `app`, the token, and the subscriber's language. */
export function confirmLink(appOrigin: string, token: string, locale: Locale): string {
  const url = new URL(CONFIRM_PATH, appOrigin);
  url.searchParams.set('t', token);
  url.searchParams.set('lang', locale);
  return url.href;
}

/** A UTC day as `YYYY-MM-DD`. */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** What the plan reads of a pending subscription and of the address's sendings of the day. */
export interface PendingLink {
  /** When the latest confirmation was queued, if ever. */
  sentAt: Date | null;
  /** When the latest link stops being accepted, if one is live. */
  expiresAt: Date | null;
  /** How many confirmations the address was sent on the UTC day of `now`, across all its subscriptions. */
  sentToday: number;
}

/**
 * Whether to queue a confirmation now: `send`; `gap` when the latest link is live and younger than
 * `CONFIRM_GAP_MINUTES` (a double press spends nothing of the cap); `cap` when the address had
 * `CONFIRMS_PER_DAY` today. A request over either is dropped, never kept for later.
 */
export function planConfirmation(link: PendingLink, now: Date): 'send' | 'gap' | 'cap' {
  if (
    link.sentAt !== null &&
    link.expiresAt !== null &&
    link.expiresAt.getTime() > now.getTime() &&
    now.getTime() - link.sentAt.getTime() < CONFIRM_GAP_MINUTES * 60_000
  ) {
    return 'gap';
  }
  if (link.sentToday >= CONFIRMS_PER_DAY) return 'cap';
  return 'send';
}

/** The message keys of the email. */
const WORDS = {
  subject: 'newsletter.mail.confirm.subject',
  heading: 'newsletter.mail.confirm.heading',
  p1: 'newsletter.mail.confirm.p1',
  p2: 'newsletter.mail.confirm.p2',
  action: 'newsletter.mail.confirm.action',
  footer: 'newsletter.mail.confirm.footer',
} as const satisfies Record<string, MessageKey>;

/**
 * The email in `locale`: one heading, two paragraphs, the button to the confirmation page and, in the footer,
 * the link to leave. The subject names the organisation, never the address.
 */
export function confirmMessage(options: {
  recipient: string;
  locale: Locale;
  settings: TemplateSettings;
  confirm: string;
  leave: string;
}): ReturnType<typeof parseQueuedMessage> {
  const { locale, settings } = options;
  const say = (key: MessageKey): string =>
    translate(locale, key, { organisation: settings.orgName });
  const layout = renderLayout({
    locale,
    orgName: settings.orgName,
    heading: say(WORDS.heading),
    paragraphs: [say(WORDS.p1), say(WORDS.p2)],
    action: { label: say(WORDS.action), href: options.confirm },
    footerLink: { label: say(WORDS.footer), href: options.leave },
    allowedOrigins: settings.allowedOrigins,
  });
  return parseQueuedMessage({
    priority: 'transactional',
    kind: CONFIRM_KIND,
    recipient: options.recipient,
    locale,
    subject: say(WORDS.subject),
    text: layout.text,
    html: layout.html,
  });
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

interface RequestRow {
  id: string;
  submission_id: string;
  email: string;
  locale: string;
  consent_version: string;
  created_at: Date;
}

interface LiveRow {
  id: string;
  confirmed_at: Date | null;
  submission_id: string | null;
  confirm_sent_at: Date | null;
  confirm_expires_at: Date | null;
}

/** What one run did. */
export interface ConfirmRun {
  /** Requests taken and removed. */
  taken: number;
  /** Confirmation emails queued. */
  sent: number;
  /** Requests that sent nothing: a confirmed address, the gap, the cap, or a form posted twice. */
  quiet: number;
  /** Requests whose work failed and was rolled back; each was removed all the same. */
  failed: number;
}

/**
 * One request: the subscription it makes or changes, and its email when the plan sends one. Gives whether an
 * email was queued.
 */
async function takeRequest(
  client: Queryable,
  request: RequestRow,
  settings: TemplateSettings,
  now: Date,
): Promise<boolean> {
  const locale: Locale = isLocale(request.locale) ? request.locale : 'en';
  const consent = boxConsentRef(request.consent_version);
  const [live] = rowsOf<LiveRow>(
    await client.query(
      `select id::text as id, confirmed_at, submission_id::text as submission_id, confirm_sent_at,
              confirm_expires_at
         from newsletter_subscription
        where email = $1 and unsubscribed_at is null
          for update`,
      [request.email],
    ),
  );

  // A confirmed subscription is the subscriber's: a stranger's request changes nothing of it.
  if (live !== undefined && live.confirmed_at !== null) return false;
  // The same drawing of the form posted twice within its day is one request.
  if (live?.submission_id === request.submission_id) return false;

  let subscription: string;
  const written: string[] = ['locale', 'consent_ref', 'requested_at', 'submission_id'];
  if (live === undefined) {
    const [made] = rowsOf<{ id: string }>(
      await client.query(
        `insert into newsletter_subscription
           (email, locale, source, consent_ref, requested_at, submission_id)
         values ($1, $2, 'box', $3, $4, $5)
         returning id::text as id`,
        [request.email, locale, consent, request.created_at, request.submission_id],
      ),
    );
    if (made === undefined) throw new Error('The subscription was not made');
    subscription = made.id;
  } else {
    subscription = live.id;
    await client.query(
      `update newsletter_subscription
          set locale = $2, consent_ref = $3, requested_at = $4, submission_id = $5
        where id = $1`,
      [subscription, locale, consent, request.created_at, request.submission_id],
    );
  }

  const today = utcDay(now);
  const [counted] = rowsOf<{ sent: number }>(
    await client.query(
      `select coalesce(sum(confirm_count), 0)::int as sent
         from newsletter_subscription
        where email = $1 and confirm_day = $2::date`,
      [request.email, today],
    ),
  );
  const plan = planConfirmation(
    {
      sentAt: live?.confirm_sent_at ?? null,
      expiresAt: live?.confirm_expires_at ?? null,
      sentToday: counted?.sent ?? 0,
    },
    now,
  );

  let sent = false;
  if (plan === 'send') {
    const token = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(token, 'utf8').digest();
    const expires = new Date(now.getTime() + CONFIRM_HOURS * 3_600_000);
    await client.query(
      `update newsletter_subscription
          set confirm_hash = $2, confirm_expires_at = $3, confirm_sent_at = $4,
              confirm_count = case when confirm_day = $5::date then confirm_count + 1 else 1 end,
              confirm_day = $5::date
        where id = $1`,
      [subscription, hash, expires, now, today],
    );
    written.push(
      'confirm_hash',
      'confirm_expires_at',
      'confirm_sent_at',
      'confirm_day',
      'confirm_count',
    );
    const leave = newToken();
    await client.query(
      `insert into mail_unsubscribe (token_hash, subscription_id) values ($1, $2)`,
      [tokenHash(leave), subscription],
    );
    await enqueue(
      client,
      confirmMessage({
        recipient: request.email,
        locale,
        settings,
        confirm: confirmLink(settings.appOrigin, token, locale),
        leave: unsubscribeLink(settings.appOrigin, leave, locale),
      }),
    );
    sent = true;
  }

  await recordChange(client, {
    action: sent ? 'newsletter.confirmation' : 'newsletter.request',
    entity: 'newsletter_subscription',
    entityId: subscription,
    fields: live === undefined ? ['email', 'source', ...written] : written,
  });
  return sent;
}

/**
 * One run of the job, in its transaction under `newsletter-confirm`: up to `CONFIRM_BATCH` requests, oldest
 * first, each behind a savepoint; a request whose work fails is rolled back to it and removed all the same,
 * so that one row cannot hold the others back. `onFailure` hears the request's id and the error.
 */
export async function confirmRequests(
  client: Queryable,
  settings: TemplateSettings,
  options: { now?: Date; onFailure?: (request: string, error: unknown) => void } = {},
): Promise<ConfirmRun> {
  const now = options.now ?? new Date();
  // The box's submission ids stay known for two days after their request is taken, so that a form token
  // posted again is a duplicate (hardening review H5, P1-S3.1); the older ones are forgotten here.
  await client.query('select newsletter_submissions_forget()');
  const requests = rowsOf<RequestRow>(
    await client.query(
      `select id::text as id, submission_id::text as submission_id, email, locale, consent_version,
              created_at
         from newsletter_request
        order by created_at, id
        limit $1
          for update skip locked`,
      [CONFIRM_BATCH],
    ),
  );
  const run: ConfirmRun = { taken: 0, sent: 0, quiet: 0, failed: 0 };
  for (const request of requests) {
    await client.query('savepoint newsletter_request');
    try {
      const sent = await takeRequest(client, request, settings, now);
      await client.query('release savepoint newsletter_request');
      if (sent) run.sent += 1;
      else run.quiet += 1;
    } catch (error) {
      await client.query('rollback to savepoint newsletter_request');
      run.failed += 1;
      options.onFailure?.(request.id, error);
    }
    await client.query(`delete from newsletter_request where id = $1`, [request.id]);
    run.taken += 1;
  }
  return run;
}

/** What a confirmation link's post gave. */
export type ConfirmOutcome = 'confirmed' | 'expired' | 'unknown';

/** A token as it stands in a link: 43 characters of base64url. */
export function isLinkToken(value: string): boolean {
  return tokenHash(value) !== undefined;
}

/**
 * Uses the token of a confirmation link under `newsletter-confirm`, and records a confirmation. A text that is
 * no token is `unknown` without a call.
 */
export async function useConfirmation(client: Queryable, token: string): Promise<ConfirmOutcome> {
  const hash = tokenHash(token);
  if (hash === undefined) return 'unknown';
  const [row] = rowsOf<{ outcome: string; subscription: string | null }>(
    await client.query(
      `select outcome, subscription::text as subscription from confirm_newsletter($1)`,
      [hash],
    ),
  );
  if (row?.outcome === 'confirmed' && row.subscription !== null) {
    await recordChange(client, {
      action: 'newsletter.confirm',
      entity: 'newsletter_subscription',
      entityId: row.subscription,
      fields: ['confirmed_at', 'confirm_hash', 'confirm_expires_at'],
    });
    return 'confirmed';
  }
  return row?.outcome === 'expired' ? 'expired' : 'unknown';
}
