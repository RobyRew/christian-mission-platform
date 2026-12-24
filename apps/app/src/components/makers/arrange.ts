/**
 * The field `arrange` of a form whose list has the buttons of ./Arrange.astro: the path of the item, and what
 * is done to it when the form is saved.
 */
export interface Arranged {
  path: string;
  does: 'up' | 'down' | 'remove';
}

const ARRANGE = /^([A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*)\.(up|down|remove)$/;

/** What the pressed button asks, `undefined` when the form was saved by another, `null` for any other text. */
export function arrangeOf(form: URLSearchParams): Arranged | null | undefined {
  const posted = form.get('arrange');
  if (posted === null) return undefined;
  const [, path, does] = ARRANGE.exec(posted) ?? [];
  if (path === undefined || (does !== 'up' && does !== 'down' && does !== 'remove')) return null;
  return { path, does };
}

/** The place an item at `place` of `count` goes to; its own at the end it cannot pass. */
export function placeAfter(place: number, count: number, does: 'up' | 'down'): number {
  return Math.min(count - 1, Math.max(0, place + (does === 'up' ? -1 : 1)));
}

/** `list` with the item at `from` taken to `to`. */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
