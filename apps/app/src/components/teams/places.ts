/**
 * The section Places of Settings (docs/slices/P1-23.md, section 5): what the page at `/settings/places` and the address
 * that takes its posts, `/admin/locations`, both draw it from (Places.astro).
 */
import type { Locale, Translate } from '@platform/i18n';
import { plural } from '@platform/i18n';

import { textIn } from '../staff/words.ts';
import type { PlaceRow } from './load.ts';

/** The parameter that names the place an act was about. */
export const PLACE_PARAMETER = 'place';

/** The form that adds a place, among the forms a refused post may have come from. */
export const NEW_PLACE = 'new';

/** How many seasons a row names; a place that had more says how many. */
const NAMED = 2;

/** The names of the seasons a place had, the latest first: "Summer 2026 and Summer 2025". */
export function seasonNames(locale: Locale, place: Pick<PlaceRow, 'seasons'>): string {
  return new Intl.ListFormat(locale, { type: 'conjunction' }).format(
    place.seasons.map(({ name }) => textIn(name, locale)),
  );
}

/** What the end of a place's row says: the seasons it had, or how many when there are more than two. */
export function seasonsText(
  t: Translate,
  locale: Locale,
  place: Pick<PlaceRow, 'seasons'>,
): string | undefined {
  const { length } = place.seasons;
  if (length === 0) return undefined;
  if (length <= NAMED) return seasonNames(locale, place);
  return t(plural(locale, 'places.seasons', length), {
    count: new Intl.NumberFormat(locale).format(length),
  });
}

/** Whether a row names every season of the place, so that its fields need not. */
export const namesAll = ({ seasons }: Pick<PlaceRow, 'seasons'>): boolean =>
  seasons.length <= NAMED;
