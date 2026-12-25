/**
 * What the screen of one application (Detail.astro) gives to the frame it stands in: a page of its own
 * (RecordPage.astro), or the place beside what waits when Today opened it (../today/RecordBeside.astro;
 * docs/slices/P1-22.md, 3.1 and 3.3). Both take the same slots, so the record is written once:
 *
 * - `notices`: what was refused, or saved in another form of the record;
 * - `head`: the badges, the line of facts, the ways to write and to call, and the places before and after it;
 * - `flags`: the badges alone, for a frame that draws the rest of the head itself;
 * - `rare`: what is behind the three dots, `strip`: the answers at the foot, `question`: what is asked before one;
 * - the default slot: the record.
 */
import type { Locale } from '@platform/i18n';

import type { Neighbours } from './load.ts';

/** The page of the manifest every address of a record stands at, its posts included. */
export const RECORD_PLACE = '/admin/applications/[application]';

/** The line of what was just done, as `DoneLine` of the kit takes it. */
export interface Said {
  done: string;
  then?: string | undefined;
  undo?:
    { action: string; fields?: readonly (readonly [string, string])[]; left?: number } | undefined;
}

export interface RecordProps {
  id: string;
  /** The person's name, as the list of applications writes it, and as it is said. */
  name: string;
  spoken: string;
  /** Who it is of, in a sentence or two, for a frame that draws the head itself. */
  about: string;
  /** Where to write and to call; none where the record holds no address or no number. */
  email: string | null;
  phone: string | undefined;
  neighbours: Neighbours | undefined;
  /** The address of a record of the same list. */
  placeAddress: (id: string) => string;
  /** The table the record was opened from. */
  back: string;
  /** The line of what was just done, with its Undo. */
  said: Said | undefined;
  locale: Locale;
}
