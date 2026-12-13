/**
 * Pages as a PDF (docs/slices/P3-04.md, choice 11: the report of a season's money), written with no package
 * but Node's own `zlib`. It writes and does not read.
 *
 * What to know before changing it:
 *
 * - The fonts are two of the fourteen every reader carries, Helvetica and Helvetica-Bold, in the encoding
 *   WinAnsi: nothing is embedded, so a file stays small and a reader draws it alike. A character outside that
 *   encoding is written without its mark when it has one (`ș` as `s`), else as `?` (`encodeText`).
 * - Widths are the fonts' own metrics for the printable ASCII range; a character beyond it is measured as a
 *   digit. They are what right-aligned amounts and wrapped lines are measured by (`textWidth`, `wrapText`).
 * - Places are in points from the top left of an A4 page, as a page is laid out; the writer turns them into
 *   the PDF's own, from the bottom left.
 * - Each page's drawing is one stream, compressed; the cross-reference table counts bytes, so every part is
 *   written as Latin-1 bytes and measured as such. The file holds no moment of its own: the same pages give
 *   the same bytes.
 */
import { deflateSync } from 'node:zlib';

/** An A4 page, in points. */
export const PAGE_WIDTH = 595.28;
export const PAGE_HEIGHT = 841.89;

/** A grey from 0 (black) to 1 (white). */
type Grey = number;

export type PdfItem =
  | {
      kind: 'text';
      x: number;
      y: number;
      text: string;
      size: number;
      bold?: boolean | undefined;
      /** `right`: `x` is where the text ends. */
      align?: 'left' | 'right' | undefined;
      grey?: Grey | undefined;
    }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; width?: number; grey?: Grey }
  | { kind: 'rect'; x: number; y: number; width: number; height: number; grey: Grey };

export interface PdfPage {
  items: readonly PdfItem[];
}

/** Helvetica's widths of the characters 32 to 126, in thousandths of the size. */
const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
  611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
  222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/** Helvetica-Bold's widths of the characters 32 to 126. */
const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667,
  611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556,
  278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

/** The characters of WinAnsi between 128 and 159, by the byte that writes them. */
const WIN_ANSI_HIGH: Readonly<Record<string, number>> = {
  '€': 0x80,
  '‚': 0x82,
  ƒ: 0x83,
  '„': 0x84,
  '…': 0x85,
  '†': 0x86,
  '‡': 0x87,
  ˆ: 0x88,
  '‰': 0x89,
  Š: 0x8a,
  '‹': 0x8b,
  Œ: 0x8c,
  Ž: 0x8e,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '•': 0x95,
  '–': 0x96,
  '—': 0x97,
  '˜': 0x98,
  '™': 0x99,
  š: 0x9a,
  '›': 0x9b,
  œ: 0x9c,
  ž: 0x9e,
  Ÿ: 0x9f,
};

/** The byte of one character in WinAnsi, or nothing. The spaces of number formats are plain spaces. */
function byteOf(character: string): number | undefined {
  if (character === ' ' || character === ' ' || character === ' ') return 0x20;
  const code = character.codePointAt(0) ?? 0;
  if (code >= 0x20 && code <= 0x7e) return code;
  if (code >= 0xa0 && code <= 0xff) return code;
  return WIN_ANSI_HIGH[character];
}

/** A text as the bytes of WinAnsi: a letter outside it without its mark, else `?`; no control character. */
export function encodeText(text: string): number[] {
  const bytes: number[] = [];
  for (const character of text) {
    const direct = byteOf(character);
    if (direct !== undefined) {
      bytes.push(direct);
      continue;
    }
    if (/\p{Cc}/u.test(character)) continue;
    const bare = character.normalize('NFD').replace(/\p{M}/gu, '');
    const folded = Array.from(bare, byteOf);
    if (bare !== '' && folded.every((byte) => byte !== undefined)) bytes.push(...folded);
    else bytes.push(0x3f);
  }
  return bytes;
}

/** The width of a text in points at `size`. */
export function textWidth(text: string, size: number, bold = false): number {
  const widths = bold ? BOLD : REGULAR;
  let thousandths = 0;
  for (const byte of encodeText(text)) {
    thousandths += byte >= 32 && byte <= 126 ? (widths[byte - 32] ?? 556) : 556;
  }
  return (thousandths * size) / 1000;
}

/** A text broken at its spaces into lines no wider than `width`; a word wider than that stands alone. */
export function wrapText(text: string, size: number, width: number, bold = false): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter((each) => each !== '')) {
      const tried = line === '' ? word : `${line} ${word}`;
      if (line !== '' && textWidth(tried, size, bold) > width) {
        lines.push(line);
        line = word;
      } else {
        line = tried;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** A PDF string of the bytes: `(…)` with its parentheses and backslashes escaped, others as octal. */
function pdfString(bytes: readonly number[]): string {
  let written = '(';
  for (const byte of bytes) {
    if (byte === 0x28 || byte === 0x29 || byte === 0x5c)
      written += `\\${String.fromCharCode(byte)}`;
    else if (byte < 0x20 || byte > 0x7e) written += `\\${byte.toString(8).padStart(3, '0')}`;
    else written += String.fromCharCode(byte);
  }
  return `${written})`;
}

/** A number as a PDF writes it: at most two decimals, no exponent. */
function num(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isFinite(rounded) ? String(rounded) : '0';
}

function drawing(page: PdfPage): string {
  const parts: string[] = [];
  for (const item of page.items) {
    switch (item.kind) {
      case 'rect':
        parts.push(
          `${num(item.grey)} g ${num(item.x)} ${num(PAGE_HEIGHT - item.y - item.height)} ` +
            `${num(item.width)} ${num(item.height)} re f 0 g`,
        );
        break;
      case 'line':
        parts.push(
          `${num(item.grey ?? 0)} G ${num(item.width ?? 0.5)} w ${num(item.x1)} ${num(PAGE_HEIGHT - item.y1)} m ` +
            `${num(item.x2)} ${num(PAGE_HEIGHT - item.y2)} l S 0 G`,
        );
        break;
      case 'text': {
        const bold = item.bold === true;
        const x = item.align === 'right' ? item.x - textWidth(item.text, item.size, bold) : item.x;
        parts.push(
          `BT ${num(item.grey ?? 0)} g /${bold ? 'F2' : 'F1'} ${num(item.size)} Tf ` +
            `${num(x)} ${num(PAGE_HEIGHT - item.y)} Td ${pdfString(encodeText(item.text))} Tj ET 0 g`,
        );
        break;
      }
    }
  }
  return parts.join('\n');
}

/** The bytes of the pages as a PDF, its title in its information. At least one page is written. */
export function writePdf(
  pages: readonly PdfPage[],
  info: { title: string },
): Uint8Array<ArrayBuffer> {
  const drawn = pages.length === 0 ? [{ items: [] }] : pages;
  const objects: Buffer[] = [];
  const pageIds = drawn.map((_, index) => 6 + index * 2);
  const text = (value: string): Buffer => Buffer.from(value, 'latin1');
  objects.push(text('<< /Type /Catalog /Pages 2 0 R >>'));
  objects.push(
    text(
      `<< /Type /Pages /Kids [${pageIds.map((id) => `${String(id)} 0 R`).join(' ')}] ` +
        `/Count ${String(drawn.length)} >>`,
    ),
  );
  objects.push(
    text('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'),
  );
  objects.push(
    text('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'),
  );
  objects.push(text(`<< /Title ${pdfString(encodeText(info.title))} >>`));
  for (const [index, page] of drawn.entries()) {
    const id = pageIds[index] ?? 0;
    objects.push(
      text(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(PAGE_WIDTH)} ${num(PAGE_HEIGHT)}] ` +
          `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${String(id + 1)} 0 R >>`,
      ),
    );
    const stream = deflateSync(Buffer.from(drawing(page), 'latin1'));
    objects.push(
      Buffer.concat([
        text(`<< /Length ${String(stream.length)} /Filter /FlateDecode >>\nstream\n`),
        stream,
        text('\nendstream'),
      ]),
    );
  }

  const chunks: Buffer[] = [text('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')];
  let offset = chunks[0]?.length ?? 0;
  const offsets: number[] = [];
  for (const [index, body] of objects.entries()) {
    offsets.push(offset);
    const whole = Buffer.concat([text(`${String(index + 1)} 0 obj\n`), body, text('\nendobj\n')]);
    chunks.push(whole);
    offset += whole.length;
  }
  const table = [
    'xref',
    `0 ${String(objects.length + 1)}`,
    '0000000000 65535 f ',
    ...offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${String(objects.length + 1)} /Root 1 0 R /Info 5 0 R >>`,
    'startxref',
    String(offset),
    '%%EOF',
    '',
  ].join('\n');
  chunks.push(text(table));
  const whole = Buffer.concat(chunks);
  const bytes = new Uint8Array(whole.length);
  bytes.set(whole);
  return bytes;
}
