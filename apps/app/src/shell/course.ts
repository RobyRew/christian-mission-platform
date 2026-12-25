/**
 * What the sea of a season says (docs/slices/P1-23.md, sections 3 and 10): the colour of its year, and how far the season
 * has come, where the sun stands. Pure: the seasons are read by src/panel/season.ts and drawn by
 * components/shell/SeasonSea.astro.
 */
import type { SeasonState } from '@platform/core/season/states';

/** The colours of the years, in the order they are given out (`data-season`, packages/ui/src/tokens.css). */
export const YEAR_COLOURS = ['orange', 'green', 'rose', 'blue', 'violet'] as const;
/** Grey is for an archived season in the card of whoever works on it, and for nothing else. */
export type SeasonColour = (typeof YEAR_COLOURS)[number] | 'grey';

/** What tells the seasons apart in time. */
interface Dated {
  id: string;
  days: { starts_on: string | null };
}

/**
 * The colour of each season by its id. They are given out in turn as the seasons follow each other, so that none has the
 * colour of one of the three before it, and a season keeps its own as long as none is put in before it. One without a
 * first day comes last.
 */
export function yearColours(seasons: readonly Dated[]): ReadonlyMap<string, SeasonColour> {
  const inOrder = [...seasons].sort(
    (one, other) =>
      (one.days.starts_on ?? '9').localeCompare(other.days.starts_on ?? '9') ||
      one.id.localeCompare(other.id),
  );
  return new Map(
    inOrder.map(({ id }, index) => [
      id,
      YEAR_COLOURS[index % YEAR_COLOURS.length] ?? YEAR_COLOURS[0],
    ]),
  );
}

/** What the sun of a season is counted from: its state, its days, and today where it takes place. */
export interface Course {
  state: SeasonState;
  today: string;
  days: {
    registration_opens_on: string | null;
    registration_closes_on: string | null;
    training_day: string | null;
    starts_on: string | null;
    ends_on: string | null;
    evaluation_day: string | null;
  };
}

/** How far the season of each state has come, where its days do not say it. */
const BY_STATE: Readonly<Record<SeasonState, number>> = {
  draft: 0.04,
  announced: 0.12,
  registration_open: 0.28,
  preparation: 0.5,
  in_mission: 0.72,
  thanks: 0.86,
  archived: 0.92,
};

const at = (day: string): number => Date.parse(`${day}T00:00:00Z`);

/**
 * How far the season has come, 0 to 1: the share of its days between the one registration opens and the last. The sun
 * keeps from both ends, so that it stands over the water on the first day and on the last: nearer to its end it was
 * behind the first wave, and a season of the past had no sun.
 */
export function courseOf({ state, today, days }: Course): number {
  const plain = BY_STATE[state];
  const first = days.registration_opens_on;
  const last = days.evaluation_day ?? days.ends_on ?? days.starts_on;
  if (first === null || last === null || last <= first || state === 'archived') return plain;
  const share = (at(today) - at(first)) / (at(last) - at(first));
  if (!Number.isFinite(share)) return plain;
  return Math.min(BY_STATE.archived, Math.max(BY_STATE.draft, share));
}
