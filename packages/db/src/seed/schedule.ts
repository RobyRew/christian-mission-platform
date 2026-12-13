/**
 * The invented rows of docs/slices/P2-10.md (choice 8): a draft of the page `mission`, its published blocks
 * with one more rich text, scheduled by Ana for January 2030, so that the editor shows a schedule and no run
 * of the demo publishes it; and the record that the 2027 season was cloned from the 2025 one, two years on.
 *
 * The ids of the page, the seasons and Ana are the ones pages.ts and data.ts give them; this module repeats
 * them as text so that it imports neither data.ts nor anything that imports it.
 */
import type { pageRevision, pageSchedule, seasonClone } from '../schema.ts';
import { seedPageRevisions } from './pages.ts';

export type SeedPageDraft = typeof pageRevision.$inferInsert & { id: string };
export type SeedPageSchedule = typeof pageSchedule.$inferInsert;
export type SeedSeasonClone = typeof seasonClone.$inferInsert;

/** What this slice adds, in the order `seed.ts` writes it. */
export interface SeedSchedule {
  drafts: readonly SeedPageDraft[];
  schedules: readonly SeedPageSchedule[];
  clones: readonly SeedSeasonClone[];
}

const ANA = '5eed0001-0000-4000-8000-000000000001';
const MISSION = '5eed0004-0000-4000-8000-000000000003';
const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SUMMER_CAMPS_2025 = '5eed0002-0000-4000-8000-000000000002';

/** An id of this module: `5eed0210` (the slice), the kind of row, and its number. */
function id(kind: string, number: number): string {
  return `5eed0210-${kind}-4000-8000-${String(number).padStart(12, '0')}`;
}

const MISSION_DRAFT = id('0001', 1);

/** The blocks the page `mission` has published, read from pages.ts. */
function publishedMission(): unknown[] {
  const published = seedPageRevisions(ANA).find((revision) => revision.pageId === MISSION);
  if (published === undefined) throw new Error('The seed publishes no mission page');
  return [...published.blocks];
}

export const SEED_SCHEDULE: SeedSchedule = {
  drafts: [
    {
      id: MISSION_DRAFT,
      pageId: MISSION,
      number: 2,
      status: 'draft',
      blocks: [
        ...publishedMission(),
        {
          key: 'bseedmsched',
          type: 'rich_text',
          body: {
            en: '## A new year of camps\n\nThe Example villages invite us back for another summer.',
            ro: '## Un nou an de tabere\n\nSatele Example ne invită din nou pentru încă o vară.',
            es: '## Un nuevo año de campamentos\n\nLos pueblos Example nos invitan de nuevo otro verano.',
          },
        },
      ],
      createdBy: ANA,
      createdAt: new Date('2026-12-10T09:00:00.000Z'),
      updatedAt: new Date('2026-12-10T09:00:00.000Z'),
    },
  ],
  schedules: [
    {
      pageId: MISSION,
      revisionId: MISSION_DRAFT,
      version: 1,
      publishAt: new Date('2030-01-15T08:00:00.000Z'),
      scheduledBy: ANA,
      createdAt: new Date('2026-12-10T09:05:00.000Z'),
    },
  ],
  clones: [
    {
      seasonId: SUMMER_CAMPS,
      sourceId: SUMMER_CAMPS_2025,
      years: 2,
      clonedBy: ANA,
      clonedAt: new Date('2026-10-20T10:00:00.000Z'),
    },
  ],
};

/** No rows of this slice: for a test that writes other data. */
export const NO_SCHEDULE: SeedSchedule = { drafts: [], schedules: [], clones: [] };
