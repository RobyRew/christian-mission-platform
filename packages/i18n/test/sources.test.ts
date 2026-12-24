// Acceptance test 3 of docs/slices/P1-15.md: I18N-03 held by a scan of the sources (decision 17). Under
// apps/*/src and packages/*/src, tests left out, no date or number is written without a locale, and no
// Intl.DateTimeFormat without an explicit time zone. A locale read from a data attribute with no fallback
// counts as none; a spread in the options passes only with a comment starting `time zone:` on the call's
// lines or the line above (ruling 25), which says whose zone the spread leaves. The scan is lexical: a
// locale that is undefined at run time in any other way is the type checker's to find. The fixture of
// planted lines shows each refused form found, and the allowed forms left alone.
//
// A day or an hour written with the bare language (`locale`, `'en'`) is refused too: English is written day
// first through `siteDateLocale` of `@platform/i18n/dates`. A name alone (a weekday, a month, a zone) may be.
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const FIXTURE = fileURLToPath(new URL('./fixtures/locale-forms.txt', import.meta.url));

const FORMS = [
  'to-locale-without-locale',
  'intl-without-locale',
  'date-time-format-without-zone',
  'day-in-the-bare-language',
] as const;

type Form = (typeof FORMS)[number];

interface Hit {
  line: number;
  form: Form;
}

/** The extensions of source files the scan reads. */
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|astro)$/;
/** Test files, which may write a date any way they need to. */
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
/** Directories the scan does not enter. */
const SKIPPED_DIRECTORIES = new Set([
  'node_modules',
  'dist',
  '.astro',
  'test',
  'tests',
  '__tests__',
]);

/**
 * "No locale" as a first argument: none, `undefined`, an empty list, or a data attribute read with no
 * fallback (`section.dataset['locale']`), which is undefined on an element that lacks it.
 */
const NO_LOCALE = String.raw`\s*(?:\)|undefined\b|\[\s*\]|[\w$.]*\.dataset(?:\.[\w$]+|\[\s*['"][\w-]+['"]\s*\])\s*[,)])`;
const TO_LOCALE = new RegExp(String.raw`\.toLocale(?:Date|Time)?String\s*\(${NO_LOCALE}`, 'g');
const INTL_WITHOUT_LOCALE = new RegExp(
  String.raw`\bIntl\s*\.\s*(?:DateTimeFormat|NumberFormat|PluralRules|RelativeTimeFormat|ListFormat)\s*\(${NO_LOCALE}`,
  'g',
);
const DATE_TIME_FORMAT = /\bIntl\s*\.\s*DateTimeFormat\s*\(/g;
const TIME_ZONE_OPTION = /\btimeZone\b/;
/** A first argument that is the language itself, and the options that write a day or an hour. */
const BARE_LANGUAGE = /^\s*(?:locale|lang|language|'en')\s*,/;
const DAY_OR_HOUR_OPTION = /\b(?:dateStyle|timeStyle|day|hour)\b/;
/** The marker that names a spread's zone: a comment that starts with `time zone:` (ruling 25). */
const TIME_ZONE_MARKER = /(?:\/\/|\/\*+|<!--)\s*time zone:/;

interface Split {
  /** The text with every comment replaced by spaces, lines kept. */
  code: string;
  /** The comments of each line, by line index. */
  comments: string[];
}

/**
 * Separates code from comments: a line comment to the end of its line, block comments and HTML comments
 * across lines.
 * Quotes are followed within a line only, so that `https://` in a string is not a comment; a quote in the
 * text of an Astro template ends at the line's end.
 */
function splitComments(text: string): Split {
  const lines = text.split('\n');
  const codeLines: string[] = [];
  const comments: string[] = [];
  let closing: string | null = null;
  for (const line of lines) {
    let code = '';
    let comment = '';
    let quote: string | null = null;
    let index = 0;
    while (index < line.length) {
      const rest = line.slice(index);
      if (closing !== null) {
        const end = rest.indexOf(closing);
        const taken = end === -1 ? rest.length : end + closing.length;
        comment += rest.slice(0, taken);
        code += ' '.repeat(taken);
        if (end !== -1) closing = null;
        index += taken;
        continue;
      }
      const character = line.charAt(index);
      if (quote !== null) {
        code += character;
        if (character === '\\') {
          code += line.charAt(index + 1);
          index += 2;
          continue;
        }
        if (character === quote) quote = null;
        index += 1;
        continue;
      }
      if (character === "'" || character === '"' || character === '`') {
        quote = character;
        code += character;
        index += 1;
        continue;
      }
      if (rest.startsWith('//')) {
        comment += rest;
        code += ' '.repeat(rest.length);
        break;
      }
      const opener = rest.startsWith('/*') ? '*/' : rest.startsWith('<!--') ? '-->' : null;
      if (opener !== null) {
        closing = opener;
        const width = opener === '*/' ? 2 : 4;
        comment += rest.slice(0, width);
        code += ' '.repeat(width);
        index += width;
        continue;
      }
      code += character;
      index += 1;
    }
    codeLines.push(code);
    comments.push(comment);
  }
  return { code: codeLines.join('\n'), comments };
}

/** The 0-based line of an offset. */
function lineAt(text: string, offset: number): number {
  let line = 0;
  for (let index = text.indexOf('\n'); index !== -1 && index < offset;) {
    line += 1;
    index = text.indexOf('\n', index + 1);
  }
  return line;
}

/** The arguments of a call whose `(` ends at `open`: the text to its matching `)`, or to the text's end. */
function argumentsFrom(code: string, open: number): string {
  let depth = 1;
  for (let index = open; index < code.length; index += 1) {
    const character = code.charAt(index);
    if (character === '(' || character === '{' || character === '[') depth += 1;
    if (character === ')' || character === '}' || character === ']') depth -= 1;
    if (depth === 0) return code.slice(open, index);
  }
  return code.slice(open);
}

/** The refused forms in one source text, by 1-based line. */
function scan(text: string): Hit[] {
  const { code, comments } = splitComments(text);
  const hits: Hit[] = [];
  const unlocalised = new Set<number>();
  for (const match of code.matchAll(TO_LOCALE)) {
    hits.push({ line: lineAt(code, match.index) + 1, form: 'to-locale-without-locale' });
  }
  for (const match of code.matchAll(INTL_WITHOUT_LOCALE)) {
    unlocalised.add(match.index);
    hits.push({ line: lineAt(code, match.index) + 1, form: 'intl-without-locale' });
  }
  for (const match of code.matchAll(DATE_TIME_FORMAT)) {
    // A call without a locale is already found; one finding a call.
    if (unlocalised.has(match.index)) continue;
    const args = argumentsFrom(code, match.index + match[0].length);
    if (BARE_LANGUAGE.test(args) && DAY_OR_HOUR_OPTION.test(args)) {
      hits.push({ line: lineAt(code, match.index) + 1, form: 'day-in-the-bare-language' });
    }
    if (TIME_ZONE_OPTION.test(args)) continue;
    const first = lineAt(code, match.index);
    const last = lineAt(code, match.index + match[0].length + args.length);
    // The call's own lines and the line above it.
    const beside = comments.slice(Math.max(0, first - 1), last + 1);
    if (args.includes('...') && beside.some((comment) => TIME_ZONE_MARKER.test(comment))) continue;
    hits.push({ line: first + 1, form: 'date-time-format-without-zone' });
  }
  return hits.sort((a, b) => a.line - b.line);
}

/** The source files under each workspace's src in apps and packages, tests left out, from the root. */
async function sourceFiles(): Promise<string[]> {
  const files: string[] = [];
  for (const group of ['apps', 'packages']) {
    const workspaces = await readdir(join(ROOT, group), { withFileTypes: true });
    for (const workspace of workspaces) {
      if (!workspace.isDirectory()) continue;
      const src = join(ROOT, group, workspace.name, 'src');
      let entries: string[];
      try {
        entries = await readdir(src, { recursive: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const parts = entry.split(sep);
        if (parts.some((part) => SKIPPED_DIRECTORIES.has(part))) continue;
        if (!SOURCE_FILE.test(entry) || TEST_FILE.test(entry)) continue;
        files.push(relative(ROOT, join(src, entry)));
      }
    }
  }
  return files.sort();
}

interface Planted {
  header: number;
  expected: Form | null;
  text: string;
}

async function plantedBlocks(): Promise<Planted[]> {
  const lines = (await readFile(FIXTURE, 'utf8')).split('\n');
  const blocks: Planted[] = [];
  let header = 0;
  let expected: Form | null = null;
  let body: string[] | null = null;
  for (const [index, line] of lines.entries()) {
    const match = /^=== (refused (\S+)|allowed)$/.exec(line);
    if (match === null) {
      body?.push(line);
      continue;
    }
    if (body !== null) blocks.push({ header, expected, text: body.join('\n') });
    const named = match[2];
    const form = FORMS.find((candidate) => candidate === named);
    if (named !== undefined && form === undefined) {
      throw new Error(`Unknown form on line ${index + 1}`);
    }
    header = index + 1;
    expected = form ?? null;
    body = [];
  }
  if (body !== null) blocks.push({ header, expected, text: body.join('\n') });
  return blocks;
}

describe('acceptance 3: dates, numbers and time zones follow the locale', () => {
  test('the fixture plants every refused form and an allowed one beside it', async () => {
    const blocks = await plantedBlocks();
    for (const form of FORMS) {
      expect(
        blocks.some((block) => block.expected === form),
        form,
      ).toBe(true);
    }
    expect(blocks.some((block) => block.expected === null)).toBe(true);
  });

  test('finds each planted refused form once and nothing in the allowed lines', async () => {
    for (const block of await plantedBlocks()) {
      const found = scan(block.text).map((hit) => hit.form);
      expect(found, `fixture block at line ${block.header}`).toEqual(
        block.expected === null ? [] : [block.expected],
      );
    }
  });

  test('finds nothing in apps/*/src and packages/*/src', async () => {
    const files = await sourceFiles();
    expect(files.length).toBeGreaterThan(100);
    const found: string[] = [];
    let dateTimeFormats = 0;
    for (const file of files) {
      const text = await readFile(join(ROOT, file), 'utf8');
      // Every refused form names one of the two; a file with neither is not taken apart.
      if (!text.includes('Intl') && !text.includes('.toLocale')) continue;
      dateTimeFormats += splitComments(text).code.match(DATE_TIME_FORMAT)?.length ?? 0;
      for (const hit of scan(text)) found.push(`${file}:${hit.line} ${hit.form}`);
    }
    // The scan reads the calls it judges: the sources write dates with Intl.DateTimeFormat today.
    expect(dateTimeFormats).toBeGreaterThan(0);
    expect(found).toEqual([]);
    // It reads every source of the repository, which takes longer than the default five seconds on a busy machine.
  }, 60_000);
});
