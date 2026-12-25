/**
 * How many things wait for a person (docs/slices/P1-22.md, sections 2 and 3.3): the number beside Today, and the number
 * of each season in the list of the season button. What is counted and for whom is said once, in ./queue/queue.ts, which
 * Today draws its rows from; a page reads the numbers alone, and Today, which counted them with its rows, leaves them
 * here (./queue/remembered.ts).
 *
 * Counting reads no row's content, so no read is recorded. A number that is not whole is not said: when one reading fails
 * there is none.
 */
import type { Actor } from '@platform/core/access/authorize';
import type pg from 'pg';

import { failure } from '../components/staff/refusal.ts';
import { countQueue } from './queue/queue.ts';
import { rememberedWaits, rememberWaits, type Waits } from './queue/remembered.ts';

export type { Waits } from './queue/remembered.ts';

/** What waits for `actor`; nothing when one of the numbers could not be read. */
export async function readWaits(
  pool: pg.Pool | undefined,
  actor: Actor,
  requestId: string,
): Promise<Waits | undefined> {
  if (pool === undefined) return undefined;
  const known = rememberedWaits(actor, requestId);
  if (known !== undefined) return known.waits;
  let waits: Waits | undefined;
  try {
    waits = await countQueue(pool, actor);
  } catch (error) {
    failure(error, 'what waits not counted', { requestId, page: 'panel.waiting' });
  }
  rememberWaits(actor, requestId, waits);
  return waits;
}

/** The number beside Today: what waits in the season of the frame and in the organisation. */
export function waitsToday(waits: Waits | undefined, season: string | undefined): number {
  if (waits === undefined) return 0;
  return waits.organisation + (season === undefined ? 0 : (waits.seasons.get(season) ?? 0));
}
