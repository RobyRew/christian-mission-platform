/**
 * The `push-delivery` job (docs/slices/P2-12.md, choice 8): every 30 seconds, sends the notifications not
 * pushed yet to their people's devices. The kind runs in transactions of its own: the notifications are
 * taken in one, posted outside any, and what became of each device is written in a second, each under the
 * system context `push-delivery` (packages/email/src/notify/delivery.ts).
 */
import { withContext } from '@platform/db/context';
import { defineSchedule, PUSH_DELIVERY_JOB, type Schedule } from '@platform/db/queue';
import { claimPushes, recordPushes, sendPushes } from '@platform/email/notify/delivery';
import type { PushKeys } from '@platform/email/notify/webpush';

import type { JobHandler } from '../queue/kinds.ts';

export const PUSH_DELIVERY_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'push-delivery',
  kind: PUSH_DELIVERY_JOB,
  everySeconds: 30,
});

/**
 * Takes, posts and records one batch, and logs one `push round` line with how many devices were sent to and
 * how many were removed, when a batch held a push: a quiet round writes no line.
 */
export function pushHandler(keys: PushKeys): JobHandler<Record<string, never>> {
  return {
    kind: PUSH_DELIVERY_JOB,
    async handle(_job, { client, log }) {
      const now = new Date();
      const pushes = await withContext(client, { system: 'push-delivery' }, (inner) =>
        claimPushes(inner, now),
      );
      if (pushes.length === 0) return;
      const outcomes = await sendPushes(pushes, keys, { now });
      const { sent, removed } = await withContext(client, { system: 'push-delivery' }, (inner) =>
        recordPushes(inner, outcomes, now),
      );
      log.info('push round', { pushes: pushes.length, sent, removed });
    },
  };
}
