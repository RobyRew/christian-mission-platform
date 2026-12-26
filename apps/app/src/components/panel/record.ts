/**
 * What the parts of an open record share (Beside, Strip, DoneLine; docs/panel.md, "A record and its decision").
 */

import type { TeamColour } from './faces.ts';

/** The id of the line that says what was just done: the heading that takes the focus names it, so it is read next. */
export const DONE_LINE = 'done-line';

/** The id of an open record's heading, for a link that leads to it. */
export const RECORD_HEADING = 'record';

/** The record that is open beside its list, as `Beside` draws its head. */
export interface OpenRecord {
  /** The record's name, its heading: "Nadia Example". */
  name: string;
  /** The language of the name, when it is a text written in another than the page's. */
  lang?: string | undefined;
  /** The initials beside the name, in the colour of the person's team. */
  face?: { initials: string; team?: TeamColour | undefined } | undefined;
  /** A sentence under the name: "19, from Moldova. Her first time." The slot `about` holds one with more than words. */
  about?: string | undefined;
  /** The place the list belongs to: the way back on a phone and a tablet, the way to close the record at a desk. */
  back: { href: string; label: string };
  /** Where the record stands in the list it was opened from; left out when it was opened from nowhere. */
  place?: { at: number; total: number } | undefined;
  /** The addresses of the records before and after it in that list. */
  previous?: string | undefined;
  next?: string | undefined;
  /**
   * The reader came back from a question to the button it was asked from, which takes the focus: the name takes none,
   * for a browser gives it to the first part of the page that asks.
   */
  resumed?: boolean | undefined;
}
