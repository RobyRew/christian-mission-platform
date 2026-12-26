/**
 * The places of My trip (docs/slices/P1-22.md, 3.12 and section 4; docs/slices/P1-23.md, section 4): one page a season,
 * and the part of it a link leads to. The addresses its parts had as pages of their own lead here.
 */
import { tripPath } from '../../portal/nav.ts';
import { withQuery } from '../staff/paths.ts';

/** The parts of the page, by the fragment each is reached at. */
export const TRIP_PARTS = [
  'dates',
  'travel',
  'contribution',
  'bring',
  'rules',
  'application',
  'voice',
  'team',
] as const;
export type TripPart = (typeof TRIP_PARTS)[number];

/** The part `part` of the page of the season whose slug is `slug`, in the language of `url`. */
export function tripPartPath(slug: string, part: TripPart, url: URL): string {
  return `${withQuery(tripPath(slug), url)}#${part}`;
}

/** The row of an event in My trip, as a notice names it. */
export function eventAnchor(id: string): string {
  return `event-${id}`;
}
