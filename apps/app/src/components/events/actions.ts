/**
 * The posts of the events' pages (docs/slices/P2-07.md), each a form with `action`, run inside the page's
 * transaction through `@platform/season/events/*`, which refuses with an `EventError`: in the panel under
 * `events.manage`, for the feed link in the person's own context. Each gives the word of the line `?done=`
 * shows after it. A post that names no action of its page is `UnknownAction` (400).
 */
import type { Queryable } from '@platform/db/context';
import {
  addEvent,
  eventChoices,
  removeEvent,
  saveEvent,
  setCancelled,
} from '@platform/season/events/events';
import { issueFeedLink, revokeFeedLink } from '@platform/season/events/feed';
import { askEventNotice } from '@platform/season/events/newsletter';
import { type EventValues, readEvent, readVersion } from '@platform/season/events/input';

import { UnknownAction } from '../staff/form.ts';

/** An event's form read against the teams the reader may aim at, whose season a team's event takes. */
async function eventValues(client: Queryable, form: URLSearchParams): Promise<EventValues> {
  const { teams } = await eventChoices(client);
  return readEvent(
    (field) => form.get(field),
    (team) => teams.find((choice) => choice.id === team)?.season,
  );
}

/** The post of the new event's page: adds it, and gives its id. */
export async function performNewEvent(
  client: Queryable,
  form: URLSearchParams,
): Promise<{ done: string; id: string }> {
  if (form.get('action') !== 'event.add') throw new UnknownAction();
  const id = await addEvent(client, await eventValues(client, form));
  return { done: 'event.add', id };
}

/**
 * A post of an event's page: save, cancel, restore or remove what the reader read at a version; or tell the
 * newsletter's subscribers of a public event (docs/slices/P4-07.md, choice 9), which answers
 * `event.newsletterBefore` when they were told already.
 */
export async function performEventAction(
  client: Queryable,
  id: string,
  form: URLSearchParams,
): Promise<string> {
  const action = form.get('action');
  switch (action) {
    case 'event.save':
      await saveEvent(client, {
        id,
        expected: readVersion(form.get('expected')),
        values: await eventValues(client, form),
      });
      return action;
    case 'event.cancel':
    case 'event.restore':
      await setCancelled(client, {
        id,
        expected: readVersion(form.get('expected')),
        cancelled: action === 'event.cancel',
      });
      return action;
    case 'event.remove':
      await removeEvent(client, { id, expected: readVersion(form.get('expected')) });
      return action;
    case 'event.newsletter':
      return (await askEventNotice(client, id)) ? action : 'event.newsletterBefore';
    default:
      throw new UnknownAction();
  }
}

/**
 * A post of the feed link's page: make a new link, which revokes the one before and is given back once, or
 * revoke the live one.
 */
export async function actOnFeed(
  client: Queryable,
  form: URLSearchParams,
): Promise<{ done: 'issued'; token: string } | { done: 'revoked' }> {
  switch (form.get('action')) {
    case 'feed.issue':
      return { done: 'issued', token: await issueFeedLink(client) };
    case 'feed.revoke':
      await revokeFeedLink(client);
      return { done: 'revoked' };
    default:
      throw new UnknownAction();
  }
}
