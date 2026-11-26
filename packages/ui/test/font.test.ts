import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { brotliDecompressSync } from 'node:zlib';

import postcss from 'postcss';
import { describe, expect, test } from 'vitest';

import {
  CHARACTER_RANGES,
  characters,
  cutFont,
  FEATURES,
  FONT_FILE,
  LICENCE_FILE,
  unicodeRange,
} from '../scripts/cut-font.ts';

const FACE_FILE = new URL('../src/fonts.css', import.meta.url);

const served = readFileSync(FONT_FILE);

interface Tables {
  /** Every table, one after the other, as the file's single compressed stream holds them. */
  all: Buffer;
  /** The table that maps characters to glyphs. */
  cmap: Buffer;
}

/**
 * The tables of a WOFF2 file, decompressed: a 48-byte header, a directory with one entry per table, then
 * one Brotli stream that holds them all in the order of the directory.
 */
function tablesOf(file: Buffer): Tables {
  const tableCount = file.readUInt16BE(12);
  const compressedSize = file.readUInt32BE(20);
  let at = 48;
  /** Reads a number written seven bits to a byte, the top bit saying that another byte follows. */
  const readNumber = (): number => {
    let value = 0;
    for (;;) {
      const byte = file[at] ?? 0;
      at += 1;
      value = value * 128 + (byte & 0x7f);
      if ((byte & 0x80) === 0) return value;
    }
  };
  let offset = 0;
  let cmap = { offset: -1, length: 0 };
  for (let table = 0; table < tableCount; table += 1) {
    const flags = file[at] ?? 0;
    at += 1;
    const known = flags & 0x3f;
    const version = flags >> 6;
    // 63 says a four-letter tag follows; 10 and 11 are the glyph tables, transformed when the version is 0.
    if (known === 0x3f) at += 4;
    const originalLength = readNumber();
    const transformed = known === 10 || known === 11 ? version === 0 : version !== 0;
    const length = transformed ? readNumber() : originalLength;
    // 0 is the table that maps characters to glyphs.
    if (known === 0) cmap = { offset, length };
    offset += length;
  }
  const all = brotliDecompressSync(file.subarray(at, at + compressedSize));
  return { all, cmap: all.subarray(cmap.offset, cmap.offset + cmap.length) };
}

/** The code points one subtable of a character map gives a glyph to. Formats 4 and 12 are read. */
function codePointsOfSubtable(cmap: Buffer, start: number): Set<number> {
  const mapped = new Set<number>();
  const format = cmap.readUInt16BE(start);
  if (format === 12) {
    for (let group = 0; group < cmap.readUInt32BE(start + 12); group += 1) {
      const first = cmap.readUInt32BE(start + 16 + group * 12);
      const last = cmap.readUInt32BE(start + 20 + group * 12);
      const firstGlyph = cmap.readUInt32BE(start + 24 + group * 12);
      for (let code = first; code <= last; code += 1) {
        if (firstGlyph + (code - first) !== 0) mapped.add(code);
      }
    }
  } else if (format === 4) {
    const segments = cmap.readUInt16BE(start + 6) / 2;
    const ends = start + 14;
    const starts = ends + segments * 2 + 2;
    const deltas = starts + segments * 2;
    const rangeOffsets = deltas + segments * 2;
    for (let segment = 0; segment < segments; segment += 1) {
      const first = cmap.readUInt16BE(starts + segment * 2);
      const last = cmap.readUInt16BE(ends + segment * 2);
      const delta = cmap.readUInt16BE(deltas + segment * 2);
      const rangeOffset = cmap.readUInt16BE(rangeOffsets + segment * 2);
      for (let code = first; code <= last && code < 0xffff; code += 1) {
        const glyph =
          rangeOffset === 0
            ? (code + delta) & 0xffff
            : cmap.readUInt16BE(rangeOffsets + segment * 2 + rangeOffset + (code - first) * 2);
        if (glyph !== 0) mapped.add(code);
      }
    }
  } else {
    throw new Error(`a character map of format ${String(format)} is not read by this test`);
  }
  return mapped;
}

/**
 * The code points a font gives a glyph to, whichever of its Unicode subtables a browser picks: a character
 * counts only when every one of them has it.
 */
function codePointsOf(cmap: Buffer): Set<number> {
  const subtables = new Set<number>();
  for (let record = 0; record < cmap.readUInt16BE(2); record += 1) {
    const platform = cmap.readUInt16BE(4 + record * 8);
    const encoding = cmap.readUInt16BE(4 + record * 8 + 2);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (unicode) subtables.add(cmap.readUInt32BE(4 + record * 8 + 4));
  }
  const sets = [...subtables].map((start) => codePointsOfSubtable(cmap, start));
  const [first, ...others] = sets;
  if (first === undefined) return new Set();
  return new Set([...first].filter((code) => others.every((other) => other.has(code))));
}

/** A character map built for the test: a header, one record per subtable, then the subtables. */
function characterMap(
  ...subtables: { platform: number; encoding: number; table: Buffer }[]
): Buffer {
  const header = Buffer.alloc(4 + subtables.length * 8);
  header.writeUInt16BE(subtables.length, 2);
  let offset = header.length;
  subtables.forEach(({ platform, encoding, table }, index) => {
    header.writeUInt16BE(platform, 4 + index * 8);
    header.writeUInt16BE(encoding, 4 + index * 8 + 2);
    header.writeUInt32BE(offset, 4 + index * 8 + 4);
    offset += table.length;
  });
  return Buffer.concat([header, ...subtables.map(({ table }) => table)]);
}

/** A subtable of format 12 with the groups given as first code, last code, first glyph. */
function format12(...groups: [number, number, number][]): Buffer {
  const table = Buffer.alloc(16 + groups.length * 12);
  table.writeUInt16BE(12, 0);
  table.writeUInt32BE(table.length, 4);
  table.writeUInt32BE(groups.length, 12);
  groups.forEach((group, index) => {
    group.forEach((value, field) => table.writeUInt32BE(value, 16 + index * 12 + field * 4));
  });
  return table;
}

/** Whether the tables hold `text`, as the name table writes it for either platform. */
function holds(tables: Buffer, text: string): boolean {
  return (
    tables.includes(Buffer.from(text, 'utf16le').swap16()) ||
    tables.includes(Buffer.from(text, 'latin1'))
  );
}

describe('the font served to devices without the system font', () => {
  test('is what the cutting script produces from the installed font', async () => {
    const cut = await cutFont();
    expect(cut.byteLength).toBe(served.byteLength);
    expect(cut.equals(served)).toBe(true);
  }, 60_000);

  test('is a WOFF2 file of at most 64 KB', () => {
    expect(served.subarray(0, 4).toString('latin1')).toBe('wOF2');
    expect(served.byteLength).toBeLessThanOrEqual(64 * 1024);
  });

  test('carries its copyright, its licence and where to read it in its own records', () => {
    const tables = tablesOf(served).all;
    expect(holds(tables, 'The Inter Project Authors')).toBe(true);
    expect(holds(tables, 'SIL Open Font License')).toBe(true);
    expect(holds(tables, 'scripts.sil.org/OFL')).toBe(true);
    expect(holds(tables, 'a text the font does not hold')).toBe(false);
  });

  test('travels with the licence of the font it is cut from', () => {
    const source = createRequire(import.meta.url).resolve('inter-ui/LICENSE.txt');
    const licence = readFileSync(LICENCE_FILE, 'utf8');
    expect(licence).toBe(readFileSync(source, 'utf8'));
    expect(licence).toContain('SIL Open Font License, Version 1.1');
  });
});

describe('the served file', () => {
  const mapped = codePointsOf(tablesOf(served).cmap);

  test('maps every character of the list to a glyph, and no other', () => {
    const listed = Array.from(characters(), (character) => character.codePointAt(0) ?? 0);
    expect(listed.filter((code) => !mapped.has(code))).toEqual([]);
    expect([...mapped].filter((code) => !listed.includes(code))).toEqual([]);
    expect(mapped.size).toBe(232);
  });

  test('has the letters Romanian adds to the Latin alphabet, and none of another script', () => {
    for (const letter of 'ĂăÂâÎîȘșȚț')
      expect(mapped.has(letter.codePointAt(0) ?? 0), letter).toBe(true);
    for (const letter of 'ЖдΩαệ')
      expect(mapped.has(letter.codePointAt(0) ?? 0), letter).toBe(false);
  });
});

describe('the reading of a character map in this test', () => {
  test('does not count a character that a group maps to the missing glyph', () => {
    const cmap = characterMap({
      platform: 3,
      encoding: 10,
      table: format12([0x41, 0x41, 0], [0x42, 0x43, 5]),
    });
    expect([...codePointsOf(cmap)]).toEqual([0x42, 0x43]);
  });

  test('counts a character only when every Unicode subtable has it', () => {
    const cmap = characterMap(
      { platform: 3, encoding: 1, table: format12([0x41, 0x42, 1], [0x219, 0x219, 9]) },
      { platform: 3, encoding: 10, table: format12([0x41, 0x42, 1]) },
      { platform: 1, encoding: 0, table: format12([0x41, 0x41, 1]) },
    );
    expect([...codePointsOf(cmap)]).toEqual([0x41, 0x42]);
  });

  test('refuses a format it does not read', () => {
    const table = Buffer.alloc(8);
    table.writeUInt16BE(6, 0);
    expect(() => codePointsOf(characterMap({ platform: 0, encoding: 3, table }))).toThrow(
      'format 6',
    );
  });
});

describe('the range the font face declares', () => {
  test('is the list of characters the font is cut to', () => {
    const declared: string[] = [];
    postcss.parse(readFileSync(FACE_FILE, 'utf8')).walkAtRules('font-face', (face) => {
      face.walkDecls('unicode-range', (declaration) => {
        declared.push(declaration.value.replace(/\s+/g, ' '));
      });
    });
    expect(declared).toEqual([unicodeRange()]);
  });

  test('writes a single code point alone and a run as first and last', () => {
    expect(unicodeRange()).toContain('U+0020-007E, U+00A0-00AC, U+00AE-00FF');
    expect(unicodeRange()).toContain('U+2026, U+202F, U+2030');
    expect(unicodeRange().endsWith('U+2212')).toBe(true);
  });
});

describe('the characters the list holds', () => {
  const held = characters();

  test('are the letters of English, Romanian and Spanish', () => {
    for (const letter of 'AaZz ĂăÂâÎîȘșȚț ÁáÉéÍíÓóÚúÜüÑñ') expect(held, letter).toContain(letter);
  });

  test('include the cedilla forms older Romanian keyboards type', () => {
    for (const letter of 'ŞşŢţ') expect(held, letter).toContain(letter);
  });

  test('include figures, the marks of the three languages, and the signs the interfaces use', () => {
    for (const sign of '0123456789.,;:!?¿¡\'"„”“’«»-–—…€$£%&@/()+−×→↓•™') {
      expect(held, sign).toContain(sign);
    }
  });

  test('leave out other scripts, and the soft hyphen, for which the font has no glyph', () => {
    for (const letter of 'ЖдΩαệİğŁő\u00ad') expect(held, letter).not.toContain(letter);
  });

  test('are listed as ranges in rising order that do not overlap, each with its reason', () => {
    let previous = 0;
    for (const [first, last, reason] of CHARACTER_RANGES) {
      expect(first).toBeGreaterThan(previous);
      expect(last).toBeGreaterThanOrEqual(first);
      expect(reason).not.toBe('');
      previous = last;
    }
    expect(held).toHaveLength(new Set(held).size);
  });
});

describe('the layout features the font keeps', () => {
  test('include tabular figures, kerning and the forms a language asks for', () => {
    expect(FEATURES).toEqual(expect.arrayContaining(['tnum', 'kern', 'locl', 'calt', 'ccmp']));
  });

  test('are four-letter tags, each once, in alphabetical order', () => {
    expect(FEATURES.every((tag) => /^[a-z0-9]{4}$/.test(tag))).toBe(true);
    expect(FEATURES).toEqual([...new Set(FEATURES)].sort());
  });
});
