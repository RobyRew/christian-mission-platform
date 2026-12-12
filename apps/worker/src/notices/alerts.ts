/**
 * The `contact-alerts` job (docs/slices/P1-14.md, decisions 19 to 22, and "The contract of parts 2a and 2b",
 * 11, 12, 14 and 15): every minute, tells the people who may open a new contact message that messages wait in
 * the inbox, with their count and nothing of them.
 *
 * Everything runs in the job's transaction, under the system context `contact-alert`, which reads of a
 * message its addressee, its time and whether it is spam. Who is told is `inboxReaders`'s to say, when and
 * with what count `planAlerts`'s, and `queueAlert` writes the recipient's state with the message.
 */
import type { PoolClient } from '@platform/db/client';
import type { Queryable } from '@platform/db/context';
import {
  CONTACT_ALERTS_JOB,
  defineSchedule,
  errorSummary,
  type Schedule,
} from '@platform/db/queue';
import {
  type AlertState,
  FIRST_ALERT_HOURS,
  planAlerts,
  queueAlert,
} from '@platform/email/notices/alerts';
import { inboxReaders, type Recipient } from '@platform/email/notices/recipients';
import type { TemplateSettings } from '@platform/email/settings';

import type { JobHandler } from '../queue/kinds.ts';

/** Every minute: the first message of a quiet inbox is told within one (decision 20). */
export const CONTACT_ALERTS_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'contact-alerts',
  kind: CONTACT_ALERTS_JOB,
  everySeconds: 60,
});

/** Takes turns: two alerts at the same moment would each read the states without the other's. */
const ALERTS_LOCK = `select pg_advisory_xact_lock(hashtextextended('contact_alerts', 0))`;

/** The savepoint each recipient's alert is queued under. */
const SAVEPOINT = 'contact_alert';

/** The state of a person who was never alerted. */
const NEVER: AlertState = { alertedUntil: null, lastSentAt: null, day: null, sentOnDay: 0 };

type Addressee = { person: string } | { role: string };

interface Messages {
  addressee: Addressee;
  messages: { createdAt: Date }[];
}

interface Waiting {
  recipient: Recipient;
  messages: { createdAt: Date }[];
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/**
 * The times of the messages of the last `FIRST_ALERT_HOURS` hours, by whom they are addressed to, without
 * the ones marked as spam. An older message is not counted for anyone, however long ago their last alert.
 */
async function recentMessages(client: Queryable, now: Date): Promise<Messages[]> {
  const rows = rowsOf<{ person: string | null; role: string | null; times: Date[] }>(
    await client.query(
      `select addressed_person::text as person, addressed_role as role,
              array_agg(created_at order by created_at) as times
       from contact_message
       where spam_at is null and created_at > $1::timestamptz - $2::integer * interval '1 hour'
       group by addressed_person, addressed_role`,
      [now.toISOString(), FIRST_ALERT_HOURS],
    ),
  );
  return rows.flatMap(({ person, role, times }): Messages[] => {
    const messages = times.map((createdAt) => ({ createdAt }));
    // The table holds exactly one of the two.
    if (person !== null) return [{ addressee: { person }, messages }];
    return role === null ? [] : [{ addressee: { role }, messages }];
  });
}

/** The alert state of each person who has one. */
async function statesOf(
  client: Queryable,
  persons: readonly string[],
): Promise<Map<string, AlertState>> {
  const rows = rowsOf<AlertState & { person: string }>(
    await client.query(
      `select person_id::text as person, alerted_until as "alertedUntil", last_sent_at as "lastSentAt",
              to_char(day, 'YYYY-MM-DD') as day, sent_on_day::integer as "sentOnDay"
       from notification_state
       where kind = 'contact_alert' and person_id = any($1::uuid[])`,
      [persons],
    ),
  );
  return new Map(rows.map(({ person, ...state }) => [person, state]));
}

/**
 * Queues one recipient's alert under a savepoint. A refusal (a message out of form, a row the database does
 * not take) is undone to it, and its error is given back, so that the transaction goes on with the next
 * recipient. A rollback that fails is thrown: the transaction is then lost.
 */
async function queueApart(
  client: PoolClient,
  queue: () => Promise<string>,
): Promise<{ refused: unknown } | undefined> {
  await client.query(`savepoint ${SAVEPOINT}`);
  try {
    await queue();
  } catch (error) {
    await client.query(`rollback to savepoint ${SAVEPOINT}`);
    return { refused: error };
  }
  await client.query(`release savepoint ${SAVEPOINT}`);
  return undefined;
}

/**
 * Queues the alerts that are due. The messages of every addressee a person answers for (the person, and each
 * role that opens the inbox) are one count for that person. The clock is the database's, which stamped the
 * messages.
 *
 * It logs one line with how many alerts were queued, when any was, and one for each refused, by its error's
 * name and code.
 */
export function alertsHandler(settings: TemplateSettings): JobHandler<Record<string, never>> {
  return {
    kind: CONTACT_ALERTS_JOB,
    async handle(job, { client, log }) {
      await client.query(ALERTS_LOCK);
      const [clock] = rowsOf<{ now: Date }>(await client.query(`select now() as now`));
      const now = clock?.now ?? new Date();

      const waiting = new Map<string, Waiting>();
      for (const { addressee, messages } of await recentMessages(client, now)) {
        for (const recipient of await inboxReaders(client, addressee)) {
          const known = waiting.get(recipient.person);
          if (known === undefined)
            waiting.set(recipient.person, { recipient, messages: [...messages] });
          else known.messages.push(...messages);
        }
      }
      if (waiting.size === 0) return;

      const states = await statesOf(client, [...waiting.keys()]);
      let sent = 0;
      for (const [person, { recipient, messages }] of waiting) {
        const plan = planAlerts({ now, messages, state: states.get(person) ?? NEVER });
        if (!plan.send) continue;
        const outcome = await queueApart(client, () =>
          queueAlert(client, recipient, plan.count, settings, plan.alertedUntil, now),
        );
        if (outcome === undefined) sent += 1;
        else
          log.error('contact alert refused', { id: job.id, error: errorSummary(outcome.refused) });
      }
      if (sent > 0) log.info('contact alerts', { recipients: sent });
    },
  };
}
