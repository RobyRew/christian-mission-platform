/**
 * What the page of a message draws, read for both of its addresses: `/messages/<id>`, which opens it, and
 * `/admin/inbox/<id>`, where its forms post and a refused one is drawn again (docs/slices/P1-23.md, section 4). The
 * message is read once for a drawing, since a read is recorded, with the list beside it in the same transaction, or
 * with what waits when it was opened from Today.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { Locale, Translate } from '@platform/i18n';

import { portalPerson } from '../../portal/person.ts';
import { isFromToday } from '../today/from.ts';
import { signatureOf } from './actions.ts';
import { besideToday, type TodayBeside } from './beside.ts';
import { viewOf } from './filter.ts';
import { asInbox, type InboxList, loadMessage, type MessagePage } from './load.ts';
import { type PlacesOf, readPlaces } from './places.ts';

export interface MessageScreen {
  page: MessagePage;
  /** The inbox's own list; none for a message opened from Today. */
  list: InboxList | undefined;
  today: TodayBeside | undefined;
  /** What an offer of a place needs of the places. */
  places: PlacesOf | undefined;
  /** The lines the server writes under an answer. */
  signature: string[];
}

/** The lines under an answer of the person of this session. */
export async function ownSignature(locals: App.Locals): Promise<string[]> {
  return signatureOf((await portalPerson(locals))?.name, locals.settings);
}

/** The message with this id and what stands beside it; `null` when the reader's context does not see it. */
export async function readMessageScreen(
  locals: App.Locals,
  actor: Actor,
  id: string,
  { url, locale, t }: { url: URL; locale: Locale; t: Translate },
): Promise<MessageScreen | null> {
  const { pool } = locals.services();
  const fromToday = isFromToday(url);
  const found = await asInbox(pool, actor, (client) =>
    loadMessage(client, id, fromToday ? undefined : viewOf(url)),
  );
  if (found === null) return null;
  return {
    ...found,
    today: fromToday ? await besideToday(locals, actor, id, { url, locale }) : undefined,
    places: await readPlaces(pool, actor, found.page.message, t, {
      requestId: locals.requestId,
      page: 'inbox.message',
    }),
    signature: await ownSignature(locals),
  };
}
