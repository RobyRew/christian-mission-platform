/**
 * Acceptance test 4 of docs/slices/P1-13.md (decisions 24 and 25, and what "The pieces" says the writer
 * refuses): a sheet as XLSX, read back by a reader of this file. The reader follows the ZIP's central
 * directory, compares every part with its CRC, reads the XML strictly (a character XML 1.0 does not allow, a
 * bare `&` or an unclosed element fails), joins the parts by their relationships, and gives each cell as its
 * type, its text as a spreadsheet program shows it, and its style.
 */
import { crc32, inflateRawSync } from 'node:zlib';

import { describe, expect, test, vi } from 'vitest';

import type { Cell, SheetColumn } from '../src/sheet.ts';
import { writeXlsx } from '../src/xlsx.ts';

// ---------------------------------------------------------------------------------------------------------
// The ZIP
// ---------------------------------------------------------------------------------------------------------

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;

/** The parts of a ZIP by name, each compared with its sizes and its CRC in both of its headers. */
function partsOf(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.byteLength - 22;
  expect(view.getUint32(end, true)).toBe(END);
  const count = view.getUint16(end + 10, true);
  const size = view.getUint32(end + 12, true);
  let at = view.getUint32(end + 16, true);
  expect(view.getUint16(end + 8, true)).toBe(count);
  expect(at + size).toBe(end);

  const parts = new Map<string, Uint8Array>();
  let next = 0;
  for (let index = 0; index < count; index += 1) {
    expect(view.getUint32(at, true)).toBe(CENTRAL);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packed = view.getUint32(at + 20, true);
    const plain = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.slice(at + 46, at + 46 + nameLength));

    // The parts stand one after the other, with no byte between them that no header speaks of.
    expect(local).toBe(next);
    expect(view.getUint32(local, true)).toBe(LOCAL);
    for (const [offset, value] of [
      [8, method],
      [26, nameLength],
    ] as const) {
      expect(view.getUint16(local + offset, true), name).toBe(value);
    }
    for (const [offset, value] of [
      [14, crc],
      [18, packed],
      [22, plain],
    ] as const) {
      expect(view.getUint32(local + offset, true), name).toBe(value);
    }
    expect(new TextDecoder().decode(bytes.slice(local + 30, local + 30 + nameLength))).toBe(name);
    const start = local + 30 + nameLength + view.getUint16(local + 28, true);
    const held = bytes.slice(start, start + packed);
    expect([0, 8]).toContain(method);
    const content = method === 8 ? new Uint8Array(inflateRawSync(held)) : held;
    expect(content.byteLength, name).toBe(plain);
    expect(crc32(content), name).toBe(crc);
    expect(parts.has(name), name).toBe(false);
    parts.set(name, content);

    next = start + packed;
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  expect(at).toBe(end);
  return parts;
}

// ---------------------------------------------------------------------------------------------------------
// The XML
// ---------------------------------------------------------------------------------------------------------

interface Element {
  name: string;
  attributes: Map<string, string>;
  children: Element[];
  text: string;
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function allowed(code: number): boolean {
  return (
    code === 0x9 ||
    code === 0xa ||
    code === 0xd ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) ||
    code >= 0x10000
  );
}

function unescapeXml(value: string): string {
  return value.replaceAll(/&([^;&]*;?)/g, (whole, rest: string) => {
    const name = rest.endsWith(';') ? rest.slice(0, -1) : '';
    const known = ENTITIES[name];
    if (known !== undefined) return known;
    const digits = /^#(?:x([0-9a-fA-F]+)|([0-9]+))$/.exec(name);
    if (digits === null) throw new Error(`a bare ampersand or an unknown entity: ${whole}`);
    const code =
      digits[1] === undefined
        ? Number.parseInt(digits[2] ?? '', 10)
        : Number.parseInt(digits[1], 16);
    if (!allowed(code)) throw new Error('a reference to a character XML does not allow');
    return String.fromCodePoint(code);
  });
}

/** The root of a document, read strictly; a line break is one line feed, as every XML reader makes it. */
function rootOf(bytes: Uint8Array): Element {
  const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replaceAll(/\r\n?/g, '\n');
  for (const character of source) {
    if (!allowed(character.codePointAt(0) ?? 0)) throw new Error('a character XML does not allow');
  }
  const body = source.replace(/^<\?xml [^?]*\?>\s*/, '');
  const top: Element = { name: '', attributes: new Map(), children: [], text: '' };
  const open: Element[] = [top];
  const token = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>|([^<]+)/gy;
  let read = 0;
  for (const match of body.matchAll(token)) {
    read += match[0].length;
    const [, closing, name = '', attributes = '', alone, text] = match;
    const here = open.at(-1);
    if (here === undefined) throw new Error('something follows the root');
    if (text !== undefined) {
      if (text.includes(']]>')) throw new Error('a text holds the end of a section');
      here.text += unescapeXml(text);
    } else if (closing === '/') {
      if (here.name !== name) throw new Error(`${name} closes ${here.name}`);
      open.pop();
    } else {
      const element: Element = { name, attributes: new Map(), children: [], text: '' };
      for (const [, key = '', value = ''] of attributes.matchAll(/([\w:.-]+)="([^"]*)"/g)) {
        if (element.attributes.has(key)) throw new Error(`${name} has ${key} twice`);
        element.attributes.set(key, unescapeXml(value));
      }
      here.children.push(element);
      if (alone !== '/') open.push(element);
    }
  }
  if (read !== body.length) throw new Error('the document cannot be read to its end');
  if (open.length !== 1) throw new Error('an element is not closed');
  const [root, ...others] = top.children;
  if (root === undefined || others.length > 0) throw new Error('a document has one root');
  return root;
}

function under(element: Element, name: string): Element[] {
  return element.children.flatMap((child) => [
    ...(child.name === name ? [child] : []),
    ...under(child, name),
  ]);
}

function one(element: Element, name: string): Element {
  const [found, ...others] = under(element, name);
  if (found === undefined || others.length > 0) throw new Error(`not exactly one ${name}`);
  return found;
}

/** A text as Excel reads it: `_xHHHH_` is the character of that number. */
function unescapeExcel(value: string): string {
  return value.replaceAll(/_x([0-9a-fA-F]{4})_/g, (_whole, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}

// ---------------------------------------------------------------------------------------------------------
// The workbook
// ---------------------------------------------------------------------------------------------------------

interface ReadCell {
  kind: 'text' | 'number' | 'date' | 'empty';
  value: string;
  /** Whether the cell's style marks a quoted text. */
  quoted: boolean;
}

interface ReadSheet {
  name: string;
  rows: ReadCell[][];
  sheet: Element;
  parts: Map<string, Uint8Array>;
}

const RELATIONS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** The part a relationship of `from` with that type leads to. */
function related(parts: Map<string, Uint8Array>, from: string, type: string): string {
  const folder = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
  const rels = parts.get(`${folder}_rels/${from.slice(folder.length)}.rels`);
  if (rels === undefined) throw new Error(`no relationships of ${from}`);
  const found = under(rootOf(rels), 'Relationship').filter(
    (each) => each.attributes.get('Type') === `${RELATIONS}/${type}`,
  );
  expect(found, type).toHaveLength(1);
  const target = found[0]?.attributes.get('Target') ?? '';
  return target.startsWith('/') ? target.slice(1) : `${folder}${target}`;
}

function partAt(parts: Map<string, Uint8Array>, name: string): Element {
  const found = parts.get(name);
  if (found === undefined) throw new Error(`no part ${name}`);
  return rootOf(found);
}

/** Whether a number format shows a day: one of the program's own, or one written out with years and days. */
function isDayFormat(id: number, codes: Map<number, string>): boolean {
  if (id >= 14 && id <= 17) return true;
  const code = codes.get(id) ?? '';
  return /y/i.test(code) && /d/i.test(code);
}

/** The column of a reference: `A` is 0, `AA` is 26. */
function columnOf(reference: string): number {
  const letters = /^([A-Z]+)[0-9]+$/.exec(reference)?.[1] ?? '';
  if (letters === '') throw new Error(`no reference: ${reference}`);
  return Array.from(letters).reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

const DAY = 86_400_000;

function open(bytes: Uint8Array): ReadSheet {
  const parts = partsOf(bytes);
  const workbookName = related(parts, '', 'officeDocument');
  const workbook = partAt(parts, workbookName);
  const styles = partAt(parts, related(parts, workbookName, 'styles'));
  const sheet = partAt(parts, related(parts, workbookName, 'worksheet'));

  const codes = new Map(
    under(styles, 'numFmt').map((each) => [
      Number(each.attributes.get('numFmtId')),
      each.attributes.get('formatCode') ?? '',
    ]),
  );
  const formats = one(styles, 'cellXfs').children;
  const rows = under(one(sheet, 'sheetData'), 'row').map((row, rowIndex) => {
    expect(Number(row.attributes.get('r') ?? rowIndex + 1)).toBe(rowIndex + 1);
    const cells: ReadCell[] = [];
    for (const cell of row.children) {
      expect(cell.name).toBe('c');
      const reference = cell.attributes.get('r');
      const index = reference === undefined ? cells.length : columnOf(reference);
      if (reference !== undefined) expect(reference.endsWith(String(rowIndex + 1))).toBe(true);
      expect(index).toBeGreaterThanOrEqual(cells.length);
      while (cells.length < index) cells.push({ kind: 'empty', value: '', quoted: false });

      const format = formats[Number(cell.attributes.get('s') ?? 0)];
      if (format === undefined) throw new Error('a cell has a style that is not there');
      const quoted = ['1', 'true'].includes(format.attributes.get('quotePrefix') ?? '');
      const type = cell.attributes.get('t') ?? 'n';
      if (type === 'inlineStr') {
        const texts = under(one(cell, 'is'), 't');
        const value = texts
          .map((each) =>
            each.attributes.get('xml:space') === 'preserve' ? each.text : each.text.trim(),
          )
          .join('');
        cells.push({ kind: 'text', value: unescapeExcel(value), quoted });
      } else {
        expect(type).toBe('n');
        const [held] = under(cell, 'v');
        if (held === undefined) {
          cells.push({ kind: 'empty', value: '', quoted });
          continue;
        }
        const number = Number(held.text);
        expect(Number.isFinite(number) && held.text.trim() !== '').toBe(true);
        const isDay = isDayFormat(Number(format.attributes.get('numFmtId') ?? 0), codes);
        cells.push(
          isDay
            ? {
                kind: 'date',
                // Day 60 is a 29 February 1900 that never was: from 1 March 1900 on, the days are counted
                // from 30 December 1899.
                value: new Date(Date.UTC(1899, 11, 30) + number * DAY).toISOString().slice(0, 10),
                quoted,
              }
            : { kind: 'number', value: String(number), quoted },
        );
      }
    }
    return cells;
  });
  return { name: one(workbook, 'sheet').attributes.get('name') ?? '', rows, sheet, parts };
}

// ---------------------------------------------------------------------------------------------------------
// What the tests write
// ---------------------------------------------------------------------------------------------------------

function text(value: string): Cell {
  return { type: 'text', value };
}

function write(
  rows: readonly (readonly Cell[])[],
  columns: readonly SheetColumn[] = (rows[0] ?? [null]).map((_, index) => ({
    header: `Column ${index + 1}`,
  })),
  name = 'Applications',
): Uint8Array {
  return writeXlsx({ name, columns, rows });
}

/** The one text as a program shows it, once written into a cell and read back. */
function again(value: string): ReadCell {
  const cell = open(write([[text(value)]])).rows[1]?.[0];
  if (cell === undefined) throw new Error('no cell');
  return cell;
}

const STARTS = ['=', '+', '-', '@', '\t', '\r', '\n', '＝', '＋', '－', '＠'];

describe('4. writeXlsx: the package', () => {
  test('is a ZIP of the six parts, each declared by its type', () => {
    const { parts } = open(write([[text('Ana')]]));
    expect(parts.size).toBe(6);
    const types = partAt(parts, '[Content_Types].xml');
    const declared = new Set(
      under(types, 'Override').map((each) => (each.attributes.get('PartName') ?? '').slice(1)),
    );
    const extensions = new Set(
      under(types, 'Default').map((each) => each.attributes.get('Extension') ?? ''),
    );
    for (const name of parts.keys()) {
      if (name === '[Content_Types].xml') continue;
      const extension = name.slice(name.lastIndexOf('.') + 1);
      expect(declared.has(name) || (extension === 'rels' && extensions.has('rels')), name).toBe(
        true,
      );
    }
    for (const name of declared) expect(parts.has(name), name).toBe(true);
  });

  test('carries the name of the sheet, what XML escapes in it included', () => {
    expect(open(write([[null]], undefined, 'Înscrieri & "more" <2030>')).name).toBe(
      'Înscrieri & "more" <2030>',
    );
  });

  test('the bytes of one input are the same whenever it is written', () => {
    const rows = [[text('Ștefan'), { type: 'number', value: 3 } as const]];
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-12T10:00:00Z'));
      const first = write(rows);
      vi.setSystemTime(new Date('2031-01-02T23:59:58Z'));
      expect(write(rows)).toEqual(first);
    } finally {
      vi.useRealTimers();
    }
  });

  test('has a frozen first row, a filter over the header and the widths asked for', () => {
    const columns = [
      { header: 'Name', width: 31 },
      { header: 'City' },
      { header: 'Age', width: 7 },
    ];
    const rows = [
      [text('Ana'), text('Satul Exemplu'), { type: 'number', value: 30 } as const],
      [text('Ion'), null, null],
    ];
    const { sheet } = open(write(rows, columns));
    const pane = one(sheet, 'pane');
    expect(pane.attributes.get('state')).toBe('frozen');
    expect(Number(pane.attributes.get('ySplit'))).toBe(1);
    expect(Number(pane.attributes.get('xSplit') ?? 0)).toBe(0);
    expect(one(sheet, 'autoFilter').attributes.get('ref')).toMatch(/^A1:C[13]$/);

    const widthOf = (column: number): number => {
      const found = under(sheet, 'col').find(
        (each) =>
          Number(each.attributes.get('min')) <= column &&
          Number(each.attributes.get('max')) >= column,
      );
      return Number(found?.attributes.get('width'));
    };
    expect(widthOf(1)).toBeGreaterThanOrEqual(31);
    expect(widthOf(1)).toBeLessThan(33);
    expect(widthOf(3)).toBeGreaterThanOrEqual(7);
    expect(widthOf(3)).toBeLessThan(9);
  });

  test('keeps its elements in the order the format asks for', () => {
    const order = [
      'sheetPr',
      'dimension',
      'sheetViews',
      'sheetFormatPr',
      'cols',
      'sheetData',
      'autoFilter',
    ];
    const names = open(write([[text('Ana')]], [{ header: 'Name', width: 20 }])).sheet.children.map(
      (child) => child.name,
    );
    const places = names.map((name) => order.indexOf(name));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(names).toContain('sheetData');
  });
});

describe('4. writeXlsx: the cells', () => {
  test.each([
    ['the characters of XML', 'a < b && c > d "e" \'f\' ]]> &amp; <f>1</f>'],
    ['line breaks', 'one\ntwo\n\nthree'],
    ['a carriage return', 'one\r\ntwo\rthree'],
    ['a tab', 'one\ttwo'],
    ['what Excel reads as a character', '_x0041_ and _x000D_ and _x005F_'],
    ['half of such a form', '_x0041 x0041_ _xZZZZ_ __x0041__'],
    ['an emoji', 'a 😀 b 👩‍👧'],
    ['the letters of the three languages', 'Ștefan Țepeș, Ñandú, Ünal'],
    ['blanks at both ends', '  Ana  '],
    ['digits that look like a number', '0722123456'],
    ['digits that look like a day', '2012-02-29'],
    ['a word that looks like a truth', 'TRUE'],
  ])('%s come back as they were, as a text', (_what, value) => {
    const cell = again(value);
    expect(cell.kind).toBe('text');
    expect(cell.value).toBe(value);
    expect(cell.quoted).toBe(false);
  });

  test('a lone surrogate becomes U+FFFD, and a pair stays', () => {
    expect(again('a\uD83Db').value).toBe('a�b');
    expect(again('a\uDE00').value).toBe('a�');
    expect(again('\uD83D').value).toBe('�');
    expect(again('\uDE00\uD83D').value).toBe('��');
  });

  test('a character XML does not allow is left out', () => {
    expect(again('a\u0001b\u0000c\u000Bd\u001Fe').value).toBe('abcde');
    expect(again('a￾b￿c').value).toBe('abc');
  });

  test('a number is a number, and a day is a day', () => {
    const rows: Cell[][] = [
      [
        { type: 'number', value: 17 },
        { type: 'number', value: -42.5 },
        { type: 'number', value: 0 },
        { type: 'date', value: '2012-02-29' },
        { type: 'date', value: '1900-03-01' },
        { type: 'date', value: '2030-12-31' },
      ],
    ];
    expect(open(write(rows)).rows[1]).toEqual([
      { kind: 'number', value: '17', quoted: false },
      { kind: 'number', value: '-42.5', quoted: false },
      { kind: 'number', value: '0', quoted: false },
      { kind: 'date', value: '2012-02-29', quoted: false },
      { kind: 'date', value: '1900-03-01', quoted: false },
      { kind: 'date', value: '2030-12-31', quoted: false },
    ]);
  });

  test('an empty cell leaves the cells after it in their columns, past the 26th too', () => {
    const row: Cell[] = Array.from({ length: 30 }, (_, index) =>
      index % 3 === 0 ? text(`at ${index}`) : null,
    );
    const read = open(write([row])).rows[1] ?? [];
    for (const [index, cell] of row.entries()) {
      const found = read[index];
      if (cell === null) expect(found?.value ?? '', String(index)).toBe('');
      else expect(found?.value, String(index)).toBe(`at ${index}`);
    }
  });

  test('a sheet with no row holds its header', () => {
    const { rows } = open(write([], [{ header: 'Name' }, { header: 'City' }]));
    expect(rows.map((row) => row.map((cell) => cell.value))).toEqual([['Name', 'City']]);
  });
});

describe('4. writeXlsx: formulas stay text', () => {
  test.each(STARTS)(
    'a text that starts with %j has the quoted style and its own characters',
    (c) => {
      for (const value of [`${c}1+1`, c, `${c}HYPERLINK("https://example.org")`]) {
        const cell = again(value);
        expect(cell.kind, JSON.stringify(value)).toBe('text');
        expect(cell.value, JSON.stringify(value)).toBe(value);
        expect(cell.quoted, JSON.stringify(value)).toBe(true);
      }
    },
  );

  test.each(STARTS)('a text with %j in the middle has the style of any text', (c) => {
    expect(again(`a${c}1`)).toEqual({ kind: 'text', value: `a${c}1`, quoted: false });
  });

  test('a header passes the same rule', () => {
    const columns = [{ header: '=SUM(A1:A9)' }, { header: '+40' }, { header: 'Name' }];
    const [header = []] = open(write([], columns)).rows;
    expect(header.map((cell) => cell.value)).toEqual(['=SUM(A1:A9)', '+40', 'Name']);
    expect(header.map((cell) => cell.kind)).toEqual(['text', 'text', 'text']);
    expect(header.map((cell) => cell.quoted)).toEqual([true, true, false]);
  });

  test('a formula uncovered by a character that is left out has the quoted style', () => {
    for (const hidden of ['\u0001', '\u0000', '￾']) {
      const cell = again(`${hidden}=1+1`);
      expect(cell.value, JSON.stringify(hidden)).toBe('=1+1');
      expect(cell.quoted, JSON.stringify(hidden)).toBe(true);
    }
  });

  test('no input gives a formula element', () => {
    const texts = [...STARTS.map((start) => `${start}1+1`), '<f>1+1</f>', '</t></is><f>1</f>'];
    const rows: Cell[][] = [
      ...texts.map((value) => [text(value), { type: 'number', value: -1 } as const]),
      [{ type: 'date', value: '2012-02-29' }, null],
    ];
    const columns = [{ header: '=1+1' }, { header: '<f>2</f>' }];
    const { sheet, rows: read } = open(write(rows, columns));
    expect(read).toHaveLength(rows.length + 1);
    expect(under(sheet, 'c').length).toBeGreaterThanOrEqual(texts.length * 2);
    expect(under(sheet, 'f')).toEqual([]);
    expect(
      under(sheet, 'c')
        .map((cell) => cell.attributes.get('t'))
        .filter((type) => type === 'str'),
    ).toEqual([]);
  });
});

describe('writeXlsx refuses before it writes', () => {
  test('a text over 32,767 characters, in a cell or a header', () => {
    const longest = 'a'.repeat(32_767);
    expect(again(longest).value).toHaveLength(32_767);
    expect(() => write([[text(`${longest}a`)]])).toThrow();
    expect(() => write([], [{ header: `${longest}a` }])).toThrow();
  });

  test('a sheet over 1,048,576 rows, the header counted', () => {
    const rows = new Array<readonly Cell[]>(1_048_576).fill([]);
    expect(() => write(rows, [{ header: 'Name' }])).toThrow();
  });

  test('a name out of the form of a sheet', () => {
    const longest = 'a'.repeat(31);
    expect(open(write([[null]], undefined, longest)).name).toBe(longest);
    const refused = [
      '',
      `${longest}a`,
      "'Ana",
      "Ana'",
      ...Array.from('[]:*?/\\').map((c) => `A${c}B`),
    ];
    for (const name of refused) {
      expect(() => write([[null]], undefined, name), JSON.stringify(name)).toThrow();
    }
  });

  test('a refusal holds no text of a cell', () => {
    const secret = 'Quorvalin';
    let message = '';
    try {
      write([[text(secret.repeat(4000))]]);
    } catch (error) {
      message = String(error);
    }
    expect(message).not.toBe('');
    expect(message).not.toContain(secret);
  });
});
