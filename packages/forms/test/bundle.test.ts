import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'vite';
import { describe, expect, test } from 'vitest';

const PACKAGE = fileURLToPath(new URL('..', import.meta.url));
const SOURCE = join(PACKAGE, 'src');

/** The ids of the modules a build of the browser script holds, nothing written. */
async function bundledModules(): Promise<string[]> {
  const result = await build({
    root: PACKAGE,
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      lib: { entry: join(SOURCE, 'client.ts'), formats: ['es'], fileName: 'client' },
    },
  });
  const builds = Array.isArray(result) ? result : [result];
  const ids: string[] = [];
  for (const one of builds) {
    if (!('output' in one)) continue;
    for (const file of one.output) {
      if (file.type === 'chunk') ids.push(...Object.keys(file.modules));
    }
  }
  return ids;
}

describe('the browser script (24)', () => {
  test('holds no module of the store, the messages, the formatting, pg, the database or the i18n package', async () => {
    const ids = (await bundledModules()).map((id) => id.replaceAll('\\', '/'));
    // A build that holds nothing would pass every absence below.
    expect(ids.some((id) => id.endsWith('/src/client.ts'))).toBe(true);
    expect(ids.some((id) => id.endsWith('/src/validate.ts'))).toBe(true);
    const forbidden = [
      /\/src\/store\.ts$/,
      /\/src\/messages\.ts$/,
      /\/src\/format\.ts$/,
      /\/node_modules\/pg([-/]|$)/,
      /\/node_modules\/@platform\/(db|i18n)\//,
      /\/packages\/(db|i18n)\//,
    ];
    const found = ids.filter((id) => forbidden.some((pattern) => pattern.test(id)));
    expect(found).toEqual([]);
  }, 60_000);
});

function filesUnder(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

/** The code of a source file without its comments, so that a comment may name what the code avoids. */
function withoutComments(source: string): string {
  return source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[\s;{}()])\/\/[^\n]*/g, '$1');
}

describe('markup written by the package (25)', () => {
  test('no file under src uses set:html, innerHTML or outerHTML', () => {
    const files = filesUnder(SOURCE);
    expect(files.length).toBeGreaterThan(0);
    const offenders: string[] = [];
    for (const file of files) {
      const code = withoutComments(readFileSync(file, 'utf8'));
      if (/set:html|innerHTML|outerHTML/.test(code)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });
});
