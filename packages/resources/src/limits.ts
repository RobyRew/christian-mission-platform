/**
 * The limits of a resource's input (docs/slices/P1-08.md, decision 18), in code points per language for a
 * text. The table checks the same lengths (`0017_resources.sql`).
 */

/** The title, in each language. */
export const TITLE_MAX = 120;

/** The description, in each language. */
export const DESCRIPTION_MAX = 600;

/** The most season tags of one resource. */
export const SEASONS_MAX = 20;

/** The address of a link item: the one limit of a link's address, P1-04's. */
export { HREF_MAX } from '@platform/content/limits';

/** The lyrics of a song in one language, and its chords (docs/slices/P2-05.md; `0036_portal_resources.sql`). */
export const LYRICS_MAX = 20_000;

/** The most songs in one season's set list. */
export const SETLIST_MAX = 100;
