/**
 * A sheet as XLSX (docs/slices/P1-13.md, decisions 24 and 25), written with no package but Node's own `zlib`.
 * It writes and does not read: reading a spreadsheet is another task, with another choice to make.
 *
 * The file is a ZIP of six XML parts, the fewest a spreadsheet program asks for:
 *
 *   [Content_Types].xml          what kind each part is
 *   _rels/.rels                  which part is the workbook
 *   xl/workbook.xml              the workbook, with its one sheet by name
 *   xl/_rels/workbook.xml.rels   where the workbook's sheet and its styles are
 *   xl/styles.xml                the five ways a cell looks (`STYLE`)
 *   xl/worksheets/sheet1.xml     the cells, the frozen row of headers, the filter over it, the widths
 *
 * What to know before changing it:
 *
 * - A cell is a number, a day or a text by its type, never by its look. A text is an inline string
 *   (`t="inlineStr"`), which no program evaluates, and no element `<f>` is ever written: that element is what
 *   makes a formula. A text that starts as a formula does has the style with `quotePrefix`, the mark a program
 *   sets when someone types `'` first, so that it stays a text when the cell is edited. Its characters are
 *   not changed.
 * - A day is the number of days from 30 December 1899 with a format of a date. That count holds from
 *   1 March 1900: before it, programs disagree, as some keep a 29 February 1900 that never was. An earlier
 *   day is written as the text `YYYY-MM-DD`.
 * - The text of a cell has an escape of its own beside XML's: `_x000D_` is the character U+000D. A text that
 *   holds that form gets its first `_` written as `_x005F_`, or it would be read as the character it names.
 * - The elements of the sheet stand in the order its schema fixes; a program calls the file damaged
 *   otherwise.
 * - The times inside the ZIP are all 1 January 1980, the first its format can write, so one sheet gives one
 *   sequence of bytes.
 * - There is no ZIP64: a part and a file stay below 4 GiB, far above what is built in memory here.
 */
import { crc32, deflateRawSync } from 'node:zlib';

import { checkSheet, cleanText, dayNumber, SheetError, startsFormula } from './formula.ts';
import type { Cell, Sheet, SheetColumn } from './sheet.ts';

const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELATIONS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';

// ---------------------------------------------------------------------------------------------------------
// The text of a cell
// ---------------------------------------------------------------------------------------------------------

function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * A clean text as the inside of `<t>`: a form `_xHHHH_` it holds is kept from being read as a character, and
 * a carriage return, which XML reads as a line feed, is written in that form.
 */
function stringText(text: string): string {
  return escapeXml(text.replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_')).replaceAll('\r', '_x000D_');
}

// ---------------------------------------------------------------------------------------------------------
// The parts
// ---------------------------------------------------------------------------------------------------------

/** The kinds of the parts of a workbook of `count` sheets. */
function contentTypes(count: number): string {
  const sheets = Array.from(
    { length: count },
    (_, index) => `<Override PartName="/xl/worksheets/sheet${String(index + 1)}.xml" \
ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
  );
  return `${DECLARATION}<Types xmlns="${PACKAGE}/content-types">\
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\
<Default Extension="xml" ContentType="application/xml"/>\
<Override PartName="/xl/workbook.xml" \
ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>\
${sheets.join('')}\
<Override PartName="/xl/styles.xml" \
ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>\
</Types>`;
}

const PACKAGE_RELATIONS = `${DECLARATION}<Relationships xmlns="${PACKAGE}/relationships">\
<Relationship Id="rId1" Type="${RELATIONS}/officeDocument" Target="xl/workbook.xml"/>\
</Relationships>`;

/** Where the workbook's `count` sheets are, `rId1` onwards, and its styles after them. */
function workbookRelations(count: number): string {
  const sheets = Array.from(
    { length: count },
    (_, index) =>
      `<Relationship Id="rId${String(index + 1)}" Type="${RELATIONS}/worksheet" \
Target="worksheets/sheet${String(index + 1)}.xml"/>`,
  );
  return `${DECLARATION}<Relationships xmlns="${PACKAGE}/relationships">\
${sheets.join('')}\
<Relationship Id="rId${String(count + 1)}" Type="${RELATIONS}/styles" Target="styles.xml"/>\
</Relationships>`;
}

/** The places of the styles in `cellXfs` below. */
const STYLE = { plain: 0, date: 1, quoted: 2, header: 3, quotedHeader: 4 } as const;

const STYLES = `${DECLARATION}<styleSheet xmlns="${MAIN}">\
<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts>\
<fonts count="2">\
<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>\
<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>\
</fonts>\
<fills count="2">\
<fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>\
</fills>\
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>\
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>\
<cellXfs count="5">\
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>\
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>\
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" quotePrefix="1"/>\
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>\
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" quotePrefix="1"/>\
</cellXfs>\
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>\
</styleSheet>`;

function workbookPart(names: readonly string[]): string {
  const sheets = names.map(
    (name, index) =>
      `<sheet name="${escapeXml(name)}" sheetId="${String(index + 1)}" r:id="rId${String(index + 1)}"/>`,
  );
  return `${DECLARATION}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONS}">\
<sheets>${sheets.join('')}</sheets>\
</workbook>`;
}

/** The letters of a column, from 0: `A` to `Z`, then `AA`. */
function columnLetters(index: number): string {
  let letters = '';
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    letters = String.fromCharCode(65 + ((rest - 1) % 26)) + letters;
  }
  return letters;
}

/** The first day whose number every program reads alike: 1 March 1900. */
const FIRST_DAY = 61;

function textCell(place: string, value: string, plain: number, quoted: number): string {
  const text = cleanText(value);
  if (text === '') return '';
  const style = startsFormula(text) ? quoted : plain;
  return `<c r="${place}"${style === STYLE.plain ? '' : ` s="${String(style)}"`} t="inlineStr">\
<is><t xml:space="preserve">${stringText(text)}</t></is></c>`;
}

/** A cell as XML; an empty one is left out. */
function cellXml(place: string, cell: Cell): string {
  if (cell === null) return '';
  switch (cell.type) {
    case 'text':
      return textCell(place, cell.value, STYLE.plain, STYLE.quoted);
    case 'number':
      return `<c r="${place}"><v>${String(cell.value)}</v></c>`;
    case 'date': {
      const day = dayNumber(cell.value);
      return day === undefined || day < FIRST_DAY
        ? textCell(place, cell.value, STYLE.plain, STYLE.quoted)
        : `<c r="${place}" s="${String(STYLE.date)}"><v>${String(day)}</v></c>`;
    }
  }
}

/** The width of a column in characters: the caller's within what a program takes, else the header's own. */
function widthOf({ header, width }: SheetColumn): number {
  if (width !== undefined && Number.isFinite(width)) return Math.min(255, Math.max(1, width));
  // Room beside the words for the button of the filter.
  return Math.min(40, Math.max(12, header.length + 4));
}

function sheetPart(sheet: Sheet): string {
  const letters = sheet.columns.map((_, index) => columnLetters(index));
  const all = `A1:${letters.at(-1) ?? 'A'}${String(sheet.rows.length + 1)}`;
  const widths = sheet.columns.map((column, index) => {
    const place = String(index + 1);
    return `<col min="${place}" max="${place}" width="${String(widthOf(column))}" customWidth="1"/>`;
  });
  const headers = sheet.columns.map(({ header }, index) =>
    textCell(`${letters[index] ?? ''}1`, header, STYLE.header, STYLE.quotedHeader),
  );
  const rows = sheet.rows.map((cells, index) => {
    const row = String(index + 2);
    const written = cells.map((cell, column) => cellXml(`${letters[column] ?? ''}${row}`, cell));
    return `<row r="${row}">${written.join('')}</row>`;
  });
  return [
    `${DECLARATION}<worksheet xmlns="${MAIN}">`,
    `<dimension ref="${all}"/>`,
    '<sheetViews><sheetView workbookViewId="0">',
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>',
    '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/>',
    '</sheetView></sheetViews>',
    '<sheetFormatPr defaultRowHeight="15"/>',
    `<cols>${widths.join('')}</cols>`,
    `<sheetData><row r="1">${headers.join('')}</row>${rows.join('')}</sheetData>`,
    `<autoFilter ref="${all}"/>`,
    '</worksheet>',
  ].join('');
}

// ---------------------------------------------------------------------------------------------------------
// The ZIP around them
// ---------------------------------------------------------------------------------------------------------

/** Version 2.0 of the format, the first with deflate. */
const ZIP_VERSION = 20;
const DEFLATE = 8;
/** 1 January 1980, as a ZIP writes a date: the day, the month from bit 5, the years since 1980 from bit 9. */
const FIRST_DATE = (1 << 5) | 1;

/**
 * What a local header and a central one say alike of a part, 26 bytes: the version, no flag, the method, the
 * time, the CRC, the two sizes, the length of the name, and no extra field.
 */
function describe(name: Buffer, content: Buffer, packed: Buffer): Buffer {
  const bytes = Buffer.alloc(26);
  bytes.writeUInt16LE(ZIP_VERSION, 0);
  bytes.writeUInt16LE(0, 2);
  bytes.writeUInt16LE(DEFLATE, 4);
  bytes.writeUInt16LE(0, 6);
  bytes.writeUInt16LE(FIRST_DATE, 8);
  bytes.writeUInt32LE(crc32(content), 10);
  bytes.writeUInt32LE(packed.length, 14);
  bytes.writeUInt32LE(content.length, 18);
  bytes.writeUInt16LE(name.length, 22);
  bytes.writeUInt16LE(0, 24);
  return bytes;
}

/** One part as a ZIP holds it: its local header and packed bytes, then its record in the central directory. */
interface PackedPart {
  local: Buffer;
  packed: Buffer;
  record: Buffer;
}

/** A part packed to stand at `offset` of the ZIP. A part is a text, written as UTF-8, or bytes as they are. */
function packPart(part: string, given: string | Uint8Array, offset: number): PackedPart {
  const name = Buffer.from(part, 'latin1');
  const content = typeof given === 'string' ? Buffer.from(given, 'utf8') : Buffer.from(given);
  const packed = deflateRawSync(content);
  const described = describe(name, content, packed);

  const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), described, name]);

  const opening = Buffer.alloc(6);
  opening.write('PK\x01\x02', 'latin1');
  opening.writeUInt16LE(ZIP_VERSION, 4);
  // No comment, the first disk, no attributes, and where the local header stands.
  const closing = Buffer.alloc(14);
  closing.writeUInt32LE(offset, 10);
  return { local, packed, record: Buffer.concat([opening, described, closing, name]) };
}

/** The end of the central directory: how many parts, how long the directory is and where it starts. */
function endOf(count: number, centralLength: number, offset: number): Buffer {
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(centralLength, 12);
  end.writeUInt32LE(offset, 16);
  return end;
}

/** The parts as a ZIP: each after its local header, then the central directory and its end. */
function zip(
  parts: readonly (readonly [name: string, content: string | Uint8Array])[],
): Uint8Array<ArrayBuffer> {
  const files: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [part, given] of parts) {
    const packed = packPart(part, given, offset);
    files.push(packed.local, packed.packed);
    directory.push(packed.record);
    offset += packed.local.length + packed.packed.length;
  }
  const central = Buffer.concat(directory);
  const end = endOf(parts.length, central.length, offset);

  const bytes = new Uint8Array(offset + central.length + end.length);
  let at = 0;
  for (const piece of [...files, central, end]) {
    bytes.set(piece, at);
    at += piece.length;
  }
  return bytes;
}

/**
 * The bytes of a sheet as XLSX: the row of the headers, frozen and with a filter over it, then the rows.
 * Throws a `SheetError`, before anything is written, for what `checkSheet` refuses.
 */
export function writeXlsx(sheet: Sheet): Uint8Array<ArrayBuffer> {
  return writeWorkbook([sheet]);
}

/**
 * The bytes of a workbook of several sheets, in their order, each as `writeXlsx` writes one (docs/slices/
 * P3-04.md: the money's export). Throws a `SheetError`, before anything is written, for what `checkSheet`
 * refuses, for no sheet, and for two sheets of one name, which no program opens.
 */
export function writeWorkbook(sheets: readonly Sheet[]): Uint8Array<ArrayBuffer> {
  if (sheets.length === 0) throw new SheetError('name');
  for (const sheet of sheets) checkSheet(sheet);
  const names = sheets.map((sheet) => sheet.name.toLowerCase());
  if (new Set(names).size !== names.length) throw new SheetError('name');
  return zip([
    ['[Content_Types].xml', contentTypes(sheets.length)],
    ['_rels/.rels', PACKAGE_RELATIONS],
    ['xl/workbook.xml', workbookPart(sheets.map((sheet) => sheet.name))],
    ['xl/_rels/workbook.xml.rels', workbookRelations(sheets.length)],
    ['xl/styles.xml', STYLES],
    ...sheets.map(
      (sheet, index) => [`xl/worksheets/sheet${String(index + 1)}.xml`, sheetPart(sheet)] as const,
    ),
  ]);
}

/** Whether a name is one every program reads alike: ASCII, no backslash, no leading `/`, no `..` part. */
function zipNameFits(name: string): boolean {
  return (
    /^[\x21-\x7E][\x20-\x7E]*$/.test(name) &&
    !name.includes('\\') &&
    !name.startsWith('/') &&
    !name.split('/').includes('..')
  );
}

/**
 * Files as a ZIP, by their names in it (docs/slices/P3-04.md: the receipts of a season). A name is ASCII
 * without a backslash, a leading `/` or a `..` part, as every program reads it alike; another is refused before
 * anything is written.
 */
export function writeZip(
  files: readonly (readonly [name: string, bytes: Uint8Array])[],
): Uint8Array<ArrayBuffer> {
  for (const [name] of files) {
    if (!zipNameFits(name)) throw new SheetError('name');
  }
  return zip(files);
}

/** The most parts and bytes a ZIP without ZIP64 holds. */
const MOST_ZIP_PARTS = 65_535;
const MOST_ZIP_BYTES = 0xffff_ffff;

/**
 * Files as a ZIP written part by part (docs/slices/P4-09.md: the pack of a season's photographs): each file is
 * taken from `files` only once the one before it is written, packed and given on, so that one file is held at
 * a time; the central directory, a record of each part, is given last. The bytes are those `writeZip` writes
 * for the same files. A name it refuses throws `SheetError('name')` when that file is reached; a ZIP that
 * would pass 65,535 parts or 4 GiB throws a `RangeError`, as there is no ZIP64.
 */
export async function* writeZipStream(
  files: AsyncIterable<readonly [name: string, bytes: Uint8Array]>,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const directory: Buffer[] = [];
  let offset = 0;
  for await (const [name, bytes] of files) {
    if (!zipNameFits(name)) throw new SheetError('name');
    if (directory.length === MOST_ZIP_PARTS) {
      throw new RangeError('A ZIP without ZIP64 holds at most 65,535 files');
    }
    const packed = packPart(name, bytes, offset);
    offset += packed.local.length + packed.packed.length;
    if (offset > MOST_ZIP_BYTES) throw new RangeError('A ZIP without ZIP64 holds less than 4 GiB');
    directory.push(packed.record);
    yield new Uint8Array(Buffer.concat([packed.local, packed.packed]));
  }
  const central = Buffer.concat(directory);
  yield new Uint8Array(Buffer.concat([central, endOf(directory.length, central.length, offset)]));
}
