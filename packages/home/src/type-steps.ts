/**
 * The step down in type size for a long string (docs/slices/P1-06.md, decision 13; 05 §5 "A string that
 * still overflows steps the type down one size; nothing is ever truncated"). The server counts the code
 * points and draws the size, so nothing changes after paint. A word still wider than its column breaks
 * (`overflow-wrap: anywhere`) in the component.
 */
import { SCENE_WORDS_STEP } from '@platform/content/limits';

export type TypeSlot = 'headline' | 'scene' | 'dayFigure';

/** The sizes of the theme a slot is set in: `--mp-text-display`, `--mp-text-title`, `--mp-text-scene`. */
export type TypeSize = 'display' | 'title' | 'scene';

export interface TypeStep {
  /** The slot's own size. */
  size: TypeSize;
  /** The size one step down, for a text longer than `threshold`. */
  smaller: TypeSize;
  /** The most code points the slot's own size holds. */
  threshold: number;
}

/**
 * The thresholds per slot, measured in the design pass (ruling 5; the values are recorded in
 * test/type-steps.test.ts): the longest Romanian strings at the limits of P1-04, set in WebKit at 320 and
 * 375 px in the system font and in the served one.
 *
 * - headline and scene: the most code points that every measured string's start sets in at most three
 *   lines at the slot's own size, the least of the four measures (each time at 320). Three lines is the most
 *   the size one step down takes for any of those strings at the limit.
 * - dayFigure: the most digits with which the row of figures (days, hours, minutes, seconds) stays on one
 *   line at the display size at 320; with four the seconds wrap. The title size holds five there.
 */
export const TYPE_THRESHOLDS: Readonly<Record<TypeSlot, TypeStep>> = {
  headline: { size: 'display', smaller: 'title', threshold: 33 },
  scene: { size: 'scene', smaller: 'display', threshold: SCENE_WORDS_STEP },
  dayFigure: { size: 'display', smaller: 'title', threshold: 3 },
};

/** The size `text` is drawn at in `slot`: the slot's own, or one step down past its threshold. */
export function stepFor(text: string, slot: TypeSlot): TypeSize {
  const step = TYPE_THRESHOLDS[slot];
  // Code points, as P1-04 counts its limits: a character outside the basic plane counts once.
  return Array.from(text).length > step.threshold ? step.smaller : step.size;
}
