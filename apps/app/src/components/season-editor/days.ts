/**
 * The days of a season, and why one of them does not fit the others (docs/slices/P1-22.md, 3.9; docs/slices/P1-23.md,
 * section 5). `SeasonInput` of packages/season/src/input.ts decides what is stored and says of a day only that it is
 * out of order; this says which rule it breaks and the nearest day that fits, in the words of `season.fault.*`. It
 * loads nothing, so the server and the script of the line (./dates-line.ts) read the same rules.
 */

/** The days of the line, by their columns, in the order a season has them. */
export const DAY_FIELDS = [
  'registration_opens_on',
  'registration_closes_on',
  'answers_on',
  'training_day',
  'contribution_due_on',
  'travel_due_on',
  'starts_on',
  'ends_on',
  'evaluation_day',
] as const;
export type DayField = (typeof DAY_FIELDS)[number];

/** What a day does against the others. */
export const DAY_FAULTS = [
  'before_opens',
  'not_before_begins',
  'before_begins',
  'before_closes',
  'after_ends',
  'after_begins',
] as const;
export type DayFault = (typeof DAY_FAULTS)[number];

/** Days `YYYY-MM-DD` by their columns; an empty text is no day. */
export type Days = Readonly<Partial<Record<DayField, string>>>;

export interface WrongDay {
  code: DayFault;
  /** The nearest day that fits, while there is one. */
  use: string | undefined;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MS = 86_400_000;

/** The day as a number of days, or nothing for a text that is none. */
export function numberOf(day: string | undefined): number | undefined {
  if (day === undefined || !DAY.test(day)) return undefined;
  const at = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(at) ? undefined : Math.round(at / MS);
}

/** The day `number` stands for. */
export function dayOf(number: number): string {
  return new Date(number * MS).toISOString().slice(0, 10);
}

/**
 * The days that do not fit, by their columns. `stored` gives the length the mission had, so that a first day moved past
 * the last one is answered with a last day as many days later.
 */
export function wrongDays(days: Days, stored: Days = {}): Map<DayField, WrongDay> {
  const wrong = new Map<DayField, WrongDay>();
  const day = (field: DayField): number | undefined => numberOf(days[field]);
  const opens = day('registration_opens_on');
  const closes = day('registration_closes_on');
  const starts = day('starts_on');
  const ends = day('ends_on');
  const said = (number: number | undefined, fits: boolean): string | undefined =>
    number === undefined || !fits ? undefined : dayOf(number);

  if (closes !== undefined) {
    if (opens !== undefined && closes < opens) {
      wrong.set('registration_closes_on', {
        code: 'before_opens',
        use: said(opens, starts === undefined || opens < starts),
      });
    } else if (starts !== undefined && closes >= starts) {
      wrong.set('registration_closes_on', {
        code: 'not_before_begins',
        use: said(starts - 1, opens === undefined || starts - 1 >= opens),
      });
    }
  }
  if (starts !== undefined && ends !== undefined && ends < starts) {
    const before = numberOf(stored.starts_on);
    const last = numberOf(stored.ends_on);
    const length = before === undefined || last === undefined ? 0 : Math.max(0, last - before);
    wrong.set('ends_on', { code: 'before_begins', use: dayOf(starts + length) });
  }
  const answers = day('answers_on');
  if (answers !== undefined) {
    if (closes !== undefined && answers < closes) {
      wrong.set('answers_on', {
        code: 'before_closes',
        use: said(closes, starts === undefined || closes < starts),
      });
    } else if (starts !== undefined && answers >= starts) {
      wrong.set('answers_on', {
        code: 'not_before_begins',
        use: said(starts - 1, closes === undefined || starts - 1 >= closes),
      });
    }
  }
  const paid = day('contribution_due_on');
  if (paid !== undefined && ends !== undefined && paid > ends) {
    wrong.set('contribution_due_on', { code: 'after_ends', use: dayOf(ends) });
  }
  const travel = day('travel_due_on');
  if (travel !== undefined && starts !== undefined && travel > starts) {
    wrong.set('travel_due_on', { code: 'after_begins', use: dayOf(starts) });
  }
  return wrong;
}
