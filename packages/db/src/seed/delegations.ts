/**
 * The invented delegation and choice of one season's digest of the seed (docs/slices/P2-11.md): Sam, the
 * Coordinator of the featured season, delegated to Dan one permission of that role there, to see the teams,
 * until the end of August 2027; Mara switched off the daily digest of the archived season of 2025. Dan holds
 * that permission already as Director, so the delegation opens nothing new to anyone; it gives the
 * delegation page and the roles screen a row to show.
 *
 * The ids of Sam, Dan, Mara, Sam's assignment and the seasons are the ones data.ts gives them; this module
 * repeats them as text so that it imports nothing of it.
 */
import type { notificationSeasonPref, roleAssignment } from '../schema.ts';

export type SeedDelegation = typeof roleAssignment.$inferInsert & { id: string };
export type SeedSeasonPref = typeof notificationSeasonPref.$inferInsert;

/** What the delegations of the seed add, in the order `seed.ts` writes it. */
export interface SeedDelegations {
  assignments: readonly SeedDelegation[];
  seasonPrefs: readonly SeedSeasonPref[];
}

const MARA = '5eed0001-0000-4000-8000-000000000002';
const DAN = '5eed0001-0000-4000-8000-000000000003';
const SAM = '5eed0001-0000-4000-8000-000000000004';
const SAM_COORDINATOR = '5eed0003-0000-4000-8000-000000000004';
const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SUMMER_CAMPS_2025 = '5eed0002-0000-4000-8000-000000000002';

export const SEED_DELEGATIONS: SeedDelegations = {
  assignments: [
    {
      id: '5eed0211-0001-4000-8000-000000000001',
      personId: DAN,
      role: 'coordinator',
      scopeType: 'season',
      seasonId: SUMMER_CAMPS,
      startsAt: new Date('2026-12-01T09:00:00.000Z'),
      // The first moment of 1 September 2027 in the season's zone (Europe/Bucharest, summer time).
      endsAt: new Date('2027-08-31T21:00:00.000Z'),
      grantedBy: SAM,
      delegatedFrom: SAM_COORDINATOR,
      permission: 'teams.read',
      active: true,
    },
  ],
  seasonPrefs: [{ personId: MARA, seasonId: SUMMER_CAMPS_2025, enabled: false }],
};

/** No delegation and no choice: for a seed of other rows. */
export const NO_DELEGATIONS: SeedDelegations = { assignments: [], seasonPrefs: [] };
