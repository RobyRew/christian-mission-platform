/**
 * The alert of new contact messages (docs/slices/P1-14.md, decisions 19, 20 and 22, and
 * "src/notices/alerts.ts"): when to send one, what it says, and how it is queued.
 *
 * `planAlerts` is a pure function over the times of the messages addressed to one recipient and that
 * recipient's state: it sends when messages came after the newest one the last alert covered (in the last
 * `FIRST_ALERT_HOURS` hours for a first alert), the last alert is at least `ALERT_GAP_MINUTES` old and
 * fewer than `ALERTS_PER_DAY` alerts went that UTC day. The bounds keep a wave of messages from spending
 * the 20 messages a day one address may receive (P-146) on alerts alone.
 *
 * `alertMessage` says that new messages wait in the inbox, with their count and one button to the inbox.
 * It is given a count and nothing of a message, so neither the sender, nor their address, nor the subject,
 * nor the text can reach the provider (04 §4.9, §5).
 *
 * `queueAlert` writes the recipient's `notification_state` and queues the alert, on the client it is
 * given, under the system context `contact-alert`; the table's policy refuses every other context.
 */
import type { Queryable } from '@platform/db/context';
import { type MessageKey, translate } from '@platform/i18n';

import { renderLayout } from '../layout.ts';
import type { QueuedMessage } from '../message.ts';
import { enqueue } from '../outbox.ts';
import type { TemplateSettings } from '../settings.ts';
import { TEMPLATES, wordsOf } from '../templates/catalogue.ts';
import { settingsLink } from './digest.ts';
import type { Recipient } from './recipients.ts';

// --- constants (decision 20) --------------------------------------------------------------------------

/** The least time between two alerts to one person. */
export const ALERT_GAP_MINUTES = 15;
/** The most alerts one person receives in a UTC day. */
export const ALERTS_PER_DAY = 10;
/** How far back a person's first alert counts messages. */
export const FIRST_ALERT_HOURS = 24;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const KEY = 'notice.contact_alert';

/** A person's row of `notification_state`, or its empty form when they were never alerted. */
export interface AlertState {
  /** The newest message the last alert counted. */
  alertedUntil: Date | null;
  lastSentAt: Date | null;
  /** The UTC day, as `YYYY-MM-DD`, that `sentOnDay` counts. */
  day: string | null;
  sentOnDay: number;
}

export type AlertPlan = { send: false } | { send: true; count: number; alertedUntil: Date };

/** The UTC day of a time, as `YYYY-MM-DD`. */
function utcDay(time: Date): string {
  return time.toISOString().slice(0, 10);
}

/**
 * Whether to alert one recipient now, and if so with what count and up to which message (decision 20). A
 * message counts when it came after `state.alertedUntil`, or, for a first alert, within the last
 * `FIRST_ALERT_HOURS` hours; `alertedUntil` moves to the newest message counted.
 */
export function planAlerts(input: {
  now: Date;
  messages: readonly { createdAt: Date }[];
  state: AlertState;
}): AlertPlan {
  const { now, messages, state } = input;
  const sentToday = state.day === utcDay(now) ? state.sentOnDay : 0;
  if (sentToday >= ALERTS_PER_DAY) return { send: false };
  if (
    state.lastSentAt !== null &&
    now.getTime() - state.lastSentAt.getTime() < ALERT_GAP_MINUTES * MINUTE
  ) {
    return { send: false };
  }

  const since = state.alertedUntil?.getTime() ?? now.getTime() - FIRST_ALERT_HOURS * HOUR;
  let count = 0;
  let newest: number | undefined;
  for (const message of messages) {
    const time = message.createdAt.getTime();
    if (time <= since) continue;
    count += 1;
    if (newest === undefined || time > newest) newest = time;
  }
  if (newest === undefined) return { send: false };
  return { send: true, count, alertedUntil: new Date(newest) };
}

/** The contact inbox of the staff application (P1-09's path to confirm). */
function inboxLink(settings: TemplateSettings): string {
  return `${settings.appOrigin}/admin/inbox`;
}

/** The alert for one recipient: the count of messages waiting and one button to the inbox. */
export function alertMessage(
  recipient: Recipient,
  count: number,
  settings: TemplateSettings,
): QueuedMessage {
  const { locale } = recipient;
  const words = wordsOf(KEY);
  const say = (key: MessageKey, values?: Readonly<Record<string, string>>): string =>
    translate(locale, key, values);

  const paragraphs = [
    ...words.paragraphs.map((key) => say(key)),
    say('email.notice.alert.count', { count: new Intl.NumberFormat(locale).format(count) }),
  ];
  // The catalogue marks the alert's action as required, so its words carry a label.
  const actionLabel = words.action === undefined ? '' : say(words.action);

  const { html, text } = renderLayout({
    locale,
    orgName: settings.orgName,
    preheader: say(words.preheader),
    heading: say(words.heading),
    paragraphs,
    action: { label: actionLabel, href: inboxLink(settings) },
    footerLink: { label: say('email.notice.footerLink'), href: settingsLink(settings) },
    allowedOrigins: settings.allowedOrigins,
  });

  return {
    priority: TEMPLATES[KEY].priority,
    kind: KEY,
    recipient: recipient.address,
    locale,
    subject: say(words.subject),
    text,
    html,
  };
}

/**
 * Records the alert in the recipient's `notification_state` (the newest message it covers, when it went,
 * and the count of that UTC day, which starts again at 1 on a new day) and queues it; returns the outbox
 * id. The state is written first, so that under a context the table's policy refuses nothing reaches the
 * outbox even when the caller holds no transaction. It begins no transaction of its own: the caller's
 * `withContext` commits both or neither.
 */
export async function queueAlert(
  client: Queryable,
  recipient: Recipient,
  count: number,
  settings: TemplateSettings,
  alertedUntil: Date,
  now: Date,
): Promise<string> {
  const message = alertMessage(recipient, count, settings);
  await client.query(
    `insert into notification_state (person_id, kind, alerted_until, last_sent_at, day, sent_on_day)
     values ($1::uuid, 'contact_alert', $2, $3, $4::date, 1)
     on conflict (person_id, kind) do update set
       alerted_until = excluded.alerted_until,
       last_sent_at = excluded.last_sent_at,
       sent_on_day = case when notification_state.day = excluded.day
                          then notification_state.sent_on_day + 1 else 1 end,
       day = excluded.day`,
    [recipient.person, alertedUntil, now, utcDay(now)],
  );
  return enqueue(client, message);
}
