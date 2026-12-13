/**
 * One sheet of a spreadsheet as typed cells (docs/slices/P1-13.md, decisions 24 and 25): what the two writers
 * of this package take. A cell is a text, a number or a day by the type of its column, never by its look.
 */

/** A cell; `null` is an empty one. A day is `YYYY-MM-DD`. */
export type Cell =
  | { type: 'text'; value: string }
  | { type: 'number'; value: number }
  | { type: 'date'; value: string }
  | null;

export interface SheetColumn {
  /** The words of the first row: a text like any other, held to the rule of formulas. */
  header: string;
  /** In characters; a width of its own when the caller names none. */
  width?: number;
}

export interface Sheet {
  /** The sheet's name, as the program shows it on its tab. */
  name: string;
  columns: readonly SheetColumn[];
  rows: readonly (readonly Cell[])[];
}
