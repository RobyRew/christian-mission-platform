/**
 * The invented rows of the data lifecycle (docs/slices/P4-02.md): the counts of the retention job's last
 * three nightly runs; the export Ana made for Elena's open request, kept six more days; and the erasure Dan
 * decided of a person whose row is the pseudonym an erasure leaves (choice 2), written here and not among
 * the people of data.ts: an erasure leaves no birth date and no invented name.
 *
 * The runs and the export stand on the days around the day the seed is loaded, so that the pages, which look
 * at today, always show them; a second run on the same day writes nothing more. The ids of the people and of
 * the request are the ones data.ts gives them; this module repeats them as text so that it does not import
 * it.
 */
import { zipParts } from '../lifecycle/zip.ts';
import type { dataExport, erasure, person, retentionRun } from '../schema.ts';

export type SeedRetentionRun = Omit<typeof retentionRun.$inferInsert, 'id'>;
export type SeedDataExport = typeof dataExport.$inferInsert & { id: string };
export type SeedErasure = typeof erasure.$inferInsert & { id: string };
export type SeedErasedPerson = typeof person.$inferInsert & { id: string };

/** What the lifecycle of the seed adds, in the order `seed.ts` writes it. */
export interface SeedLifecycle {
  /** The person an erasure left, written before the erasure that names it. */
  people: readonly SeedErasedPerson[];
  runs: readonly SeedRetentionRun[];
  exports: readonly SeedDataExport[];
  erasures: readonly SeedErasure[];
}

const ANA = '5eed0001-0000-4000-8000-000000000001';
const DAN = '5eed0001-0000-4000-8000-000000000003';
const ELENA = '5eed0001-0000-4000-8000-000000000008';
const ELENA_EXPORT_REQUEST = '5eed0011-0000-4000-8000-000000000001';
/** The person an erasure left. */
export const SEED_ERASED_PERSON = '5eed0402-0001-4000-8000-000000000001';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** The counts of one night, by rule: a draft of a closed season now and then, no sensitive part left. */
const NIGHTS: readonly (readonly [rule: SeedRetentionRun['rule'], removed: number])[][] = [
  [
    ['unsent_draft', 0],
    ['sensitive_not_taken', 0],
    ['sensitive_participant', 0],
    ['export_file', 1],
  ],
  [
    ['unsent_draft', 1],
    ['sensitive_not_taken', 0],
    ['sensitive_participant', 3],
    ['export_file', 0],
  ],
  [
    ['unsent_draft', 0],
    ['sensitive_not_taken', 2],
    ['sensitive_participant', 0],
    ['export_file', 0],
  ],
];

/** A small export as the platform makes one: the README and the rows of Elena's record and request. */
function elenaFile(at: Date): Uint8Array {
  const encoder = new TextEncoder();
  const data = {
    format: 'mission-platform-export/1',
    person: ELENA,
    made_at: at.toISOString(),
    tables: {
      person: [{ id: ELENA, given_name: 'Elena', family_name: 'Example', locale: 'ro' }],
      data_request: [{ id: ELENA_EXPORT_REQUEST, kind: 'export', state: 'open' }],
    },
    missing_files: [],
  };
  return zipParts([
    {
      name: 'README.txt',
      content: encoder.encode('Datele tale personale păstrate de Harvest Road Mission\n'),
    },
    { name: 'data.json', content: encoder.encode(JSON.stringify(data, null, 2)) },
  ]);
}

/** The rows of the seed's lifecycle, for the day of `now`. */
export function seedLifecycleRows(now: number): SeedLifecycle {
  const today = Date.UTC(
    new Date(now).getUTCFullYear(),
    new Date(now).getUTCMonth(),
    new Date(now).getUTCDate(),
  );
  const runs = NIGHTS.flatMap((night, index) => {
    const ranAt = new Date(today - (index + 1) * DAY_MS + 3 * HOUR_MS);
    return night.map(([rule, removed]) => ({ rule, removed, ranAt }));
  });
  const made = new Date(today - DAY_MS + 10 * HOUR_MS);
  const file = elenaFile(made);
  return {
    people: [
      {
        id: SEED_ERASED_PERSON,
        givenName: 'Erased',
        familyName: 'person',
        locale: 'en',
        source: 'self',
      },
    ],
    runs: [
      ...runs,
      // The night after Dan's decision the erasure lane wrote its count.
      { rule: 'erasure', removed: 1, ranAt: new Date('2026-11-20T09:31:00.000Z') },
    ],
    exports: [
      {
        id: '5eed0402-0002-4000-8000-000000000001',
        personId: ELENA,
        requestId: ELENA_EXPORT_REQUEST,
        madeBy: ANA,
        createdAt: made,
        expiresAt: new Date(made.getTime() + 7 * DAY_MS),
        file,
        entries: 2,
      },
    ],
    erasures: [
      {
        id: '5eed0402-0003-4000-8000-000000000001',
        personId: SEED_ERASED_PERSON,
        decidedBy: DAN,
        decidedAt: new Date('2026-11-20T09:30:00.000Z'),
        state: 'done',
        doneAt: new Date('2026-11-20T09:31:00.000Z'),
        removed: { application: 1, person_contact: 1, consent: 2, notification: 3 },
      },
    ],
  };
}

export const SEED_LIFECYCLE: SeedLifecycle = seedLifecycleRows(Date.now());

/** No row of the lifecycle: for a seed of other data. */
export const NO_LIFECYCLE: SeedLifecycle = { people: [], runs: [], exports: [], erasures: [] };
