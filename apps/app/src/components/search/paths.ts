/**
 * The address of the search of the panel (docs/slices/P1-22.md, 3.2) and the names of its form's fields. The words
 * travel in the body of a post and in no address; the season it looks in is in the address, as every page's is.
 */

/** The page of the search, which answers the form of the frame too. */
export const SEARCH_PATH = '/admin/search';

/** In the address: only the part under the field is asked for, by the script of the field (client.ts). */
export const PART_PARAMETER = 'part';

/** What was typed. */
export const WORDS_FIELD = 'words';
/** `1` for every season, and nothing for the one in the frame; the last one posted is the one meant. */
export const EVERY_FIELD = 'every';
/** The page the search was opened from, where "Cancel" leads. */
export const FROM_FIELD = 'from';

/** The id of the search over a page of the frame, which its two buttons open. */
export const SEARCH_ID = 'pf-search';
/** The id of the field. */
export const WORDS_ID = 'pf-search-words';
