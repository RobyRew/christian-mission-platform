/**
 * The invented ticks and acknowledgements of the featured season (docs/slices/P2-06.md): five people of the
 * season read the current rules, and six ticked some of its preparation and packing items, one of them
 * every item. Elena, who signs in to the portal, ticked two items and has not read the rules, so her portal
 * shows the acknowledgement still to give.
 *
 * The ids of the season, the rules' revision and the people are the ones data.ts and teams.ts give them; this
 * module repeats them as text so that it imports nothing of data.ts, which imports it. The item keys are those
 * of the Rules page of pages.ts. The rows carry fixed moments of December 2026.
 */
import type { checklistState, rulesAck } from '../schema.ts';

export type SeedChecklistState = typeof checklistState.$inferInsert;
export type SeedRulesAck = typeof rulesAck.$inferInsert & { id: string };

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const RULES_REVISION = '5eed0005-0000-4000-8000-000000000004';

const ELENA = '5eed0001-0000-4000-8000-000000000008';
const MIHAI = '5eed0001-0000-4000-8000-000000000009';
const SOFIA = '5eed0001-0000-4000-8000-00000000000a';
const NOAH = '5eed0001-0000-4000-8000-00000000000b';
// Nadia and Iris, the first two people of the teams (teams.ts).
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const IRIS = '5eed0203-0001-4000-8000-000000000002';

/** The items of the Rules page's checklists: four of packing, two of preparation. */
const BRING = ['iseedbr0001', 'iseedbr0002', 'iseedbr0003', 'iseedbr0004'] as const;
const NOTE = ['iseednt0001', 'iseednt0002'] as const;

/** An id of this module: `5eed0206` (the slice), the kind of row, and its number. */
function id(kind: string, number: number): string {
  return `5eed0206-${kind}-4000-8000-${String(number).padStart(12, '0')}`;
}

function at(day: number, hour: number): Date {
  return new Date(Date.UTC(2026, 11, day, hour, 0, 0));
}

/** Who read the current rules, and when. */
const ACKS: readonly (readonly [string, Date])[] = [
  [SOFIA, at(2, 9)],
  [NOAH, at(3, 18)],
  [MIHAI, at(4, 20)],
  [NADIA, at(5, 8)],
  [IRIS, at(6, 12)],
];

export const SEED_RULES_ACKS: readonly SeedRulesAck[] = ACKS.map(([personId, when], index) => ({
  id: id('0001', index + 1),
  personId,
  revisionId: RULES_REVISION,
  acknowledgedAt: when,
}));

/** Who ticked what, and on which day of December. */
const TICKS: readonly (readonly [string, readonly string[], number])[] = [
  [SOFIA, [...BRING, ...NOTE], 3],
  [NOAH, [BRING[0], BRING[2], NOTE[0]], 4],
  [MIHAI, [BRING[3]], 5],
  [NADIA, [...BRING], 6],
  [IRIS, [BRING[0], NOTE[1]], 7],
  [ELENA, [BRING[0], NOTE[0]], 8],
];

export const SEED_CHECKLIST_STATES: readonly SeedChecklistState[] = TICKS.flatMap(
  ([personId, items, day]) =>
    items.map((itemKey, index) => ({
      personId,
      seasonId: SUMMER_CAMPS,
      itemKey,
      checkedAt: at(day, 10 + index),
    })),
);
