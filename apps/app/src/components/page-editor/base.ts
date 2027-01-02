/**
 * How a save knows whether the part it was written in is still the one that was drawn (docs/slices/P1-22.md, section 3.8
 * and repair 31). A draft is one text with one version, and saving as one types makes many versions: the version alone
 * would refuse a save because somebody wrote in another part. So a form carries the mark of its own part as it was drawn,
 * and a save is refused for that part alone.
 */
import { createHash } from 'node:crypto';

import type { Block } from '@platform/content/blocks';

/** `value` with the names of every object in one order, so that two readings of one part are written alike. */
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, held]) => held !== undefined)
      .sort(([one], [other]) => (one < other ? -1 : one > other ? 1 : 0))
      .map(([name, held]) => [name, ordered(held)]),
  );
}

/** The mark of a stored value: the same for the same words, pictures and order of its items. */
export function markOf(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(ordered(value)))
    .digest('base64url')
    .slice(0, 22);
}

/** The mark of a part as it is stored. */
export const baseOf = (block: Block): string => markOf(block);

/** The form of a mark, as a post carries it. */
export const BASE = /^[\w-]{22}$/;
