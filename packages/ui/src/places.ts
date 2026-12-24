/**
 * One drawing for each place of the platform (docs/slices/P1-22.md, 3.0 and repair 39): a place has the same
 * drawing in every menu and wherever a page speaks of it, and no other place has it. `Place` is what a place is
 * called here; components/PlaceIcon.astro draws it.
 *
 * - The sun is Today, and nothing else.
 * - A flag is a team: Teams in the panel, Team in the portal. The two people are the people of a season.
 * - Money is a banknote, a trip the way between two points; the design system's set has neither, nor a camera, so
 *   PlaceIcon draws the three in its stroke.
 * - Writing is the bubble, for Messages and for the chat: one place in each of the two menus. No paper plane.
 * - Website is a screen. The globe means the language.
 * - The camera is the Receipt button at the end of a leader's bar, which stands among the places without being one.
 */
import type { IconName } from '@robyrew/ui/icons';

export const PLACES = [
  'today',
  'people',
  'teams',
  'money',
  'messages',
  'website',
  'settings',
  'trip',
  'materials',
  'receipt',
] as const;

export type Place = (typeof PLACES)[number];

/** The places whose drawing is one of the design system's. */
export const PLACE_ICONS = {
  today: 'sun',
  people: 'users',
  teams: 'flag',
  messages: 'message',
  website: 'monitor',
  settings: 'sliders',
  materials: 'book',
} as const satisfies Partial<Record<Place, IconName>>;

/** Whether the design system draws the place; `money`, `trip` and `receipt` are drawn by PlaceIcon itself. */
export function hasIcon(place: Place): place is keyof typeof PLACE_ICONS {
  return place in PLACE_ICONS;
}
