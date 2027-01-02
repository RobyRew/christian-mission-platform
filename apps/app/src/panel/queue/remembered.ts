/**
 * What waits, counted once a request (docs/slices/P1-22.md, 3.3): Today counts it with its rows, and the frame says the
 * same numbers beside Today and in the list of the seasons. Whichever reads first leaves them here for the other.
 */
import type { Actor } from '@platform/core/access/authorize';

/** What waits: in each season by its id, and in the organisation. */
export interface Waits {
  seasons: ReadonlyMap<string, number>;
  organisation: number;
  /** The messages to answer among them, which the frame says beside Messages. */
  messages?: number;
  /** The testimonials that wait for a decision, which the frame says beside their view of Website. */
  testimonials?: number;
  /** The expenses to review and the contributions to come, by season, which the frame says beside the views of Money. */
  money?: MoneyWaits;
}

export type MoneyWaits = Readonly<
  Record<'expenses' | 'contributions', ReadonlyMap<string, number>>
>;

/** By the actor, who is loaded for each request; the id of the request is kept too, should one ever serve two. */
const known = new WeakMap<Actor, { requestId: string; waits: Waits | undefined }>();

/** Keeps what was counted for the request; nothing when a number could not be read, which is known too. */
export function rememberWaits(actor: Actor, requestId: string, waits: Waits | undefined): void {
  known.set(actor, { requestId, waits });
}

/** What was counted before in this request, or nothing when it was not. */
export function rememberedWaits(
  actor: Actor,
  requestId: string,
): { waits: Waits | undefined } | undefined {
  const found = known.get(actor);
  return found?.requestId === requestId ? found : undefined;
}
