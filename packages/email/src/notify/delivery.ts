/**
 * The web push of notifications (docs/slices/P2-12.md, choices 6 and 8), in three steps the worker's
 * `push-delivery` job takes, so that no transaction is open while a push service is waited for:
 *
 * 1. `claimPushes`, in a transaction under the system context `push-delivery`: takes the oldest
 *    notifications not pushed yet, marks them pushed, and gives each with its person's devices; one older
 *    than a day, or of a person who is suspended (`push_receiver`, 0076), is marked and not given. A
 *    suspended person's devices are kept for the day the suspension is lifted.
 * 2. `sendPushes`, outside a transaction: posts each to each device, a few at a time.
 * 3. `recordPushes`, in a second transaction under the same context: a device that took its push is
 *    marked sent with no failure; a failure is counted, and at five in a row the device is removed; a device
 *    that is gone (404, 410) or that this build does not post to is removed.
 *
 * A push is a hint (choice 8): it is sent once, and a crash between the steps loses it; the list keeps the
 * notification. Its payload holds a sentence of its kind in the device's language and the address that
 * opens it, never what happened.
 */
import type { Queryable } from '@platform/db/context';
import { isLocale, type Locale, translate } from '@platform/i18n';

import { isNotifyKind, type NotifyKind } from './kinds.ts';
import { type PushKeys, type PushResult, sendPush, type SendOptions } from './webpush.ts';

/** The most notifications a run takes. */
export const PUSH_BATCH = 50;
/** How many posts are in flight at once. */
const IN_FLIGHT = 10;
/** Failures in a row after which a device is removed. */
export const MOST_FAILURES = 5;
/** How old a notification may be and still be pushed, in hours. */
export const PUSH_HOURS = 24;

/** One push to make: a notification and one device of its person. */
export interface ClaimedPush {
  notification: string;
  kind: NotifyKind;
  device: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  locale: Locale;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/**
 * Takes what is due and gives the pushes to make. A notice of a suspended person is marked and given to no
 * device (`push_receiver`, 0076): before, a notice written before the suspension was pushed to the devices
 * they had stored.
 */
export async function claimPushes(
  client: Queryable,
  now: Date,
  most: number = PUSH_BATCH,
): Promise<ClaimedPush[]> {
  const rows = rowsOf<{
    notification: string;
    kind: string;
    device: string | null;
    endpoint: string | null;
    p256dh: string | null;
    auth: string | null;
    locale: string | null;
  }>(
    await client.query(
      `with due as (
         select id, person_id, kind, created_at
           from notification
          where pushed_at is null
          order by created_at, id
          limit $1
          for update skip locked
       ), marked as (
         update notification n set pushed_at = $2::timestamptz from due where n.id = due.id
       )
       select due.id::text as notification, due.kind, s.id::text as device, s.endpoint, s.p256dh, s.auth,
              s.locale
         from due
         join push_subscription s on s.person_id = due.person_id
        where due.created_at > $2::timestamptz - $3::integer * interval '1 hour'
          and push_receiver(due.person_id)
        order by due.created_at, due.id, s.id`,
      [most, now.toISOString(), PUSH_HOURS],
    ),
  );
  return rows.flatMap((row): ClaimedPush[] => {
    const { device, endpoint, p256dh, auth, locale } = row;
    if (device === null || endpoint === null || p256dh === null || auth === null) return [];
    if (!isNotifyKind(row.kind)) return [];
    return [
      {
        notification: row.notification,
        kind: row.kind,
        device,
        endpoint,
        p256dh,
        auth,
        locale: isLocale(locale) ? locale : 'en',
      },
    ];
  });
}

/** The message of a push: a sentence of its kind, the address that opens it, and its tag. */
export function pushMessage(push: Pick<ClaimedPush, 'notification' | 'kind' | 'locale'>): string {
  return JSON.stringify({
    title: translate(push.locale, 'notifications.push.heading'),
    body: translate(push.locale, `notifications.push.${push.kind}`),
    url: `/notifications/${push.notification}`,
    tag: push.notification,
  });
}

/** What became of each device's pushes, by the device's id. */
export type PushOutcomes = Map<string, PushResult>;

/**
 * Posts every push, `IN_FLIGHT` at a time. A device that took one push and failed another counts as failed;
 * one that is gone stays gone.
 */
export async function sendPushes(
  pushes: readonly ClaimedPush[],
  keys: PushKeys,
  options: SendOptions & { send?: typeof sendPush },
): Promise<PushOutcomes> {
  const send = options.send ?? sendPush;
  const outcomes: PushOutcomes = new Map();
  const rank: Readonly<Record<PushResult, number>> = { sent: 0, failed: 1, refused: 2, gone: 3 };
  for (let start = 0; start < pushes.length; start += IN_FLIGHT) {
    const slice = pushes.slice(start, start + IN_FLIGHT);
    const results = await Promise.all(
      slice.map((push) =>
        send(push, new TextEncoder().encode(pushMessage(push)), keys, {
          now: options.now,
          ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
        }),
      ),
    );
    slice.forEach((push, index) => {
      const result = results[index] ?? 'failed';
      const before = outcomes.get(push.device);
      if (before === undefined || rank[result] > rank[before]) outcomes.set(push.device, result);
    });
  }
  return outcomes;
}

/** Writes what became of each device. */
export async function recordPushes(
  client: Queryable,
  outcomes: PushOutcomes,
  now: Date,
): Promise<{ sent: number; removed: number }> {
  const of = (wanted: readonly PushResult[]): string[] =>
    [...outcomes].filter(([, result]) => wanted.includes(result)).map(([device]) => device);
  const sent = of(['sent']);
  const failed = of(['failed']);
  const dead = of(['gone', 'refused']);
  if (sent.length > 0) {
    await client.query(
      `update push_subscription set sent_at = $2::timestamptz, failures = 0 where id = any($1::uuid[])`,
      [sent, now.toISOString()],
    );
  }
  if (failed.length > 0) {
    await client.query(
      `update push_subscription set failures = least(failures + 1, 100) where id = any($1::uuid[])`,
      [failed],
    );
  }
  const removed = (await client.query(
    `delete from push_subscription
      where id = any($1::uuid[]) or (id = any($2::uuid[]) and failures >= $3)`,
    [dead, failed, MOST_FAILURES],
  )) as { rowCount?: number | null };
  return { sent: sent.length, removed: removed.rowCount ?? 0 };
}
