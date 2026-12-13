/**
 * The invented saved views of the seed (docs/slices/P1-S4.md): Sam, the Coordinator of the featured season,
 * keeps one view for himself and shares another with everyone who reads applications; Ana, the System Admin,
 * shares one. Each address is the table's as `savedQuery` writes it. The ids of the people, the season and
 * the region are the ones data.ts gives them, repeated here as text so that this module imports none of it.
 */
import type { savedView } from '../schema.ts';

export type SeedSavedView = typeof savedView.$inferInsert & { id: string };

const ANA = '5eed0001-0000-4000-8000-000000000001';
const SAM = '5eed0001-0000-4000-8000-000000000004';
const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const EAST = '5eed0006-0000-4000-8000-000000000001';

/** An id of this module: `5eed0114` (P1-S4, written in hexadecimal digits), the kind of row, its number. */
function id(number: number): string {
  return `5eed0114-0001-4000-8000-${String(number).padStart(12, '0')}`;
}

const AT = new Date('2026-12-10T09:00:00.000Z');

export const SEED_SAVED_VIEWS: readonly SeedSavedView[] = [
  {
    id: id(1),
    ownerId: SAM,
    screen: 'applications',
    query: `season=${SUMMER_CAMPS}&status=submitted&status=in_review&region=${EAST}`,
    name: 'East, still to decide',
    shared: false,
    createdAt: AT,
    updatedAt: AT,
  },
  {
    id: id(2),
    ownerId: SAM,
    screen: 'applications',
    query: `season=${SUMMER_CAMPS}&status=accepted&sort=name`,
    name: 'Accepted, by name',
    shared: true,
    createdAt: AT,
    updatedAt: AT,
  },
  {
    id: id(3),
    ownerId: ANA,
    screen: 'applications',
    query: `season=${SUMMER_CAMPS}&age=under_18`,
    name: 'Minors of the summer',
    shared: true,
    createdAt: AT,
    updatedAt: AT,
  },
];
