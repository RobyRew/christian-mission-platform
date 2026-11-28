import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

const LONG_TIMEOUT = 120_000;

const WORKER = fileURLToPath(new URL('..', import.meta.url));

/** What a module of the bundle names to load: a static import, a side-effect import or a `__require`. */
function specifiersOf(code: string): string[] {
  const found = new Set<string>();
  const patterns = [
    /^import\s[^'"]*?from\s*["']([^"']+)["']/gm,
    /^import\s*["']([^"']+)["']/gm,
    /\b__require\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of code.matchAll(pattern)) {
      const [, specifier] = match;
      if (specifier !== undefined) found.add(specifier);
    }
  }
  return [...found].sort();
}

let directory = '';
let bundle = '';

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'worker-bundle-'));
  // The worker's own settings, with the output moved out of the repository.
  await build({
    root: WORKER,
    configFile: join(WORKER, 'vite.config.ts'),
    logLevel: 'silent',
    build: { outDir: directory, emptyOutDir: true },
  });
  bundle = await readFile(join(directory, 'main.js'), 'utf8');
}, LONG_TIMEOUT);

afterAll(async () => {
  if (directory !== '') await rm(directory, { recursive: true, force: true });
});

describe('the worker bundle', () => {
  test('imports Node built-in modules and sharp, and nothing else', () => {
    const specifiers = specifiersOf(bundle);

    // The reading of imports finds the ones that are there.
    expect(specifiers).toContain('sharp');
    expect(specifiers.some((specifier) => isBuiltin(specifier))).toBe(true);
    expect(
      specifiers.filter((specifier) => specifier !== 'sharp' && !isBuiltin(specifier)),
    ).toEqual([]);
  });

  test('holds the code of the SMTP client, and none of the catcher or of the reader of messages', () => {
    expect(bundle).toContain('node_modules/nodemailer');
    expect(bundle).not.toContain('node_modules/smtp-server');
    expect(bundle).not.toContain('node_modules/postal-mime');
  });
});
