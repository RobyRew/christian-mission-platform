/**
 * The motion of the interfaces as numbers, for code that animates (docs/plan/05-design.md §3).
 *
 * tokens.css holds the same values for CSS, and test/motion.test.ts compares the two. Times are in seconds,
 * the unit the animation library takes.
 */

/** The four control points of a cubic bezier curve. */
export type Bezier = readonly [number, number, number, number];

/** Things changing in place. */
export const EASE_INTERFACE: Bezier = [0.4, 0, 0.2, 1];

/** Things arriving: quick at first, settling slowly. */
export const EASE_ENTRANCE: Bezier = [0.22, 1, 0.36, 1];

export interface Motion {
  /** A press, a toggle. */
  feedback: number;
  /** A sheet opening, a panel changing. */
  interface: number;
  /** The reveal of a hero. */
  hero: number;
  /** A figure counting up to its value, once. */
  countUp: number;
  /** One digit of the countdown rolling to the next. */
  digit: number;
  /** The delay between two lines that enter one after the other. */
  stagger: number;
  /** The furthest a photograph drifts while the page scrolls, as a share of the viewport's height. */
  drift: number;
}

/** Motion as designed. */
export const MOTION: Motion = {
  feedback: 0.15,
  interface: 0.3,
  hero: 0.8,
  countUp: 1.2,
  digit: 0.3,
  stagger: 0.06,
  drift: 0.04,
};

/** Motion for a visitor who asked for less: fades stay, travel goes, figures and digits change at once. */
export const MOTION_REDUCED: Motion = {
  ...MOTION,
  hero: 0.3,
  countUp: 0,
  digit: 0,
  stagger: 0,
  drift: 0,
};

/** The media query that says a visitor asked for less motion. */
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** A story scene: pinned for one viewport of scroll, fading into the next over the middle 40% of it. */
export const SCENE = {
  /** Viewport heights of scroll one scene stays pinned for. */
  pin: 1,
  /** Where in that scroll, from 0 to 1, the fade into the next scene starts and ends. */
  crossFade: [0.3, 0.7],
} as const;

/** A sheet following the finger and settling. */
export const SHEET_SPRING = { stiffness: 300, damping: 30 } as const;

/** The curve as CSS writes it. */
export function cubicBezier(bezier: Bezier): string {
  return `cubic-bezier(${bezier.join(', ')})`;
}
