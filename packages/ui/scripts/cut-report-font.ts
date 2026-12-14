/**
 * Cuts the font the PDF writer of `packages/sheet` embeds (docs/slices/P4-09.md): two static TrueType
 * instances of the variable Inter this package serves, regular (weight 400) and semibold (weight 600, the
 * report's bold), the optical size pinned at 14, the text size; with the same letters, figures and marks of
 * English, Romanian and Spanish as the web font (`CHARACTER_RANGES` of ./cut-font.ts), so that a season report
 * prints ș, ț, ă, â, î, ñ and ¿ as they are written.
 *
 * Run with `npm run cut:report-font -w @platform/ui` after changing the list of characters or updating either
 * package. It writes packages/sheet/src/fonts/inter-report.ts, the two cuts as base64 (choice 7 of the slice:
 * a module of text is carried alike by the app's server bundle, the worker and the test runner, where a binary
 * file beside the source is not copied), and, beside it, the licence the font is distributed under (the SIL
 * Open Font License). No layout feature is kept: the writer sets each character by its own glyph.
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

export const REPORT_FONT_FILE = fileURLToPath(
  new URL('../../sheet/src/fonts/inter-report.ts', import.meta.url),
);
export const REPORT_LICENCE_FILE = fileURLToPath(
  new URL('../../sheet/src/fonts/inter-LICENSE.txt', import.meta.url),
);

/** The weights cut, by the name the module exports each under. */
export const REPORT_WEIGHTS = { INTER_REGULAR: 400, INTER_SEMIBOLD: 600 } as const;

/** The optical size the instances are pinned at: the size of the report's text, in points. */
export const REPORT_OPTICAL_SIZE = 14;

/** Name records kept besides the subsetter's own: the licence and where to read it. */
const LICENCE_NAME_IDS = [13, 14];

/** One static instance of the font at `weight`, as TrueType. */
export async function cutReportFont(weight: number): Promise<Buffer> {
  return subsetFont(readFileSync(SOURCE), characters(), {
    targetFormat: 'sfnt',
    keepFeatures: [],
    preserveNameIds: LICENCE_NAME_IDS,
    variationAxes: { wght: weight, opsz: REPORT_OPTICAL_SIZE },
  });
}

/** The text of the module: a heading, then each cut as a constant of base64. */
export async function reportFontModule(): Promise<string> {
  const lines = [
    '/**',
    ' * Inter, regular and semibold, as static TrueType instances in base64: what the PDF writer embeds',
    ' * (docs/slices/P4-09.md). Written by packages/ui/scripts/cut-report-font.ts; cut it again rather than',
    ' * edit it. Inter is distributed under the SIL Open Font License, in inter-LICENSE.txt beside this file.',
    ' */',
  ];
  for (const [name, weight] of Object.entries(REPORT_WEIGHTS)) {
    const font = await cutReportFont(weight);
    lines.push('', `/** Weight ${String(weight)}. */`, `export const ${name} =`);
    lines.push(`  '${font.toString('base64')}';`);
  }
  return `${lines.join('\n')}\n`;
}

if (import.meta.main) {
  const text = await reportFontModule();
  writeFileSync(REPORT_FONT_FILE, text);
  copyFileSync(SOURCE_LICENCE, REPORT_LICENCE_FILE);
  process.stdout.write(
    `${String(characters().length)} characters, ${String(text.length)} characters of module: ${REPORT_FONT_FILE}\n`,
  );
}
