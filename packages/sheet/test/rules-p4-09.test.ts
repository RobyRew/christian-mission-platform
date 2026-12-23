/**
 * P4-09, the ZIP written part by part and the PDF writer's font (docs/hardening.md, "The rules their builders
 * named"): `writeZipStream` against `writeZip`, its refusals and its limit of parts; `glyphsOf` and
 * `textWidth` on Romanian letters; what `writePdf` embeds (only the fonts used, the subset's composite
 * components and glyph 0, the checksum adjustment of `head`) and that equal pages give equal bytes; and the
 * report font cut again against the module the writer reads.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

import { describe, expect, test } from 'vitest';

import { SheetError } from '../src/formula.ts';
import { glyphsOf, type PdfPage, textWidth, writePdf } from '../src/pdf.ts';
import { writeZip, writeZipStream } from '../src/xlsx.ts';

// ---------------------------------------------------------------------------------------------------------
// The ZIP
// ---------------------------------------------------------------------------------------------------------

type Part = readonly [name: string, bytes: Uint8Array];

async function* of(parts: readonly Part[]): AsyncGenerator<Part> {
  await Promise.resolve();
  for (const part of parts) yield part;
}

async function streamed(source: AsyncIterable<Part>): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of writeZipStream(source)) chunks.push(chunk);
  return Buffer.concat(chunks);
}

const PARTS: Part[] = [
  ['photo-1.jpg', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])],
  ['folder/photo-2.jpg', new Uint8Array(3000).fill(7)],
  ['index.csv', Buffer.from('name;inZip\nphoto-1.jpg;yes\n', 'utf8')],
];

describe('writeZipStream', () => {
  test('gives the bytes writeZip gives for the same files, and a file only once the one before it was taken', async () => {
    expect(await streamed(of(PARTS))).toEqual(Buffer.from(writeZip(PARTS)));

    // A part is asked for when the reader has taken the one before it and not earlier.
    const asked: string[] = [];
    async function* watched(): AsyncGenerator<Part> {
      await Promise.resolve();
      for (const part of PARTS) {
        asked.push(part[0]);
        yield part;
      }
    }
    const reader = writeZipStream(watched());
    await reader.next();
    expect(asked).toEqual(['photo-1.jpg']);
    await reader.next();
    expect(asked).toEqual(['photo-1.jpg', 'folder/photo-2.jpg']);
    await reader.return(undefined);
  });

  test('refuses a name that is not ASCII, has a backslash, starts with a slash or holds a .. part, where a plain name passes', async () => {
    const bytes = new Uint8Array([1]);
    for (const name of ['ñ.jpg', 'a\\b.jpg', '/a.jpg', '../a.jpg', 'a/../b.jpg', '']) {
      const error: unknown = await streamed(of([[name, bytes]])).catch((caught: unknown) => caught);
      expect([name, error instanceof SheetError ? error.reason : error]).toEqual([name, 'name']);
    }
    expect((await streamed(of([['a/b.jpg', bytes]]))).length).toBeGreaterThan(22);
  });

  test(
    'takes 65,535 parts and throws a RangeError for the 65,536th',
    { timeout: 120_000 },
    async () => {
      const parts = (count: number): Part[] =>
        Array.from({ length: count }, (_, index): Part => [`p${String(index)}`, new Uint8Array(0)]);
      const full = await streamed(of(parts(65_535)));
      expect(full.readUInt16LE(full.length - 22 + 10)).toBe(65_535);
      await expect(streamed(of(parts(65_536)))).rejects.toThrow(/65,535 files/);
    },
  );
});

// ---------------------------------------------------------------------------------------------------------
// The glyphs
// ---------------------------------------------------------------------------------------------------------

describe('glyphsOf and textWidth', () => {
  test('maps the Romanian letters through the font’s own map, without folding them to bare letters', () => {
    const letters = 'ăâîșțĂÂÎȘȚ';
    const glyphs = glyphsOf(letters);
    expect(glyphs.map((each) => each.text).join('')).toBe(letters);
    const question = glyphsOf('?')[0]?.glyph;
    const bare = glyphsOf('aaisstAAISST').map((each) => each.glyph);
    for (const [index, each] of glyphs.entries()) {
      expect(each.glyph).not.toBe(question);
      expect(each.glyph).not.toBe(bare[index]);
    }
  });

  test('draws a character outside the font as ?, and drops the controls', () => {
    expect(glyphsOf('日')).toEqual(glyphsOf('?'));
    expect(glyphsOf('a\u0000\tb\u001f\n').map((each) => each.text)).toEqual(['a', 'b']);
    // The control: the same text without controls gives the same glyphs.
    expect(glyphsOf('a\u0000\tb')).toEqual(glyphsOf('ab'));
  });
});

// ---------------------------------------------------------------------------------------------------------
// The PDF
// ---------------------------------------------------------------------------------------------------------

/** The numbered objects of a PDF, found by the offsets of its cross-reference table. */
function objectsOf(pdf: Uint8Array): Map<number, Buffer> {
  const bytes = Buffer.from(pdf);
  const text = bytes.toString('latin1');
  const start = Number(/startxref\n(\d+)\n%%EOF/.exec(text)?.[1]);
  const offsets = [...text.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map((each) =>
    Number(each[1]),
  );
  const found = new Map<number, Buffer>();
  for (const [index, at] of offsets.entries()) {
    const next = offsets[index + 1] ?? start;
    const whole = bytes.subarray(at, next);
    const head = `${String(index + 1)} 0 obj\n`;
    found.set(index + 1, whole.subarray(head.length, whole.length - '\nendobj\n'.length));
  }
  return found;
}

function streamOf(object: Buffer): Buffer {
  const at = object.indexOf('stream\n', 0, 'latin1');
  const end = object.lastIndexOf('\nendstream', object.length, 'latin1');
  return inflateSync(object.subarray(at + 'stream\n'.length, end));
}

interface Embedded {
  name: string;
  file: Buffer;
  widths: Map<number, number>;
}

/** The embedded fonts of a PDF: the name each declares, its font file and the widths of its `/W` array. */
function fontsOf(pdf: Uint8Array): Embedded[] {
  const objects = objectsOf(pdf);
  const fonts: Embedded[] = [];
  for (const body of objects.values()) {
    const text = body.toString('latin1');
    const descriptor = /\/FontDescriptor (\d+) 0 R/.exec(text);
    if (!text.includes('/CIDFontType2') || descriptor === null) continue;
    const described = objects.get(Number(descriptor[1]))?.toString('latin1') ?? '';
    const fileId = Number(/\/FontFile2 (\d+) 0 R/.exec(described)?.[1]);
    const file = objects.get(fileId);
    if (file === undefined) throw new Error('A font file the descriptor names is missing');
    const widths = new Map<number, number>();
    const list = /\/W \[(.*)\] \/CIDToGIDMap/.exec(text)?.[1] ?? '';
    for (const run of list.matchAll(/(\d+) \[([\d ]*)\]/g)) {
      for (const [index, width] of (run[2] ?? '').split(' ').entries()) {
        widths.set(Number(run[1]) + index, Number(width));
      }
    }
    fonts.push({
      name: /\/FontName \/(\S+)/.exec(described)?.[1] ?? '',
      file: streamOf(file),
      widths,
    });
  }
  return fonts;
}

function tableOf(font: Buffer, tag: string): { at: number; length: number } {
  const count = font.readUInt16BE(4);
  for (let index = 0; index < count; index += 1) {
    const record = 12 + index * 16;
    if (font.toString('latin1', record, record + 4) === tag) {
      return { at: font.readUInt32BE(record + 8), length: font.readUInt32BE(record + 12) };
    }
  }
  throw new Error(`The font has no table ${tag}`);
}

/** The bytes of glyph `index` in a subset written with the long table of places. */
function outlineOf(font: Buffer, index: number): Buffer {
  const loca = tableOf(font, 'loca');
  const glyf = tableOf(font, 'glyf');
  const start = font.readUInt32BE(loca.at + index * 4);
  const end = font.readUInt32BE(loca.at + index * 4 + 4);
  return font.subarray(glyf.at + start, glyf.at + end);
}

/** The glyphs a composite outline is drawn from. */
function componentsOf(outline: Buffer): number[] {
  if (outline.length < 10 || outline.readInt16BE(0) >= 0) return [];
  const found: number[] = [];
  let at = 10;
  for (;;) {
    const flags = outline.readUInt16BE(at);
    found.push(outline.readUInt16BE(at + 2));
    at += 4 + ((flags & 0x1) !== 0 ? 4 : 2);
    if ((flags & 0x8) !== 0) at += 2;
    else if ((flags & 0x40) !== 0) at += 4;
    else if ((flags & 0x80) !== 0) at += 8;
    if ((flags & 0x20) === 0) return found;
  }
}

function pageOf(text: string, bold = false): PdfPage {
  return { items: [{ kind: 'text', x: 56, y: 72, text, size: 11, bold }] };
}

const ROMANIAN = 'Ședința ăâîțȚȘĂÂÎ 1 234,50';

describe('writePdf', () => {
  test('embeds a font only when its text is used, and gives equal bytes for equal pages', () => {
    const regular = writePdf([pageOf(ROMANIAN)], { title: 'Example' });
    const names = (pdf: Uint8Array) =>
      fontsOf(pdf).map((each) => each.name.replace(/^[A-Z]{6}\+/, ''));
    expect(names(regular)).toEqual(['Inter-Regular']);
    expect(names(writePdf([pageOf(ROMANIAN, true)], { title: 'Example' }))).toEqual([
      'Inter-SemiBold',
    ]);
    expect(
      names(writePdf([pageOf(ROMANIAN), pageOf(ROMANIAN, true)], { title: 'Example' })),
    ).toEqual(['Inter-Regular', 'Inter-SemiBold']);
    expect(Buffer.from(writePdf([pageOf(ROMANIAN)], { title: 'Example' }))).toEqual(
      Buffer.from(regular),
    );
    expect(Buffer.from(writePdf([pageOf(ROMANIAN)], { title: 'Other' }))).not.toEqual(
      Buffer.from(regular),
    );
  });

  test('the subset keeps the used glyphs, the components of the composite ones and glyph 0, and no other', () => {
    const pdf = writePdf([pageOf(ROMANIAN)], { title: 'Example' });
    const [embedded] = fontsOf(pdf);
    const font = embedded?.file;
    if (font === undefined) throw new Error('No font was embedded');
    const used = new Set(glyphsOf(ROMANIAN).map((each) => each.glyph));
    const space = glyphsOf(' ')[0]?.glyph;
    let composites = 0;
    for (const glyph of used) {
      const outline = outlineOf(font, glyph);
      // A space has no outline; every other used glyph keeps its own.
      if (glyph !== space) expect([glyph, outline.length > 0]).toEqual([glyph, true]);
      for (const part of componentsOf(outline)) {
        composites += 1;
        expect([glyph, part, outlineOf(font, part).length > 0]).toEqual([glyph, part, true]);
      }
    }
    expect(composites).toBeGreaterThan(0);
    // Glyph 0 has no outline in this font, so its keeping shows in the subset's tag alone, which the writer
    // draws from the kept glyphs: the used ones, the components and glyph 0.
    const kept = new Set<number>([0, ...used]);
    const glyphCount = tableOf(font, 'loca').length / 4 - 1;
    for (let glyph = 0; glyph < glyphCount; glyph += 1) {
      if (outlineOf(font, glyph).length > 0) kept.add(glyph);
    }
    const digest = createHash('sha256')
      .update(
        `${embedded?.name.replace(/^[A-Z]{6}\+/, '') ?? ''}:${[...kept].sort((a, b) => a - b).join(',')}`,
      )
      .digest();
    const tag = Array.from(digest.subarray(0, 6), (byte) =>
      String.fromCharCode(65 + (byte % 26)),
    ).join('');
    expect(embedded?.name.slice(0, 6)).toBe(tag);
    // A glyph nothing uses is emptied: the letter z is neither drawn nor a component of a drawn one.
    const unused = glyphsOf('z')[0]?.glyph ?? -1;
    expect(used.has(unused)).toBe(false);
    expect(outlineOf(font, unused).length).toBe(0);
  });

  test('the font file’s checksum adjustment makes the whole file sum to 0xB1B0AFBA', () => {
    const [embedded] = fontsOf(writePdf([pageOf(ROMANIAN)], { title: 'Example' }));
    const font = embedded?.file;
    if (font === undefined) throw new Error('No font was embedded');
    const padded = Buffer.concat([font, Buffer.alloc((4 - (font.length % 4)) % 4)]);
    let sum = 0;
    for (let at = 0; at < padded.length; at += 4) sum = (sum + padded.readUInt32BE(at)) >>> 0;
    expect(sum).toBe(0xb1b0afba);
  });

  test('textWidth is the sum of the widths the /W array declares, at the size given', () => {
    for (const bold of [false, true]) {
      const [embedded] = fontsOf(writePdf([pageOf(ROMANIAN, bold)], { title: 'Example' }));
      const widths = embedded?.widths ?? new Map<number, number>();
      let thousandths = 0;
      for (const { glyph } of glyphsOf(ROMANIAN, bold))
        thousandths += widths.get(glyph) ?? Number.NaN;
      expect(textWidth(ROMANIAN, 11, bold)).toBeCloseTo((thousandths * 11) / 1000, 9);
      expect(thousandths).toBeGreaterThan(0);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// The font module
// ---------------------------------------------------------------------------------------------------------

describe('the report font', () => {
  test('cut again, gives the text of inter-report.ts', { timeout: 120_000 }, () => {
    const written = readFileSync(new URL('../src/fonts/inter-report.ts', import.meta.url), 'utf8');
    // The script of packages/ui is run in a process of its own: it has the types of its subsetter, which
    // this package does not.
    const script = new URL('../../ui/scripts/cut-report-font.ts', import.meta.url).href;
    const cut = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { reportFontModule } from ${JSON.stringify(script)}; process.stdout.write(await reportFontModule());`,
      ],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    );
    expect(cut).toBe(written);
  });
});
