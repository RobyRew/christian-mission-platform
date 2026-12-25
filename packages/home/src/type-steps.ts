/**
 * The step down in type size for a long string (docs/slices/P1-06.md, decision 13; 05 §5 "A string that
 * still overflows steps the type down one size; nothing is ever truncated"). The server counts the code
 * points and draws the size, so nothing changes after paint. A word still wider than its column breaks
 * (`overflow-wrap: anywhere`) in the component. The headline of the opening has a rule of its own, by the width of its
 * words (`headlineLook`).
 */
import { SCENE_WORDS_STEP } from '@platform/content/limits';

export type TypeSlot = 'scene' | 'dayFigure';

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
 * - scene: the most code points that every measured string's start sets in at most three lines at the slot's own
 *   size, the least of the four measures (each time at 320). Three lines is the most the size one step down takes for
 *   any of those strings at the limit.
 * - dayFigure: the most digits with which the row of figures (days, hours, minutes, seconds) stays on one
 *   line at the display size at 320; with four the seconds wrap. The title size holds five there.
 */
export const TYPE_THRESHOLDS: Readonly<Record<TypeSlot, TypeStep>> = {
  scene: { size: 'scene', smaller: 'display', threshold: SCENE_WORDS_STEP },
  dayFigure: { size: 'display', smaller: 'title', threshold: 3 },
};

/** The size `text` is drawn at in `slot`: the slot's own, or one step down past its threshold. */
export function stepFor(text: string, slot: TypeSlot): TypeSize {
  const step = TYPE_THRESHOLDS[slot];
  // Code points, as P1-04 counts its limits: a character outside the basic plane counts once.
  return Array.from(text).length > step.threshold ? step.smaller : step.size;
}

/**
 * How large the opening sets its headline, from the full size (1) down: `size` from 48 rem, `phone` below. `cut` is how
 * much of a phone its first line takes, and `beside` whether the number of days stands beside the lines after it.
 */
export interface HeadlineLook {
  size: 1 | 2 | 3 | 4;
  phone: 1 | 2 | 3 | 4;
  cut: 1 | 2 | 3 | 4;
  beside: boolean;
}

/** The mean advance of a letter in the bold face of the headline, in em, by the kind of letter. */
function advance(letter: string): number {
  if (/[ijlIÍíÎî.,:;!'’|]/u.test(letter)) return 0.27;
  if (/[frtțţ()-]/u.test(letter)) return 0.37;
  if (/[mwMW]/u.test(letter)) return 0.88;
  return /[\p{Lu}\p{N}]/u.test(letter) ? 0.64 : 0.57;
}

/** The width `word` takes at most, in em: what its letters measure less the tracking, and a sixteenth for safety. */
function widthOf(word: string): number {
  return Array.from(word).reduce((width, letter) => width + advance(letter) - 0.045, 0) * 1.06;
}

/** The widest word each size holds in the column of a phone, in em, and the most code points it is read at. */
const SIZES = [
  { word: 5.6, text: 24, em: 0.168 },
  { word: 6.9, text: 33, em: 0.137 },
  { word: 8.4, text: 40, em: 0.112 },
] as const;
const SMALLEST = 0.092;

/** How much of a phone's column the panel takes in each step (`HomeHero.astro`), less the air at its right. */
const CUTS = [0.58, 0.7, 0.82] as const;
const WIDEST_CUT = 0.82;
/** A first line under this much of the column takes the next word with it. */
const SHORT = 0.36;

/**
 * What the number of days, of three digits, leaves of a phone's column for the lines beside it. It takes 0.42 of it in
 * Apple's font and in the served one; what is over is for a browser that sets the same letters a little wider, as
 * WebKit on Linux does.
 */
const BESIDE = 0.56;

/** How a phone sets words of `widths` when it starts from `step`, and the words after its first line, by their share. */
function phoneLook(
  widths: readonly number[],
  step: HeadlineLook['size'],
): Pick<HeadlineLook, 'phone' | 'cut'> & { after: number[] } {
  const em = SIZES[step - 1]?.em ?? SMALLEST;
  let share = (widths[0] ?? 0) * em;
  let first = 1;
  for (const width of widths.slice(1)) {
    if (share >= SHORT || share + width * em > WIDEST_CUT) break;
    share += width * em;
    first += 1;
  }
  const index = CUTS.findIndex((most) => share <= most);
  // A first word that takes nearly the whole column would leave a strip of the picture beside it thinner than its round
  // corner: it is set one size down, and the panel a step narrower.
  const down = index === -1 && step < 4;
  const phone = (down ? step + 1 : step) as HeadlineLook['phone'];
  const drawn = SIZES[phone - 1]?.em ?? SMALLEST;
  return {
    phone,
    cut: (down ? 3 : index === -1 ? 4 : index + 1) as HeadlineLook['cut'],
    after: widths.slice(first).map((width) => width * drawn),
  };
}

/**
 * How the opening sets `text` (docs/slices/P1-23.md, picture 40). The headline is as large as its longest word lets it
 * be on a phone, so no word is parted; and the panel cut into the picture is as wide as its first word needs, with the
 * next ones while those are short ("A summer"), since the first line alone stands beside the picture. Counted here,
 * from the letters, so nothing is measured and nothing moves once the page is drawn.
 *
 * With `number`, the number of days stands beside the lines after the first. A word too wide for what it leaves would
 * fall under it, with a hole above ("El equipo se está", nothing, "preparando"): a phone then sets the headline smaller,
 * and where no size is small enough the number stands under the words.
 */
export function headlineLook(text: string, number = false): HeadlineLook {
  const widths = text
    .split(/\s+/u)
    .filter((word) => word !== '')
    .map(widthOf);
  const widest = Math.max(0, ...widths);
  const length = Array.from(text).length;
  const step = SIZES.findIndex((size) => widest <= size.word && length <= size.text);
  const size = (step === -1 ? 4 : step + 1) as HeadlineLook['size'];
  if (number) {
    for (const from of ([1, 2, 3, 4] as const).slice(size - 1)) {
      const { after, ...look } = phoneLook(widths, from);
      if (after.every((share) => share <= BESIDE)) return { size, ...look, beside: true };
    }
  }
  const { phone, cut } = phoneLook(widths, size);
  return { size, phone, cut, beside: false };
}
