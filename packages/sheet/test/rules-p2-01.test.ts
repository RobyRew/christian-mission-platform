// Rules of P2-01 (docs/hardening.md, "The rules their builders named") for the reader of spreadsheets: an XLSX
// file's shared, inline and boolean strings, its column letters, the cap on the size of a part and the choice of
// a sheet by name, and a CSV file separated by `;` or `,` with a line break inside quotes. The XLSX files are
// built here as stored ZIP archives; every text is invented.
import { crc32 } from 'node:zlib';

import { describe, expect, test } from 'vitest';

import { MOST_PART_BYTES, readRows, SheetReadError } from '../src/read.ts';

interface Part {
  name: string;
  text: string;
  /** The size the central directory declares, when it is not the text's own. */
  declared?: number;
}

/** A ZIP of stored parts. */
function zip(parts: readonly Part[]): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const part of parts) {
    const name = encoder.encode(part.name);
    const data = encoder.encode(part.text);
    const local = new Uint8Array(30 + name.length + data.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint32(14, crc32(data), true);
    view.setUint32(18, data.length, true);
    view.setUint32(22, data.length, true);
    view.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);
    const entry = new Uint8Array(46 + name.length);
    const head = new DataView(entry.buffer);
    head.setUint32(0, 0x02014b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(6, 20, true);
    head.setUint32(16, crc32(data), true);
    head.setUint32(20, data.length, true);
    head.setUint32(24, part.declared ?? data.length, true);
    head.setUint16(28, name.length, true);
    head.setUint32(42, offset, true);
    entry.set(name, 46);
    chunks.push(local);
    central.push(entry);
    offset += local.length;
  }
  const directory = central.reduce((sum, entry) => sum + entry.length, 0);
  const end = new Uint8Array(22);
  const tail = new DataView(end.buffer);
  tail.setUint32(0, 0x06054b50, true);
  tail.setUint16(8, parts.length, true);
  tail.setUint16(10, parts.length, true);
  tail.setUint32(12, directory, true);
  tail.setUint32(16, offset, true);
  return Buffer.concat([...chunks, ...central, end]);
}

const SHEET_HEAD = '<?xml version="1.0"?><worksheet><sheetData>';
const SHEET_TAIL = '</sheetData></worksheet>';

/** A workbook of the sheets given (name and the XML of its rows), with shared strings when given. */
function workbook(
  sheets: readonly { name: string; rows: string; declared?: number }[],
  shared?: string,
): Uint8Array {
  const parts: Part[] = [
    {
      name: 'xl/workbook.xml',
      text: `<workbook><sheets>${sheets
        .map(
          (sheet, index) =>
            `<sheet name="${sheet.name}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
        )
        .join('')}</sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      text: `<Relationships>${sheets
        .map(
          (_sheet, index) =>
            `<Relationship Id="rId${index + 1}" Target="worksheets/sheet${index + 1}.xml"/>`,
        )
        .join('')}</Relationships>`,
    },
    ...sheets.map((sheet, index): Part => ({
      name: `xl/worksheets/sheet${index + 1}.xml`,
      text: `${SHEET_HEAD}${sheet.rows}${SHEET_TAIL}`,
      ...(sheet.declared === undefined ? {} : { declared: sheet.declared }),
    })),
  ];
  if (shared !== undefined) parts.push({ name: 'xl/sharedStrings.xml', text: shared });
  return zip(parts);
}

const text = (value: string): Uint8Array => new TextEncoder().encode(value);

describe('the reader of XLSX files', () => {
  test('reads shared, inline and boolean strings, and a number as its text', () => {
    const rows =
      '<row r="1"><c r="A1" t="s"><v>1</v></c><c r="B1" t="inlineStr"><is><t>Inline Example</t></is></c>' +
      '<c r="C1" t="b"><v>1</v></c><c r="D1" t="b"><v>0</v></c><c r="E1"><v>42</v></c></row>';
    const bytes = workbook(
      [{ name: 'List', rows }],
      '<sst><si><t>Zero</t></si><si><t>Shared</t><t> Example</t></si></sst>',
    );
    expect(readRows(bytes)).toEqual([['Shared Example', 'Inline Example', 'TRUE', 'FALSE', '42']]);
  });

  test('places a cell by its column letters, past the 26th, and leaves the cells before it empty', () => {
    const rows =
      '<row r="1"><c r="B1" t="inlineStr"><is><t>Second</t></is></c></row>' +
      '<row r="3"><c r="AA3" t="inlineStr"><is><t>Far</t></is></c></row>';
    const [first, empty, third] = readRows(workbook([{ name: 'List', rows }]));
    expect(first).toEqual(['', 'Second']);
    expect(empty).toEqual([]);
    expect(third?.length).toBe(27);
    expect(third?.[26]).toBe('Far');
    expect(third?.slice(0, 26).every((cell) => cell === '')).toBe(true);
  });

  test('refuses a part whose declared size is over the cap, and reads one at the cap', () => {
    const rows = '<row r="1"><c r="A1" t="inlineStr"><is><t>Small</t></is></c></row>';
    const refused = ((): unknown => {
      try {
        return readRows(workbook([{ name: 'List', rows, declared: MOST_PART_BYTES + 1 }]));
      } catch (error) {
        return error;
      }
    })();
    expect(refused).toBeInstanceOf(SheetReadError);
    expect((refused as SheetReadError).reason).toBe('size');
    expect(readRows(workbook([{ name: 'List', rows, declared: MOST_PART_BYTES }]))).toEqual([
      ['Small'],
    ]);
  });

  test('reads the sheet by its name, the first when none is named, and refuses a name the file lacks', () => {
    const bytes = workbook([
      { name: 'First', rows: '<row r="1"><c r="A1" t="inlineStr"><is><t>One</t></is></c></row>' },
      { name: 'Second', rows: '<row r="1"><c r="A1" t="inlineStr"><is><t>Two</t></is></c></row>' },
    ]);
    expect(readRows(bytes)).toEqual([['One']]);
    expect(readRows(bytes, 'Second')).toEqual([['Two']]);
    expect(readRows(bytes, 'First')).toEqual([['One']]);
    expect(() => readRows(bytes, 'Third')).toThrow(SheetReadError);
    try {
      readRows(bytes, 'Third');
    } catch (error) {
      expect((error as SheetReadError).reason).toBe('sheet');
    }
  });
});

describe('the reader of CSV files', () => {
  test('splits by a semicolon when the first line holds more of them than commas, else by a comma', () => {
    expect(readRows(text('Given name;Family name\nAna;Example, Jr\n'))).toEqual([
      ['Given name', 'Family name'],
      ['Ana', 'Example, Jr'],
    ]);
    expect(readRows(text('Given name,Family name\nAna,Example; Jr\n'))).toEqual([
      ['Given name', 'Family name'],
      ['Ana', 'Example; Jr'],
    ]);
  });

  test('keeps a line break and a doubled quote inside a quoted field, and ends the row at the next break', () => {
    expect(
      readRows(text('Name,Note\r\n"Ana Example","line one\nline ""two"""\r\nToma,Plain\r\n')),
    ).toEqual([
      ['Name', 'Note'],
      ['Ana Example', 'line one\nline "two"'],
      ['Toma', 'Plain'],
    ]);
  });
});
