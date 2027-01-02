/**
 * What stands in a face (Face.astro, face.css; docs/slices/P1-23.md, section 3): the colours of a season's teams, and
 * the drawings of what is no person. A team has no colour in the database: it takes
 * the one of its place among the teams of its season in the order they were made, so that a team keeps its colour when
 * another is added after it. There are twelve, more than a season has had teams; from the thirteenth on a colour comes a
 * second time with a second mark, an open square and a ring around the initials, so that two teams look the same only
 * from the twenty-fifth on.
 */
import type { IconName } from '@robyrew/ui/icons';

/** The colours in the order they are given; each is a token of packages/ui/src/tokens.css, `--mp-team-<name>`. */
export const TEAM_COLOURS = [
  'blue',
  'aqua',
  'pink',
  'green',
  'violet',
  'red',
  'yellow',
  'teal',
  'plum',
  'olive',
  'brown',
  'indigo',
] as const;

type TeamHue = (typeof TEAM_COLOURS)[number];

/** What `data-team` says: a colour, or the same colour with the second mark. */
export type TeamColour = TeamHue | `${TeamHue}-2`;

/** The colour of the team at `order`, counted from nought (`teamsInOrder` of @platform/season/teams/order). */
export function teamColour(order: number): TeamColour {
  const { length } = TEAM_COLOURS;
  const all = 2 * length;
  const place = ((order % all) + all) % all;
  const hue = TEAM_COLOURS[place % length] ?? TEAM_COLOURS[0];
  return place < length ? hue : `${hue}-2`;
}

/** The drawings of places the design system's icons do not hold (packages/ui/src/places.ts, PlaceIcon.astro). */
const DRAWN_HERE = ['money', 'trip', 'receipt'] as const;
type DrawnHere = (typeof DRAWN_HERE)[number];

/** What stands in a face that is of no person. */
export type FaceIcon = IconName | DrawnHere;

export function drawnHere(icon: FaceIcon): icon is DrawnHere {
  return (DRAWN_HERE as readonly string[]).includes(icon);
}
