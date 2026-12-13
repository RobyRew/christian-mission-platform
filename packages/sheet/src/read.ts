/**
 * Reading one sheet of a spreadsheet as rows of texts (docs/slices/P2-01.md, the historical import): an XLSX
 * file or a CSV file, with no package but Node's own `zlib`. What a cell means is the caller's to decide; a
 * number is given as the text of its value (a day in an XLSX file is the count of days from 30 December 1899,
 * as `xlsx.ts` writes it), a text as it stands, an empty cell as `''`.
 *
 * What is read of an XLSX file: the ZIP's central directory, the workbook's list of sheets and where each is,
 * the shared strings, and the cells of the sheet asked for (by name, or the first). A formula's cell gives the
 * value the program stored with it; the formula is never read. A part that unpacks to more than
 * `MOST_PART_BYTES` is refused, as is a sheet of more than `MOST_ROWS` rows, so that a small file cannot ask for
 * a great deal of memory.
 *
 * A CSV file is UTF-8 (a byte-order mark is dropped), its fields separated by commas or, when the first line
 * holds more semicolons than commas, by semicolons, a field in double quotes holding either and line breaks.
 */
import { inflateRawSync } from 'node:zlib';

/** The most bytes a file may hold. */
export const MOST_FILE_BYTES = 20 * 1024 * 1024;
/** The most bytes one part of an XLSX file may unpack to. */
export const MOST_PART_BYTES = 64 * 1024 * 1024;
/** The most rows a sheet may hold, its header included. */
export const MOST_ROWS = 20_000;
/** The most columns read of a row. */
export const MOST_COLUMNS = 200;

/**
 * - `format`: the bytes are no XLSX or CSV file this reader understands.
 * - `sheet`: the file has no sheet of that name.
 * - `size`: the file, a part of it or the sheet is larger than this reader takes.
 */
export type ReadErrorReason = 'format' | 'sheet' | 'size';

export class SheetReadError extends Error {
  readonly reason: ReadErrorReason;

  constructor(reason: ReadErrorReason) {
    super(`The spreadsheet could not be read: ${reason}`);
    this.name = 'SheetReadError';
    this.reason = reason;
  }
}

export type SheetKind = 'xlsx' | 'csv';

/** The kind of a file by its first bytes: a ZIP is taken for XLSX, anything else for CSV. */
export function kindOf(bytes: Uint8Array): SheetKind {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
    ? 'xlsx'
    : 'csv';
}

/** The rows of one sheet of `bytes`: the sheet named `sheet`, or the first. */
export function readRows(bytes: Uint8Array, sheet?: string): string[][] {
  if (bytes.byteLength > MOST_FILE_BYTES) throw new SheetReadError('size');
  return kindOf(bytes) === 'xlsx' ? readXlsx(bytes, sheet) : readCsv(bytes);
}

// ---------------------------------------------------------------------------------------------------------
// The ZIP
// ---------------------------------------------------------------------------------------------------------

interface Entry {
  method: number;
  packedSize: number;
  size: number;
  /** Where the entry's local header starts. */
  offset: number;
}

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** The entries of a ZIP by name, from its central directory. */
function entriesOf(bytes: Uint8Array): Map<string, Entry> {
  const data = view(bytes);
  // The end of the central directory is the last 22 bytes, or fewer than 64 KiB before them with a comment.
  let end = -1;
  for (let at = bytes.byteLength - 22; at >= Math.max(0, bytes.byteLength - 22 - 65_535); at -= 1) {
    if (data.getUint32(at, true) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new SheetReadError('format');
  const count = data.getUint16(end + 10, true);
  let at = data.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  const entries = new Map<string, Entry>();
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > bytes.byteLength || data.getUint32(at, true) !== 0x02014b50) {
      throw new SheetReadError('format');
    }
    const nameLength = data.getUint16(at + 28, true);
    const extraLength = data.getUint16(at + 30, true);
    const commentLength = data.getUint16(at + 32, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    entries.set(name, {
      method: data.getUint16(at + 10, true),
      packedSize: data.getUint32(at + 20, true),
      size: data.getUint32(at + 24, true),
      offset: data.getUint32(at + 42, true),
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** The text of one entry, or `undefined` when the ZIP has none of that name. */
function partText(
  bytes: Uint8Array,
  entries: Map<string, Entry>,
  name: string,
): string | undefined {
  const entry = entries.get(name);
  if (entry === undefined) return undefined;
  if (entry.size > MOST_PART_BYTES) throw new SheetReadError('size');
  const data = view(bytes);
  const at = entry.offset;
  if (at + 30 > bytes.byteLength || data.getUint32(at, true) !== 0x04034b50) {
    throw new SheetReadError('format');
  }
  const start = at + 30 + data.getUint16(at + 26, true) + data.getUint16(at + 28, true);
  const packed = bytes.subarray(start, start + entry.packedSize);
  let content: Uint8Array;
  if (entry.method === 0) {
    content = packed;
  } else if (entry.method === 8) {
    try {
      content = inflateRawSync(packed, { maxOutputLength: MOST_PART_BYTES });
    } catch {
      throw new SheetReadError('size');
    }
  } else {
    throw new SheetReadError('format');
  }
  return new TextDecoder().decode(content);
}

// ---------------------------------------------------------------------------------------------------------
// The XML of a spreadsheet
// ---------------------------------------------------------------------------------------------------------

/** The value of an attribute of a tag's text, entities decoded. */
function attribute(tag: string, name: string): string | undefined {
  const found = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return found?.[1] === undefined ? undefined : decodeXml(found[1]);
}

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (_, code: string) => {
    if (code === 'amp') return '&';
    if (code === 'lt') return '<';
    if (code === 'gt') return '>';
    if (code === 'quot') return '"';
    if (code === 'apos') return "'";
    const value = code.startsWith('#x') ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return Number.isFinite(value) && value <= 0x10ffff ? String.fromCodePoint(value) : '';
  });
}

/** The text of a cell's string: its runs joined, XML's escapes and the sheet's own `_xHHHH_` read. */
function stringOf(xml: string): string {
  const runs = [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)].map(
    (match) => match[1] ?? '',
  );
  return decodeXml(runs.join('')).replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}

/** The column of a cell's place, counted from 0: `A1` is 0, `AB7` is 27. */
function columnOf(place: string): number | undefined {
  const letters = /^([A-Z]{1,3})[0-9]+$/.exec(place)?.[1];
  if (letters === undefined) return undefined;
  let column = 0;
  for (const letter of letters) column = column * 26 + (letter.charCodeAt(0) - 64);
  return column - 1;
}

/** Where a relation of the workbook points, as a name of the ZIP. */
function partName(target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  return target.startsWith('xl/') ? target : `xl/${target}`;
}

function readXlsx(bytes: Uint8Array, wanted: string | undefined): string[][] {
  const entries = entriesOf(bytes);
  const workbook = partText(bytes, entries, 'xl/workbook.xml');
  const relations = partText(bytes, entries, 'xl/_rels/workbook.xml.rels');
  if (workbook === undefined || relations === undefined) throw new SheetReadError('format');

  const targets = new Map<string, string>();
  for (const [tag] of relations.matchAll(/<Relationship\s[^>]*>/g)) {
    const id = attribute(tag, 'Id');
    const target = attribute(tag, 'Target');
    if (id !== undefined && target !== undefined) targets.set(id, partName(target));
  }
  const sheets = [...workbook.matchAll(/<sheet\s[^>]*>/g)].map(([tag]) => ({
    name: attribute(tag, 'name') ?? '',
    target: targets.get(attribute(tag, 'r:id') ?? ''),
  }));
  const chosen = wanted === undefined ? sheets[0] : sheets.find((each) => each.name === wanted);
  if (chosen?.target === undefined)
    throw new SheetReadError(wanted === undefined ? 'format' : 'sheet');
  const sheet = partText(bytes, entries, chosen.target);
  if (sheet === undefined) throw new SheetReadError('format');

  const shared: string[] = [];
  const strings = partText(bytes, entries, 'xl/sharedStrings.xml');
  if (strings !== undefined) {
    for (const [, item] of strings.matchAll(/<si>([\s\S]*?)<\/si>/g))
      shared.push(stringOf(item ?? ''));
  }

  const rows: string[][] = [];
  for (const [, rowTag, rowBody] of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const number = Number(attribute(rowTag ?? '', 'r') ?? String(rows.length + 1));
    if (!Number.isInteger(number) || number < 1 || number > MOST_ROWS)
      throw new SheetReadError('size');
    while (rows.length < number - 1) rows.push([]);
    const row: string[] = [];
    let next = 0;
    for (const [, cellTag, cellBody] of (rowBody ?? '').matchAll(
      /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g,
    )) {
      const tag = cellTag ?? '';
      const place = attribute(tag, 'r');
      const column = place === undefined ? next : (columnOf(place) ?? next);
      next = column + 1;
      if (column >= MOST_COLUMNS) continue;
      const body = cellBody ?? '';
      const type = attribute(tag, 't');
      const value = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let text: string;
      if (type === 'inlineStr') text = stringOf(/<is>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? '');
      else if (type === 's') text = shared[Number(value)] ?? '';
      else if (type === 'b') text = value === '1' ? 'TRUE' : value === undefined ? '' : 'FALSE';
      else text = value === undefined ? '' : decodeXml(value);
      while (row.length < column) row.push('');
      row[column] = text;
    }
    rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------------------------------------

function readCsv(bytes: Uint8Array): string[][] {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new SheetReadError('format');
  }
  if (text.startsWith('﻿')) text = text.slice(1);
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const separator =
    (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field === '') {
      quoted = true;
    } else if (char === separator) {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(field);
      rows.push(row.slice(0, MOST_COLUMNS));
      if (rows.length > MOST_ROWS) throw new SheetReadError('size');
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (quoted) throw new SheetReadError('format');
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row.slice(0, MOST_COLUMNS));
  }
  if (rows.length > MOST_ROWS) throw new SheetReadError('size');
  return rows;
}
