/**
 * What stands in a face (Face.astro, face.css; docs/slices/P1-23.md, section 3): the colours of a season's teams, and
 * the drawings of what is no person. A team has no colour in the database: it takes
 * the one of its place among the teams of its season in the order they were made, so that a team keeps its colour when
 * another is added after it, and two teams of one season share one only from the eighth on.
 */
import type { IconName } from '@robyrew/ui/icons';

export const TEAM_COLOURS = ['blue', 'aqua', 'pink', 'green', 'violet', 'red', 'yellow'] as const;

export type TeamColour = (typeof TEAM_COLOURS)[number];

/** The colour of the team at `order`, counted from nought (`teamsInOrder` of @platform/season/teams/order). */
export function teamColour(order: number): TeamColour {
  const { length } = TEAM_COLOURS;
  return TEAM_COLOURS[((order % length) + length) % length] ?? TEAM_COLOURS[0];
}

/** The drawings of places the design system's icons do not hold (packages/ui/src/places.ts, PlaceIcon.astro). */
const DRAWN_HERE = ['money', 'trip', 'receipt'] as const;
type DrawnHere = (typeof DRAWN_HERE)[number];

/** What stands in a face that is of no person. */
export type FaceIcon = IconName | DrawnHere;

export function drawnHere(icon: FaceIcon): icon is DrawnHere {
  return (DRAWN_HERE as readonly string[]).includes(icon);
}
