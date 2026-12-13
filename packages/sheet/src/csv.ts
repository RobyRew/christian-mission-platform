/**
 * A sheet as CSV (docs/slices/P1-13.md, decision 25): UTF-8 with a byte order mark, every line ended by CRLF,
 * a field quoted when it holds the separator, a quote or a line break.
 *
 * CSV has no type of a cell: a program reads each field by its look. So a text that starts as a formula does
 * gets one `'` before it, a header as well, which also touches every phone number written with its `+`.
 * A number is written as a number and never gets one: it is a number by its column's type.
 *
 * The separator says which programs the file is for. Those that split on `;` do so because the comma is
 * their decimal mark, and would read `2.5` as a day of May: under `;` a number is written with a comma.
 */
import { checkSheet, cleanText, startsFormula } from './formula.ts';
import type { Cell, Sheet } from './sheet.ts';

export interface CsvOptions {
  separator: ',' | ';';
}

const BYTE_ORDER_MARK = '﻿';
const LINE_END = '\r\n';

function fieldOf(cell: Cell, separator: CsvOptions['separator']): string {
  if (cell === null) return '';
  let field: string;
  if (cell.type === 'number') {
    const written = String(cell.value);
    field = separator === ';' ? written.replace('.', ',') : written;
  } else {
    const text = cleanText(cell.value);
    field = startsFormula(text) ? `'${text}` : text;
  }
  const quoted = field.includes(separator) || /["\r\n]/.test(field);
  return quoted ? `"${field.replaceAll('"', '""')}"` : field;
}

/**
 * The bytes of a sheet as CSV: the row of the headers, then the rows, each with a field for every column.
 * Throws a `SheetError`, before anything is written, for what `checkSheet` refuses.
 */
export function writeCsv(sheet: Sheet, options: CsvOptions): Uint8Array<ArrayBuffer> {
  checkSheet(sheet);
  const { separator } = options;
  const lineOf = (cells: readonly Cell[]): string =>
    sheet.columns.map((_, index) => fieldOf(cells[index] ?? null, separator)).join(separator) +
    LINE_END;
  const headers = lineOf(sheet.columns.map(({ header }) => ({ type: 'text', value: header })));
  return new TextEncoder().encode(
    BYTE_ORDER_MARK + headers + sheet.rows.map((row) => lineOf(row)).join(''),
  );
}
