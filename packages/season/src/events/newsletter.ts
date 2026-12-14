/**
 * An event told to the newsletter's subscribers (docs/slices/P4-07.md, choice 9; COM-04, PUB-06): asked from
 * the event's page in the panel, in a context made for `events.manage` that reaches the event, as a season's
 * notice is asked from its state page. Only a public event the public site shows, not cancelled and not
 * begun, is told, once (`newsletter_event_notice_request` of 0058_more_gaps.sql); the notice goes out as a
 * campaign of the kind `newsletter` with the notice `event`, written by the delivery job from the event.
 * Raw SQL with bound values; refusals are `EventError`s.
 */
import { normalId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';

import { EventError, refusing } from './errors.ts';

/** The notice of an event as its page shows it. */
export interface EventNotice {
  state: 'draft' | 'scheduled' | 'sending' | 'sent';
  scheduledAt: Date | null;
  sentAt: Date | null;
  recipients: number;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function eventId(id: string): string {
  const normal = normalId(id);
  if (normal === undefined) throw new EventError('not_found');
  return normal;
}

/** Whether a database error is the refusal of an event that may not be told. */
function isNotTold(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === '23514' && constraint === 'newsletter_event_notice';
}

/**
 * Asks for the notice of the event `id`. True when one was made, false when one was asked before; refused
 * `not_public` for an event that is not public, not shown, cancelled or begun, `not_found` out of reach.
 */
export async function askEventNotice(client: Queryable, id: string): Promise<boolean> {
  const target = eventId(id);
  let made: string | null;
  try {
    const [row] = rowsOf<{ made: string | null }>(
      await refusing(async () =>
        client.query(`select newsletter_event_notice_request($1)::text as made`, [target]),
      ),
    );
    made = row?.made ?? null;
  } catch (error) {
    if (error instanceof EventError && error.code === 'invalid') throw new EventError('not_public');
    if (isNotTold(error)) throw new EventError('not_public');
    throw error;
  }
  if (made !== null) {
    await recordChange(client, {
      action: 'newsletter.notice',
      entity: 'campaign',
      entityId: made,
      fields: ['kind', 'notice', 'event_id', 'state', 'scheduled_at'],
    });
  }
  return made !== null;
}

/** The notice of the event `id`, or null when none was asked for (or the event is out of reach). */
export async function readEventNotice(client: Queryable, id: string): Promise<EventNotice | null> {
  const [row] = rowsOf<{
    state: EventNotice['state'];
    scheduled_at: Date | null;
    sent_at: Date | null;
    recipients: number;
  }>(
    await client.query(
      `select state, scheduled_at, sent_at, recipients from newsletter_event_notice($1)`,
      [eventId(id)],
    ),
  );
  if (row === undefined) return null;
  return {
    state: row.state,
    scheduledAt: row.scheduled_at,
    sentAt: row.sent_at,
    recipients: row.recipients,
  };
}
