/**
 * The page the search was opened from, where its "Cancel" leads (docs/slices/P1-22.md, 3.2). It is the address the
 * menu of the picture comes back to (panel/language.ts): a page drawn by an action's address is named by its own, and
 * what the address says of the last post is left out, as is a language that is none of the three. The language it was
 * opened in stays, since nothing is saved here.
 */
import { LANGUAGE_PARAMETER } from '@platform/i18n';

import { addressAgain } from '../../panel/language.ts';
import type { Place } from '../../panel/nav.ts';
import { languageOf } from '../staff/paths.ts';

export function cameFrom(url: URL, place: Place): string {
  const address = addressAgain(url, place);
  const language = languageOf(url);
  if (language === undefined) return address;
  return `${address}${address.includes('?') ? '&' : '?'}${LANGUAGE_PARAMETER}=${language}`;
}
