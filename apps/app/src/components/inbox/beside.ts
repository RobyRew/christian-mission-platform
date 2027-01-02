/**
 * What stands beside a message, or a testimonial, opened from Today (`?from=today`; docs/slices/P1-22.md, 3.1 and 3.3):
 * what waits, as the list of Today draws it, and the way back to it. An application reads the same in
 * ../today/RecordBeside.astro. The names of the list are a reading of their own, recorded once (`readBeside` of
 * src/panel/queue/today.ts).
 */
import type { Actor } from '@platform/core/access/authorize';
import { type Locale, translator } from '@platform/i18n';

import { placeOf } from '../../panel/nav.ts';
import { QUEUE_KINDS } from '../../panel/queue/queue.ts';
import { readBeside } from '../../panel/queue/today.ts';
import { panelFrame } from '../../panel/season.ts';
import { DOOR_PATH } from '../door/paths.ts';
import { expensesHome } from '../finance/reach.ts';
import { materialsHome } from '../resource-editor/reach.ts';
import { withQuery } from '../staff/paths.ts';
import { type WaitingKind, waitingKinds } from '../today/waiting.ts';
import { messagePath } from './paths.ts';

export interface TodayBeside {
  /** What waits; `undefined` when it could not be read, and then nobody is named. */
  kinds: WaitingKind[] | undefined;
  /** Today itself, in the season it was left in. */
  href: string;
}

export async function besideToday(
  locals: App.Locals,
  actor: Actor,
  id: string,
  { url, locale }: { url: URL; locale: Locale },
  stands = placeOf('/messages/[id]', messagePath(id), { id }),
): Promise<TodayBeside> {
  const { season, carried } = await panelFrame(locals, actor, stands, url);
  const inFrame = season === undefined ? undefined : { id: season.id, carried };
  const queue = await readBeside(locals.services().pool, actor, season, locals.requestId, id);
  return {
    href: withQuery(DOOR_PATH, url, season !== undefined && carried ? { season: season.id } : {}),
    kinds:
      queue === undefined
        ? undefined
        : waitingKinds(queue, QUEUE_KINDS, {
            t: translator(locale),
            locale,
            url,
            season: inFrame,
            reminds: false,
            expenses: expensesHome(actor),
            materials: materialsHome(actor),
            now: new Date(),
          }),
  };
}
