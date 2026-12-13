/**
 * What both writers hold a sheet to (docs/slices/P1-13.md, decisions 24 and 25): which texts a spreadsheet
 * program could read as a formula, which characters a text keeps, and what is refused before a byte is
 * written. Pure.
 */
import type { Cell, Sheet } from './sheet.ts';

/**
 * The characters that begin a formula, or that a program passes over before one: `=`, `+`, `-`, `@`, a tab, a
 * carriage return, a line feed, and the full-width forms of the first four.
 */
const FORMULA_START = /^[=+\-@\t\r\n＝＋－＠]/;

/** Whether a spreadsheet program could take `text` for a formula, by its first character. */
export function startsFormula(text: string): boolean {
  return FORMULA_START.test(text);
}

/** The most characters a cell holds, as spreadsheet programs count them: UTF-16 units. */
export const MOST_TEXT = 32_767;
/** The most rows of a sheet, the row of the headers among them. */
export const MOST_ROWS = 1_048_576;
export const MOST_COLUMNS = 16_384;
const MOST_NAME = 31;

export type SheetErrorReason = 'name' | 'columns' | 'rows' | 'cells' | 'text' | 'number' | 'date';

const MESSAGES: Readonly<Record<SheetErrorReason, string>> = {
  name: 'The name of the sheet is not one a spreadsheet program takes',
  columns: 'A sheet has 1 to 16,384 columns',
  rows: 'A sheet has at most 1,048,576 rows, its headers included',
  cells: 'A row has more cells than the sheet has columns',
  text: 'A text is longer than the 32,767 characters a cell holds',
  number: 'A number is not finite',
  date: 'A date is not a calendar day written YYYY-MM-DD',
};

/** What a writer refuses. The message names the rule and never the sheet's name or a cell's value. */
export class SheetError extends Error {
  readonly reason: SheetErrorReason;

  constructor(reason: SheetErrorReason) {
    super(MESSAGES[reason]);
    this.name = 'SheetError';
    this.reason = reason;
  }
}

/** The characters XML 1.0 has no form for, lone surrogates aside. */
// eslint-disable-next-line no-control-regex -- the control characters are what is looked for
const NOT_IN_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

/**
 * A text as both writers write it: half a surrogate pair becomes U+FFFD, and what XML 1.0 does not allow is
 * left out. A writer asks `startsFormula` of this text and not of the one it was given: a character left out
 * before a `=` would otherwise hide it.
 */
export function cleanText(text: string): string {
  return text.toWellFormed().replace(NOT_IN_XML, '');
}

const DAY_MS = 86_400_000;

/** The days from 30 December 1899 to `day`, or undefined for a text that names no calendar day. */
export function dayNumber(day: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const at = Date.parse(`${day}T00:00:00Z`);
  // A day the month does not have is refused by the parser or read as a day of the next month.
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== day) return undefined;
  return Math.round((at - Date.UTC(1899, 11, 30)) / DAY_MS);
}

function checkCell(cell: Cell): void {
  if (cell === null) return;
  switch (cell.type) {
    case 'text':
      if (cleanText(cell.value).length > MOST_TEXT) throw new SheetError('text');
      return;
    case 'number':
      if (!Number.isFinite(cell.value)) throw new SheetError('number');
      return;
    case 'date':
      if (dayNumber(cell.value) === undefined) throw new SheetError('date');
  }
}

/** A name of a sheet: 1 to 31 characters, none of `[ ] : * ? / \`, no apostrophe at an end, not `History`. */
function isSheetName(name: string): boolean {
  return (
    name.trim() !== '' &&
    name.length <= MOST_NAME &&
    cleanText(name) === name &&
    !/[[\]:*?/\\\t\r\n]/.test(name) &&
    !/^'|'$/.test(name) &&
    name.toLowerCase() !== 'history'
  );
}

/** Refuses, before a writer begins, a sheet that a spreadsheet program would refuse or cut. */
export function checkSheet(sheet: Sheet): void {
  if (!isSheetName(sheet.name)) throw new SheetError('name');
  const columns = sheet.columns.length;
  if (columns < 1 || columns > MOST_COLUMNS) throw new SheetError('columns');
  if (sheet.rows.length + 1 > MOST_ROWS) throw new SheetError('rows');
  for (const { header } of sheet.columns) checkCell({ type: 'text', value: header });
  for (const row of sheet.rows) {
    if (row.length > columns) throw new SheetError('cells');
    for (const cell of row) checkCell(cell);
  }
}
