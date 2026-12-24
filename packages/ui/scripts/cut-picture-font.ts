/**
 * Cuts the fonts the pictures of a season are drawn with (docs/slices/P1-21.md, "Layout"): three static TrueType
 * instances of the variable Inter this package serves, with the letters, figures and marks of English, Romanian
 * and Spanish (`CHARACTER_RANGES` of ./cut-font.ts). The kerning is kept, since a name is set large there.
 *
 * Run with `node packages/ui/scripts/cut-picture-font.ts` after changing the list of characters or updating either
 * package. It writes packages/season/src/pictures/fonts/inter-pictures.ts, the cuts as base64, for the reason the
 * report's font is a module of text (./cut-report-font.ts), and beside it the licence the font is distributed
 * under (the SIL Open Font License).
 */
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import subsetFont from 'subset-font';

import { characters } from './cut-font.ts';

const require = createRequire(import.meta.url);

/** The whole font, every script and every axis, as its authors publish it. */
const SOURCE = require.resolve('inter-ui/variable/InterVariable.woff2');
const SOURCE_LICENCE = require.resolve('inter-ui/LICENSE.txt');

const FONTS = '../../season/src/pictures/fonts/';
export const PICTURE_FONT_FILE = fileURLToPath(
  new URL(`${FONTS}inter-pictures.ts`, import.meta.url),
);
export const PICTURE_LICENCE_FILE = fileURLToPath(
  new URL(`${FONTS}inter-LICENSE.txt`, import.meta.url),
);

/**
 * The cuts, by the name the module exports each under: the weight, and the optical size, which is drawn tighter
 * at 32 for the lines read from afar and wider at 14 for the small ones.
 */
export const PICTURE_CUTS = {
  INTER_NAME: { weight: 800, opticalSize: 32, says: 'the name of the season' },
  INTER_LINE: { weight: 600, opticalSize: 32, says: 'its days, its place and its state' },
  INTER_SMALL: { weight: 600, opticalSize: 14, says: 'the organisation and the address' },
} as const;

/** Name records kept besides the subsetter's own: the licence and where to read it. */
const LICENCE_NAME_IDS = [13, 14];

/** One static instance of the font, as TrueType with its kerning. */
export async function cutPictureFont(cut: {
  weight: number;
  opticalSize: number;
}): Promise<Buffer> {
  return subsetFont(readFileSync(SOURCE), characters(), {
    targetFormat: 'sfnt',
    keepFeatures: ['kern'],
    preserveNameIds: LICENCE_NAME_IDS,
    variationAxes: { wght: cut.weight, opsz: cut.opticalSize },
  });
}

/** The text of the module: a heading, then each cut as a constant of base64. */
export async function pictureFontModule(): Promise<string> {
  const lines = [
    '/**',
    ' * Inter in three static TrueType instances in base64, with its kerning: what the pictures of a season are',
    ' * drawn with (docs/slices/P1-21.md). Written by packages/ui/scripts/cut-picture-font.ts; cut it again rather',
    ' * than edit it. Inter is distributed under the SIL Open Font License, in inter-LICENSE.txt beside this file.',
    ' */',
  ];
  for (const [name, cut] of Object.entries(PICTURE_CUTS)) {
    const font = await cutPictureFont(cut);
    lines.push(
      '',
      `/** Weight ${String(cut.weight)} at the optical size ${String(cut.opticalSize)}: ${cut.says}. */`,
      `export const ${name} =`,
      `  '${font.toString('base64')}';`,
    );
  }
  return `${lines.join('\n')}\n`;
}

if (import.meta.main) {
  const text = await pictureFontModule();
  writeFileSync(PICTURE_FONT_FILE, text);
  copyFileSync(SOURCE_LICENCE, PICTURE_LICENCE_FILE);
  process.stdout.write(
    `${String(characters().length)} characters, ${String(text.length)} characters of module: ${PICTURE_FONT_FILE}\n`,
  );
}
