/**
 * The grammar of the dated line (docs/plan/05-design.md §2, "The dated line"): what a step may be, the words a screen reader gets,
 * and where the sun stands. The drawing is components/DatedLine.astro and components/LineStep.astro.
 */

/**
 * Where a step stands. `done`: a small filled circle with a tick. `now`: a larger filled circle, the step that waits
 * for someone; a line has one at most. `next`: a ring, still to come. `missing`: the same ring, for what is asked for
 * and not there; its words say so.
 */
export type StepState = 'done' | 'now' | 'next' | 'missing';

/** The message keys the line reads (packages/i18n): the page hands it its translator, `t`. */
export type LineWord = 'line.done' | 'line.now' | 'line.next' | 'line.missing' | 'line.today';
export type LineWords = (key: LineWord) => string;

/** One step, as a list of them is given to DatedLine; LineStep takes the same as its properties. */
export interface Step {
  /** The step's name: "Registration", "Radu confirms". */
  name: string;
  /** The language of the name, where it is another than the page's. */
  nameLang?: string | undefined;
  state: StepState;
  /** The day, the hour or the person that belongs to it: "Until 31 May", "11:30", "by Ana or Sam". */
  when?: string | undefined;
  /** One line more, in ink: "13 days left". */
  note?: string | undefined;
  /** Where the name leads, when a press on it opens something. */
  href?: string | undefined;
  /**
   * The sun: today, or the present hour of a day in hours, lies after this step began and before the next, and this
   * is the share of that way behind us, 0 to 1 (`placeToday`). On one step of a line of real days or hours; a line
   * without days has none.
   */
  today?: number | undefined;
}

/** Where today stands on a line: the step it lies after, by its index, and the share of the way to the next. */
export interface TodayPlace {
  step: number;
  share: number;
}

/**
 * The place of the sun on a line whose steps begin at `starts`, for the instant `now`; all in milliseconds, of days
 * and of hours alike. A step without a day of its own (`undefined`) is passed over: the way runs from the last step
 * begun to the next that has a day. After the last step the sun stands at `end`, where the line has one, else half
 * way along what is left. Nothing before the first step begins, or when no step has a day: the line draws no sun.
 */
export function placeToday(
  starts: readonly (number | undefined)[],
  now: number,
  end?: number,
): TodayPlace | undefined {
  let step: number | undefined;
  let from = 0;
  let to: number | undefined;
  for (const [index, start] of starts.entries()) {
    if (start === undefined) continue;
    if (start <= now) {
      step = index;
      from = start;
      to = undefined;
    } else {
      to ??= start;
    }
  }
  if (step === undefined) return undefined;
  const until = to ?? end;
  if (until === undefined) return { step, share: 0.5 };
  return { step, share: until <= from ? 1 : Math.min((now - from) / (until - from), 1) };
}

/** The share as the tenth of the way the sheet has a rule for: the policy of the pages refuses a `style`. */
export function tenthOf(share: number): number {
  return Math.round(Math.min(Math.max(share, 0), 1) * 10);
}
