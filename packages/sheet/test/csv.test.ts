/**
 * Acceptance test 5 of docs/slices/P1-13.md (decision 25): a sheet as CSV. The bytes are compared whole where
 * the rule gives them, and read back by a reader of this file, which knows RFC 4180 and nothing of the writer.
 */
import { describe, expect, test } from 'vitest';

import { writeCsv } from '../src/csv.ts';
import type { Cell } from '../src/sheet.ts';

type Separator = ',' | ';';

const MARK = [0xef, 0xbb, 0xbf];

const STARTS = ['=', '+', '-', '@', '\t', '\r', '\n', '＝', '＋', '－', '＠'];

function text(value: string): Cell {
  return { type: 'text', value };
}

function bytesOf(
  headers: readonly string[],
  rows: readonly (readonly Cell[])[],
  separator: Separator = ',',
): Uint8Array {
  const columns = headers.map((header) => ({ header }));
  return writeCsv({ name: 'Applications', columns, rows }, { separator });
}

/** The file as text, without its mark; fails when the mark is not there or the bytes are not UTF-8. */
function textOf(bytes: Uint8Array): string {
  expect([...bytes.slice(0, 3)]).toEqual(MARK);
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.slice(3));
}

/** The records of a CSV file: a quoted field may hold the separator, line breaks and doubled quotes. */
function recordsOf(source: string, separator: Separator): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let at = 0;
  while (at < source.length) {
    if (field === '' && source[at] === '"') {
      at += 1;
      for (;;) {
        const end = source.indexOf('"', at);
        if (end === -1) throw new Error('a quoted field has no end');
        field += source.slice(at, end);
        at = end + 1;
        if (source[at] !== '"') break;
        field += '"';
        at += 1;
      }
      if (at < source.length && source[at] !== separator && !source.startsWith('\r\n', at)) {
        throw new Error('something follows the end of a quoted field');
      }
      if (at >= source.length) throw new Error('the last line has no end');
    }
    if (source[at] === separator) {
      record.push(field);
      field = '';
      at += 1;
    } else if (source.startsWith('\r\n', at)) {
      record.push(field);
      records.push(record);
      record = [];
      field = '';
      at += 2;
    } else {
      const character = source[at] ?? '';
      if (character === '\r' || character === '\n' || character === '"') {
        throw new Error('a bare field holds a quote or a line break');
      }
      field += character;
      at += 1;
    }
  }
  if (field !== '' || record.length > 0) throw new Error('the last line has no end');
  return records;
}

function read(
  headers: readonly string[],
  rows: readonly (readonly Cell[])[],
  separator: Separator = ',',
): string[][] {
  return recordsOf(textOf(bytesOf(headers, rows, separator)), separator);
}

describe('5. writeCsv', () => {
  test('starts with the mark, ends each line with CRLF and writes UTF-8', () => {
    const bytes = bytesOf(['Name', 'City'], [[text('Ștefan'), text('Satul Exemplu')]]);
    expect(textOf(bytes)).toBe('Name,City\r\nȘtefan,Satul Exemplu\r\n');
  });

  test('writes the header alone for no row', () => {
    expect(textOf(bytesOf(['Name', 'City'], []))).toBe('Name,City\r\n');
  });

  test('writes the separator asked for', () => {
    const row = [text('a,b'), text('c;d'), text('e')];
    expect(textOf(bytesOf(['A', 'B', 'C'], [row], ','))).toBe('A,B,C\r\n"a,b",c;d,e\r\n');
    expect(textOf(bytesOf(['A', 'B', 'C'], [row], ';'))).toBe('A;B;C\r\na,b;"c;d";e\r\n');
  });

  test('quotes a field that holds a quote or a line break, and doubles its quotes', () => {
    const row = [text('say "yes"'), text('one\ntwo'), text('one\r\ntwo'), text('plain')];
    expect(textOf(bytesOf(['A', 'B', 'C', 'D'], [row]))).toBe(
      'A,B,C,D\r\n"say ""yes""","one\ntwo","one\r\ntwo",plain\r\n',
    );
  });

  test('an empty cell and an empty text are an empty field', () => {
    expect(textOf(bytesOf(['A', 'B', 'C'], [[null, text(''), text('x')]]))).toBe(
      'A,B,C\r\n,,x\r\n',
    );
  });

  test('writes a number and a day as such, a negative number without a quote mark', () => {
    const row: Cell[] = [
      { type: 'number', value: 17 },
      { type: 'number', value: -5 },
      { type: 'number', value: 0 },
      { type: 'date', value: '2012-02-29' },
    ];
    expect(textOf(bytesOf(['A', 'B', 'C', 'D'], [row]))).toBe('A,B,C,D\r\n17,-5,0,2012-02-29\r\n');
  });

  test.each([',', ';'] as const)(
    'a text that starts a formula gets one quote mark before it, with the separator %s',
    (separator) => {
      for (const start of STARTS) {
        const value = `${start}1+1`;
        const [, row] = read(['A', 'B'], [[text(value), text('after')]], separator);
        expect(row, JSON.stringify(start)).toEqual([`'${value}`, 'after']);
      }
    },
  );

  test('a text of one such character alone gets the quote mark', () => {
    for (const start of STARTS) {
      expect(read(['A'], [[text(start)]])[1], JSON.stringify(start)).toEqual([`'${start}`]);
    }
  });

  test('a text with one in the middle stays as it is', () => {
    for (const start of STARTS) {
      const value = `a${start}1`;
      expect(read(['A'], [[text(value)]])[1], JSON.stringify(start)).toEqual([value]);
    }
  });

  test('a text that starts a formula and needs quoting gets both', () => {
    expect(textOf(bytesOf(['A'], [[text('=HYPERLINK("https://example.org","x")')]]))).toBe(
      'A\r\n"\'=HYPERLINK(""https://example.org"",""x"")"\r\n',
    );
  });

  test('a phone keeps its digits behind the quote mark', () => {
    expect(read(['Phone'], [[text('+40722123456')]])[1]).toEqual(["'+40722123456"]);
  });

  test('a header passes the same rule', () => {
    for (const start of STARTS) {
      const [header] = read([`${start}SUM(A1)`, 'plain'], []);
      expect(header, JSON.stringify(start)).toEqual([`'${start}SUM(A1)`, 'plain']);
    }
  });

  test('a character left out of a text leaves no formula at its start', () => {
    for (const hidden of ['\u0001', '\u0000', '￾', '\u0001\u0002']) {
      const [, row] = read(['A'], [[text(`${hidden}=1+1`)]]);
      const [field = ''] = row ?? [];
      expect(field, JSON.stringify(hidden)).toContain('=1+1');
      expect(STARTS.includes(field.charAt(0)), JSON.stringify(hidden)).toBe(false);
    }
  });

  test('a lone surrogate becomes U+FFFD, and a pair stays', () => {
    expect(read(['A', 'B'], [[text('a\uD83Db'), text('😀')]])[1]).toEqual(['a�b', '😀']);
  });

  test('every row has a field for each column', () => {
    const rows = read(
      ['A', 'B', 'C'],
      [
        [text('1'), null, text('3')],
        [null, null, null],
      ],
    );
    expect(rows.map((row) => row.length)).toEqual([3, 3, 3]);
  });

  test('the bytes of one input are the same', () => {
    const rows = [[text('=1'), text('Ștefan')]];
    expect(bytesOf(['A', 'B'], rows)).toEqual(bytesOf(['A', 'B'], rows));
  });
});
