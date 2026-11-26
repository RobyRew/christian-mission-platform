/**
 * Cuts the font the platform serves to devices without the system font: Inter, with its weight and
 * optical-size axes whole, holding only the letters, figures and marks of English, Romanian and Spanish
 * (docs/plan/05-design.md §2, Type).
 *
 * Run with `npm run cut:font -w @platform/ui` after changing the list below or updating either package. It
 * writes src/fonts/inter-en-ro-es.woff2 and, beside it, the licence the font is distributed under. A test
 * cuts the font again and compares it with the file in the repository.
 */
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import subsetFont from 'subset-font';

const require = createRequire(import.meta.url);

/** The whole font, every script and every axis, as its authors publish it. */
const SOURCE = require.resolve('inter-ui/variable/InterVariable.woff2');
const SOURCE_LICENCE = require.resolve('inter-ui/LICENSE.txt');

export const FONT_FILE = fileURLToPath(
  new URL('../src/fonts/inter-en-ro-es.woff2', import.meta.url),
);
export const LICENCE_FILE = fileURLToPath(
  new URL('../src/fonts/inter-LICENSE.txt', import.meta.url),
);

/** Inclusive ranges of code points, each with what it is there for. */
export const CHARACTER_RANGES: readonly (readonly [number, number, string])[] = [
  [0x0020, 0x007e, 'Basic Latin: English letters, figures, punctuation'],
  [
    0x00a0,
    0x00ac,
    'Latin-1 up to the soft hyphen, for which the font has no glyph: ¡ £ « and the like',
  ],
  [0x00ae, 0x00ff, 'Latin-1 after it: á é í ó ú ü ñ ¿ for Spanish, â î for Romanian, », ×'],
  [0x0102, 0x0103, 'Ă ă'],
  [0x015e, 0x015f, 'Ş ş, the cedilla forms older keyboards type for Ș ș'],
  [0x0162, 0x0163, 'Ţ ţ, the cedilla forms older keyboards type for Ț ț'],
  [0x0218, 0x021b, 'Ș ș Ț ț'],
  [0x2009, 0x200a, 'thin and hair spaces'],
  [0x2010, 0x2015, 'hyphens and dashes'],
  [0x2018, 0x201e, 'quotation marks, the Romanian „ ” among them'],
  [0x2020, 0x2022, 'dagger, double dagger, bullet'],
  [0x2026, 0x2026, 'ellipsis'],
  [0x202f, 0x202f, 'narrow no-break space'],
  [0x2030, 0x2030, 'per mille'],
  [0x2032, 0x2033, 'prime and double prime'],
  [0x2039, 0x203a, 'single angle quotation marks'],
  [0x20ac, 0x20ac, 'euro'],
  [0x2122, 0x2122, 'trade mark'],
  [0x2190, 0x2193, 'arrows'],
  [0x2212, 0x2212, 'minus'],
];

/**
 * The layout features browsers apply without being asked, and tabular figures, which the countdown and
 * sums of money ask for. Stylistic sets, character variants, fractions and the like are left out, with the
 * alternate glyphs only they reach.
 */
export const FEATURES = [
  'calt',
  'ccmp',
  'clig',
  'kern',
  'liga',
  'locl',
  'mark',
  'mkmk',
  'rclt',
  'rlig',
  'rvrn',
  'tnum',
];

/** Name records kept besides the subsetter's own: the licence and where to read it. */
const LICENCE_NAME_IDS = [13, 14];

/** The ranges as the `unicode-range` of a font face writes them. src/fonts.css carries the same list. */
export function unicodeRange(): string {
  const code = (point: number): string => point.toString(16).toUpperCase().padStart(4, '0');
  return CHARACTER_RANGES.map(([first, last]) =>
    first === last ? `U+${code(first)}` : `U+${code(first)}-${code(last)}`,
  ).join(', ');
}

export function characters(): string {
  let text = '';
  for (const [first, last] of CHARACTER_RANGES) {
    for (let code = first; code <= last; code += 1) text += String.fromCodePoint(code);
  }
  return text;
}

export async function cutFont(): Promise<Buffer> {
  return subsetFont(readFileSync(SOURCE), characters(), {
    targetFormat: 'woff2',
    keepFeatures: FEATURES,
    preserveNameIds: LICENCE_NAME_IDS,
  });
}

if (import.meta.main) {
  const font = await cutFont();
  writeFileSync(FONT_FILE, font);
  copyFileSync(SOURCE_LICENCE, LICENCE_FILE);
  process.stdout.write(
    `${String(characters().length)} characters, ${String(font.byteLength)} bytes: ${FONT_FILE}\n`,
  );
}
