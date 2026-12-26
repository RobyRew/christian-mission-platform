/**
 * What the record of a person (Detail.astro) gives to the frame it stands in: beside the people of its season
 * (RecordPage.astro), or beside what waits when Today opened it (../today/RecordBeside.astro; docs/slices/P1-22.md, 3.1
 * and 3.3). Both draw the same sheet (../people/RecordSheet.astro) with another list, and take the same slots, so the
 * record is written once:
 *
 * - `about`: who it is of, under the name, and `under`: the other seasons they applied for;
 * - `rare`: what is behind the three dots, `strip`: the step that waits, at the foot, `question`: what is asked before an
 *   answer, or another sheet over the record;
 * - `notices`: what was refused, or saved in another form of the record;
 * - the default slot: the record.
 */
import type { Locale } from '@platform/i18n';

import type { TeamColour } from '../panel/faces.ts';
import type { Neighbours } from './load.ts';

/** The page of the manifest every address of a record stands at, its posts included. */
export const RECORD_PLACE = '/people/[application]';

/** The line of what was just done, as `DoneLine` of the kit takes it. */
export interface Said {
  done: string;
  then?: string | undefined;
  undo?:
    { action: string; fields?: readonly (readonly [string, string])[]; left?: number } | undefined;
}

export interface RecordProps {
  id: string;
  /** The person's name, as it is said. */
  spoken: string;
  face: { initials: string; team?: TeamColour | undefined };
  /** Where to write and to call; none where the record holds no address or no number. */
  email: string | null;
  phone: string | undefined;
  neighbours: Neighbours | undefined;
  /** The address of a record of the same list. */
  placeAddress: (id: string) => string;
  /** The list of people the record was opened from. */
  back: string;
  /** The line of what was just done, with its Undo. */
  said: Said | undefined;
  /** Whether a button of the record takes the focus, back from the question it asked. */
  resumed?: boolean | undefined;
  locale: Locale;
}
