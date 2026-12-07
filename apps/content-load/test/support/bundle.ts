// The invented bundles of the content tool's tests (docs/slices/P1-15.md, decision 5, "test/support/
// bundle.ts"; P-63): the words of `test/fixtures/bundle.json` (Romanian and Spanish left out in a known
// set of fields, and one fault of each kind `check` finds) and `test/fixtures/bundle-complete.json`
// (complete, every check passing), written into a new temporary directory with their files. The PDFs and
// pictures are generated here at test time: no file of the organisation and no real person's data enters
// the repository. People are named Example, addresses are at example.org, and every text holds the word
// `PLANTED_WORD`, so that a test can show that no line of the tool holds a value of the bundle.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

import { FILE_NAME } from '../../src/bundle.ts';

/** The word every text of both bundles holds. */
export const PLANTED_WORD = 'Zorvex';

/** The fixtures, by the name a test gives them. */
export const FIXTURES = {
  /** Texts missing in a known set of fields, one text equal to English, and one fault of each kind. */
  first: 'bundle.json',
  /** Complete: `check` finds nothing in it. */
  complete: 'bundle-complete.json',
} as const;

export type FixtureName = keyof typeof FIXTURES;

/**
 * The file of the first bundle that is written as a PNG under a PDF's name, so that `check` finds a
 * picture where a PDF is named (acceptance test 6).
 */
export const PNG_NAMED_AS_PDF = 'example-zorvex-poster.pdf';

const FIXTURE_DIR = join(import.meta.dirname, '..', 'fixtures');

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** A fixture's words, parsed afresh on each call so that a test may change its copy. */
export function readFixture(name: FixtureName): Record<string, Json> {
  const parsed = JSON.parse(readFileSync(join(FIXTURE_DIR, FIXTURES[name]), 'utf8')) as Json;
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`the fixture ${name} is not an object`);
  }
  return parsed;
}

/** One chunk of a PNG: its length, type, data and CRC. */
function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, sum]);
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * A PNG of `width` x `height` pixels of one colour, written byte by byte so the tests need no image
 * library. The colour comes from `seed`, so that two pictures of a bundle have different bytes.
 */
export function png(seed = 'example', width = 16, height = 12): Buffer {
  const hash = crc32(Buffer.from(seed, 'utf8'));
  const colour = [(hash >>> 16) & 0xff, (hash >>> 8) & 0xff, hash & 0xff];
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  // Eight bits a sample, true colour, the default compression, filter and no interlace.
  header.set([8, 2, 0, 0, 0], 8);
  const row = 1 + width * 3;
  const rows = Buffer.alloc(row * height);
  for (let y = 0; y < height; y += 1) {
    rows[y * row] = 0;
    for (let x = 0; x < width; x += 1) rows.set(colour, y * row + 1 + x * 3);
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Bytes that begin as a PNG and decode as nothing: accepted by their first bytes, then marked `failed` by
 * the worker (acceptance test 18).
 */
export function brokenPng(): Buffer {
  return Buffer.concat([PNG_SIGNATURE, Buffer.from('Example bytes that are no picture', 'latin1')]);
}

/** A PDF of one empty page whose title names `seed`. */
export function pdf(seed = 'example'): Buffer {
  const title = seed.replace(/[^A-Za-z0-9 -]/g, '');
  return Buffer.from(
    [
      '%PDF-1.4',
      '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
      '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
      '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj',
      `4 0 obj << /Title (${title}) >> endobj`,
      'trailer << /Root 1 0 R /Info 4 0 R >>',
      '%%EOF',
      '',
    ].join('\n'),
    'latin1',
  );
}

/** Every file a bundle names: each string `file` of an object at any depth. */
export function namedFiles(value: Json): string[] {
  const names = new Set<string>();
  const walk = (node: Json): void => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child);
      return;
    }
    if (typeof node !== 'object' || node === null) return;
    for (const [name, child] of Object.entries(node)) {
      if (name === 'file' && typeof child === 'string') names.add(child);
      else walk(child);
    }
  };
  walk(value);
  return [...names];
}

/** The bytes a named file is written with: a PDF for `.pdf`, a PNG otherwise, the planted PNG as itself. */
export function bytesFor(name: string): Buffer {
  if (name === PNG_NAMED_AS_PDF) return png(name);
  return name.toLowerCase().endsWith('.pdf') ? pdf(name) : png(name);
}

export interface WrittenBundle {
  /** The bundle's directory. */
  dir: string;
  /** The words written to `bundle.json`. */
  bundle: Record<string, Json>;
  /** Removes the directory and everything in it. */
  remove(): void;
}

/**
 * Writes a bundle into a new temporary directory: `bundle.json` and every file it names whose name is in
 * `FILE_NAME`'s form, each generated by `bytesFor` unless `files` gives its bytes. `bundle` replaces the fixture's words, for a test that changes
 * them.
 */
export function writeBundle(
  options: {
    fixture?: FixtureName;
    bundle?: Record<string, Json>;
    files?: Readonly<Record<string, Buffer>>;
  } = {},
): WrittenBundle {
  const bundle = options.bundle ?? readFixture(options.fixture ?? 'complete');
  const dir = mkdtempSync(join(tmpdir(), 'content-load-'));
  writeFileSync(join(dir, 'bundle.json'), `${JSON.stringify(bundle, null, 2)}\n`);
  for (const name of namedFiles(bundle)) {
    // A name out of form is the bundle's fault for the test to find; it is never written, so no file lands
    // outside the directory.
    if (!FILE_NAME.test(name)) continue;
    writeFileSync(join(dir, name), options.files?.[name] ?? bytesFor(name));
  }
  return {
    dir,
    bundle,
    remove: () => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
