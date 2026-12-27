/**
 * The messages that wait for an answer (docs/slices/P1-22.md, 3.3 and 3.7; docs/slices/P1-23.md, section 10): how many
 * there are and the first of them, as Today draws them. What waits is said once, in the store of the inbox
 * (`TO_ANSWER`), so that the number on Today, the one on Messages and the heading "To answer" are the same messages. The
 * context is the inbox's, which gives a person the messages they may answer.
 */
import { TO_ANSWER } from '@platform/contact/inbox';

import type { Name, Queryable } from './counts.ts';

export interface MessageRow {
  id: string;
  name: string;
  kind: 'message' | 'location';
  /** The subject its writer chose: its key, and its name where somebody gave it one. */
  route: string;
  label: Name | null;
  /** The place offered, for a location. */
  place: string | null;
  sentOn: Date;
}

/** Counting gives no row's content, so no read is recorded. */
export async function countToAnswer(client: Queryable): Promise<number> {
  const { rows } = await client.query(
    `select count(*)::integer as count from contact_message m where ${TO_ANSWER}`,
  );
  const [row] = rows as { count?: unknown }[];
  return typeof row?.count === 'number' ? row.count : 0;
}

/** The first `most` of them, whoever waits longest first, and with them the one that lies open beside the list. */
export async function toAnswerRows(
  client: Queryable,
  most: number,
  open?: string,
): Promise<MessageRow[]> {
  const { rows } = await client.query(
    `select id, name, kind, route, label, place, "sentOn"
       from (
         select m.id::text as id, m.name, m.kind, m.route, r.label, p.place, m.created_at as "sentOn",
                row_number() over (order by m.created_at, m.id) as at
           from contact_message m
           join contact_route r on r.key = m.route
           left join location_proposal p on p.message_id = m.id
          where ${TO_ANSWER}
       ) waiting
      where at <= $1 or id = $2
      order by at`,
    [most, open?.toLowerCase() ?? null],
  );
  return rows as MessageRow[];
}
