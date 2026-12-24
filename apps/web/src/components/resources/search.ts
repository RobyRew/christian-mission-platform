/**
 * The search of the resources' page by title, the same on the server (`?q=`) and in the browser, as it is
 * typed. A module of its own, without an import, since the page's script takes it.
 */

/** How many songs a page lists before it has a search field. */
export const SEARCH_ABOVE = 12;

/** The longest search read from an address. */
export const SEARCH_MAX = 80;

/** A text as it is compared: small letters, without marks, one space between words ("Cântec" is "cantec"). */
export function searchKey(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Whether every word of `query` begins a word of `key`, a text as `searchKey` gives it. */
export function matches(key: string, query: string): boolean {
  const words = key.split(' ');
  return searchKey(query)
    .split(' ')
    .every((part) => words.some((word) => word.startsWith(part)));
}
