/**
 * Rejects, in the sources of the interfaces, what only the theme may write (docs/plan/05-design.md §2: only
 * tokens appear in components):
 *
 * - a colour written out: `#rrggbb`, `rgb(…)` and the other colour functions, a colour name, or a colour
 *   of Tailwind's own palette (`bg-red-500`, `text-white`);
 * - a pixel value (`12px`);
 * - a page whose root element does not carry the choice of light or dark that the middleware read, as
 *   data-theme={Astro.locals.appearance} (docs/slices/P1-23.md, section 6): with none, or with one written
 *   out, the page keeps its colours when somebody chooses others.
 *
 * A style sheet is parsed: a .css file, a <style> element and a style="…" attribute are read declaration
 * by declaration, so a value is found whatever its property and however it is laid out. Everything else
 * (markup, class names, scripts) is read as text, line by line.
 *
 * The theme's own files are exempt. Anywhere else a value that has to be written out carries a comment with
 * the reason. The comment starts on the line of the marker:
 *
 *     theme-lint-allow: <reason>          for the line it is on; alone on a line, for the next line
 *     theme-lint-allow-start: <reason>    for every line up to and including theme-lint-allow-end
 *
 * What the text reading cannot tell apart, and so reports: `#` followed by three, four, six or eight of 0-9
 * and a-f that is not a colour, as in a comment that says "see #123" or the selector in
 * querySelector('#feed'). Those lines are reworded or carry an allowance. What it does not find: a colour
 * name in a script, unless it is the value of a property of colour (`color: 'red'`, `borderTop: …`) or
 * stands in the square brackets of a Tailwind class; and anything inside a string of a style sheet or
 * inside a url().
 *
 * Run with `npm run lint:theme`. Exits 1 when it finds anything.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

import postcss from 'postcss';

export type Rule =
  | 'raw-colour'
  | 'named-colour'
  | 'palette-colour'
  | 'pixel-value'
  | 'theme-not-declared'
  | 'style-not-read'
  | 'allowance-without-reason'
  | 'allowance-not-opened'
  | 'allowance-not-closed';

export interface Finding {
  /** Path from the root of the repository, with forward slashes. */
  file: string;
  /** Counted from 1. */
  line: number;
  rule: Rule;
  /** The text that broke the rule. */
  found: string;
}

/** The files in which the theme's own values are written. */
export const THEME_FILES: readonly string[] = [
  'packages/ui/src/tokens.css',
  'packages/ui/src/theme.css',
  'packages/ui/src/reset.css',
];

/** Workspaces whose `src` directory is read. */
const SOURCE_PARENTS = ['apps', 'packages'] as const;
const EXTENSIONS = ['.astro', '.css', '.html', '.svg', '.ts', '.tsx', '.js', '.jsx', '.mjs'];
/** Files that may hold a <style> element or a style attribute. */
const MARKUP = ['.astro', '.html', '.svg'];
const SKIPPED_DIRECTORIES = new Set(['node_modules', 'dist', '.astro']);
const SKIPPED_ENDINGS = ['.test.ts', '.d.ts'];

const EXPLANATIONS: Record<Rule, string> = {
  'raw-colour': 'a colour written out; use a token of the theme',
  'named-colour': 'a colour written out by name; use a token of the theme',
  'palette-colour': "a colour of Tailwind's own palette, which the theme has taken out",
  'pixel-value': 'a pixel value; use the spacing scale or a token of the theme',
  'theme-not-declared':
    'the root element does not carry the choice, data-theme={Astro.locals.appearance}',
  'style-not-read': 'a style sheet that could not be parsed, and so was not checked',
  'allowance-without-reason': 'an allowance has to say why',
  'allowance-not-opened': 'theme-lint-allow-end without a theme-lint-allow-start before it',
  'allowance-not-closed': 'theme-lint-allow-start without a theme-lint-allow-end',
};

// prettier-ignore
const COLOUR_NAMES = [
  'aliceblue', 'antiquewhite', 'aqua', 'aquamarine', 'azure', 'beige', 'bisque', 'black', 'blanchedalmond',
  'blue', 'blueviolet', 'brown', 'burlywood', 'cadetblue', 'chartreuse', 'chocolate', 'coral',
  'cornflowerblue', 'cornsilk', 'crimson', 'cyan', 'darkblue', 'darkcyan', 'darkgoldenrod', 'darkgray',
  'darkgreen', 'darkgrey', 'darkkhaki', 'darkmagenta', 'darkolivegreen', 'darkorange', 'darkorchid',
  'darkred', 'darksalmon', 'darkseagreen', 'darkslateblue', 'darkslategray', 'darkslategrey',
  'darkturquoise', 'darkviolet', 'deeppink', 'deepskyblue', 'dimgray', 'dimgrey', 'dodgerblue', 'firebrick',
  'floralwhite', 'forestgreen', 'fuchsia', 'gainsboro', 'ghostwhite', 'gold', 'goldenrod', 'gray', 'green',
  'greenyellow', 'grey', 'honeydew', 'hotpink', 'indianred', 'indigo', 'ivory', 'khaki', 'lavender',
  'lavenderblush', 'lawngreen', 'lemonchiffon', 'lightblue', 'lightcoral', 'lightcyan',
  'lightgoldenrodyellow', 'lightgray', 'lightgreen', 'lightgrey', 'lightpink', 'lightsalmon',
  'lightseagreen', 'lightskyblue', 'lightslategray', 'lightslategrey', 'lightsteelblue', 'lightyellow',
  'lime', 'limegreen', 'linen', 'magenta', 'maroon', 'mediumaquamarine', 'mediumblue', 'mediumorchid',
  'mediumpurple', 'mediumseagreen', 'mediumslateblue', 'mediumspringgreen', 'mediumturquoise',
  'mediumvioletred', 'midnightblue', 'mintcream', 'mistyrose', 'moccasin', 'navajowhite', 'navy', 'oldlace',
  'olive', 'olivedrab', 'orange', 'orangered', 'orchid', 'palegoldenrod', 'palegreen', 'paleturquoise',
  'palevioletred', 'papayawhip', 'peachpuff', 'peru', 'pink', 'plum', 'powderblue', 'purple',
  'rebeccapurple', 'red', 'rosybrown', 'royalblue', 'saddlebrown', 'salmon', 'sandybrown', 'seagreen',
  'seashell', 'sienna', 'silver', 'skyblue', 'slateblue', 'slategray', 'slategrey', 'snow', 'springgreen',
  'steelblue', 'tan', 'teal', 'thistle', 'tomato', 'turquoise', 'violet', 'wheat', 'white', 'whitesmoke',
  'yellow', 'yellowgreen',
];

// prettier-ignore
const COLOUR_UTILITIES = [
  'bg', 'text', 'border', 'border-[trblxyse]', 'ring', 'ring-offset', 'inset-ring', 'outline', 'fill',
  'stroke', 'from', 'via', 'to', 'decoration', 'caret', 'accent', 'divide', 'placeholder', 'shadow',
  'inset-shadow', 'drop-shadow', 'text-shadow',
];

/**
 * The colour families of Tailwind's own palette, read from the installed Tailwind, so that a family a new
 * release adds is known without a change here.
 */
function paletteFamilies(): string[] {
  const theme = createRequire(import.meta.url).resolve('tailwindcss/theme.css');
  const families = new Set<string>();
  for (const match of readFileSync(theme, 'utf8').matchAll(/--color-([a-z]+)-\d+\s*:/g)) {
    if (match[1] !== undefined) families.add(match[1]);
  }
  if (families.size === 0) throw new Error(`no colour family found in ${theme}`);
  return [...families].sort();
}

/**
 * A letter or a figure. An underscore is left out on purpose: inside a Tailwind class it stands for a
 * space, as in `m-[0_16px]`.
 */
const WORD = 'A-Za-z0-9';
const NAMES = COLOUR_NAMES.join('|');

/** #rgb, #rgba, #rrggbb, #rrggbbaa. */
const HEX = String.raw`#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![${WORD}-])`;

const COLOUR_FUNCTION = String.raw`(?<![${WORD}-])(?:(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(|color\(\s*(?:from\s|srgb|display-p3|a98-rgb|prophoto-rgb|rec2020|xyz))`;

/**
 * A number with the unit px that stands as a value: after a space, a bracket or an operator, or after a
 * hyphen or an underscore that itself follows a number, a bracket or nothing (`-2px`, `[0_16px]`,
 * `calc(100vh-64px)`). After a hyphen or an underscore that follows a word it is the end of a name
 * (`arrow-24px.svg`, `var(--step-2px)`) and is left alone.
 */
const PIXEL = String.raw`(?:(?<![${WORD}#._-])|(?<=(?:^|[^${WORD}_-]|\d[a-z%]*|[)\]])[-_]))(?:\d+\.\d+|\.\d+|\d+)px(?![${WORD}])`;

/** A colour name standing as a word of its own: not part of a name, a path or a call. */
const COLOUR_NAME = String.raw`(?<![\w#./-])(?:${NAMES})(?![\w./(-])`;
/** The same inside a Tailwind class, where an underscore stands for a space. */
const COLOUR_NAME_IN_CLASS = String.raw`(?<![${WORD}#./-])(?:${NAMES})(?![${WORD}./(-])`;

const PALETTE = String.raw`(?<![\w-])(?:${COLOUR_UTILITIES.join('|')})-(?:(?:${paletteFamilies().join('|')})-(?:50|[1-9]00|950)|white|black)(?![\w-])`;

/**
 * Properties whose value may be a colour, as an attribute or a style object writes them: `color`,
 * `background-image`, `borderTop`, `box-shadow`, a custom property. Matched without regard to case.
 */
const COLOUR_PROPERTY = String.raw`(?:[\w-]*color|background[\w-]*|border[\w-]*|outline[\w-]*|fill|stroke|[\w-]*shadow|column-rule[\w-]*|text-decoration[\w-]*|--[\w-]+)`;

/** Properties of a style sheet whose value holds names the author made up, which may read like a colour. */
const NAMING_PROPERTIES = new Set([
  'animation',
  'animation-name',
  'container',
  'container-name',
  'counter-increment',
  'counter-reset',
  'counter-set',
  'font',
  'font-family',
  'grid',
  'grid-area',
  'grid-template',
  'grid-template-areas',
  'view-transition-name',
]);

type Check = readonly [Rule, RegExp];

/** What a value of a style sheet is checked for. Its strings and its url() are blanked before. */
const IN_A_STYLE_VALUE: readonly Check[] = [
  ['raw-colour', new RegExp(String.raw`(?<![${WORD}&-])${HEX}`, 'gi')],
  ['raw-colour', new RegExp(COLOUR_FUNCTION, 'gi')],
  ['pixel-value', new RegExp(PIXEL, 'gi')],
];
const NAME_IN_A_STYLE_VALUE: Check = ['named-colour', new RegExp(COLOUR_NAME, 'gi')];

/** What a list of Tailwind classes is checked for besides: the argument of @apply. */
const IN_CLASSES: readonly Check[] = [['palette-colour', new RegExp(PALETTE, 'g')]];

/** What a line of markup or script is checked for. */
const IN_TEXT: readonly Check[] = [
  // Not a character reference (&#123;), not the end of a path, not the target of an href or a url(), not
  // the left side of `#name in object`.
  [
    'raw-colour',
    new RegExp(
      String.raw`(?<![${WORD}&./-]|href\s*[=:]\s*\{?\s*["'\`]|url\(\s*["']?)${HEX}(?!\s+in\s)`,
      'gi',
    ),
  ],
  ['raw-colour', new RegExp(COLOUR_FUNCTION, 'gi')],
  ['pixel-value', new RegExp(PIXEL, 'gi')],
  ['palette-colour', new RegExp(PALETTE, 'g')],
];

/** A colour name as the value of a property of colour, in an attribute or a style object. */
const NAME_AS_A_PROPERTY_VALUE = new RegExp(
  String.raw`(?<![\w-])["']?${COLOUR_PROPERTY}["']?\s*[:=]\s*["'\`]?[^;{}"'\`]*?(${COLOUR_NAME})`,
  'gi',
);

/**
 * The square brackets of a Tailwind class: an arbitrary value (`bg-[…]`) or an arbitrary property
 * (`[box-shadow:…]`). Brackets followed by a colon belong to a variant (`data-[tone=red]:`) and hold a
 * condition, not a value.
 */
const CLASS_BRACKETS = new RegExp(
  String.raw`(?:(?<=[${WORD}]-)\[([^\]\s"'\`]+)\]|(?<![\w\]).])\[([a-z-]+:[^\]\s"'\`]+)\])(?!:)`,
  'g',
);
const NAME_IN_CLASS_BRACKETS = new RegExp(COLOUR_NAME_IN_CLASS, 'gi');

/** The start of a line that declares a private member of a class: `#feed;`, `static #count = 0`. */
const PRIVATE_MEMBER =
  /^\s*(?:(?:static|readonly|declare|async|override|accessor|get|set)\s+)*(?=#)/;

interface Marker {
  kind: 'line' | 'start' | 'end';
  /** What the comment gives as its reason; empty when it gives none. */
  reason: string;
  /** Whether the comment that holds the marker is all there is on the line. */
  alone: boolean;
}

/**
 * The allowance on a line, if it has one: a marker inside a comment that starts on that line, or on a line
 * of a block comment that starts with an asterisk. The reason ends where the comment ends.
 */
function markerOn(text: string): Marker | undefined {
  const match = /(?<![\w-])theme-lint-allow(-start|-end)?(?![\w-])/.exec(text);
  if (match === null) return undefined;
  const leading = text.slice(0, match.index);
  const opener = /^(.*?)(?:\/\/+|\{?\/\*+|<!--)[^\n]*$/s.exec(leading);
  const continued = /^\s*\*+\s/.test(leading) || /^\s*\*+$/.test(leading);
  if (opener === null && !continued) return undefined;
  const after = text.slice(match.index + match[0].length);
  const closer = /\*\/\}?|-->/.exec(after);
  const inside = closer === null ? after : after.slice(0, closer.index);
  const behind = closer === null ? '' : after.slice(closer.index + closer[0].length);
  const before = opener === null ? '' : (opener[1] ?? '');
  const reason = /^\s*:(.*)$/s.exec(inside)?.[1] ?? '';
  return {
    kind: match[1] === '-start' ? 'start' : match[1] === '-end' ? 'end' : 'line',
    reason: reason.trim(),
    alone: before.trim() === '' && behind.trim() === '',
  };
}

/** A piece of the source that is a style sheet, and where it starts. */
interface Sheet {
  css: string;
  /** The index of its first character in the source. */
  start: number;
  /** A <style> element or a whole file; or the value of a style attribute, which may turn out not to be CSS. */
  kind: 'sheet' | 'attribute';
}

/** A page's front matter, its HTML comments and its JSX comments: no element is looked for inside them. */
const NOT_MARKUP = /^\s*---\n[\s\S]*?\n---(?=\n|$)|<!--[\s\S]*?-->|\{\/\*[\s\S]*?\*\/\}/g;
/** An opening <style> tag. An attribute may hold `>` inside quotes or braces. */
const STYLE_TAG = /<style\b(?:[^>"'{}]|"[^"]*"|'[^']*'|\{(?:[^{}]|\{[^{}]*\})*\})*>/gi;

/**
 * The style sheets in a source: the whole of a .css file, and in a page the content of each <style>
 * element and the value of each style attribute. A <style /> that closes itself holds no sheet.
 */
function sheetsIn(file: string, source: string): Sheet[] {
  if (file.endsWith('.css')) return [{ css: source, start: 0, kind: 'sheet' }];
  if (!MARKUP.some((extension) => file.endsWith(extension))) return [];
  const markup = source.replace(NOT_MARKUP, blank);
  const sheets: Sheet[] = [];
  for (const tag of markup.matchAll(STYLE_TAG)) {
    if (tag[0].endsWith('/>')) continue;
    const start = tag.index + tag[0].length;
    const end = markup.slice(start).search(/<\/style\s*>/i);
    if (end >= 0) sheets.push({ css: source.slice(start, start + end), start, kind: 'sheet' });
  }
  const inSheet = (index: number): boolean =>
    sheets.some((sheet) => index >= sheet.start && index < sheet.start + sheet.css.length);
  for (const match of markup.matchAll(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const css = match[1] ?? match[2] ?? '';
    const start = match.index + match[0].length - css.length - 1;
    if (!inSheet(start))
      sheets.push({ css: source.slice(start, start + css.length), start, kind: 'attribute' });
  }
  return sheets;
}

/** The same text with every character but the line ends replaced by a space. */
function blank(text: string): string {
  return text.replace(/[^\n]/g, ' ');
}

/**
 * A value of a style sheet without its comments and without what its strings and its url() hold. An
 * address in quotes is taken whole, so a parenthesis inside it does not end it.
 */
function withoutStringsAndUrls(value: string): string {
  return value.replace(
    /\/\*[\s\S]*?\*\/|url\(\s*"(?:[^"\\\n]|\\.)*"\s*\)|url\(\s*'(?:[^'\\\n]|\\.)*'\s*\)|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|url\([^)]*\)/gi,
    blank,
  );
}

function lineEnds(text: string): number {
  return text.split('\n').length - 1;
}

/** The findings in one source. `file` is the path from the root of the repository. */
export function lintSource(file: string, original: string): Finding[] {
  const source = original.replace(/\r\n?/g, '\n');
  const findings: Finding[] = [];
  const allowed = new Set<number>();
  const lines = source.split('\n');
  let blockOpenedAt: number | undefined;
  let allowNext = false;

  lines.forEach((text, index) => {
    const line = index + 1;
    if (blockOpenedAt !== undefined || allowNext) allowed.add(line);
    allowNext = false;
    const marker = markerOn(text);
    if (marker === undefined) return;
    if (marker.kind === 'end') {
      if (blockOpenedAt === undefined) {
        findings.push({ file, line, rule: 'allowance-not-opened', found: 'theme-lint-allow-end' });
      }
      blockOpenedAt = undefined;
      return;
    }
    if (marker.reason.length < 3) {
      const found = marker.kind === 'start' ? 'theme-lint-allow-start' : 'theme-lint-allow';
      findings.push({ file, line, rule: 'allowance-without-reason', found });
    }
    allowed.add(line);
    if (marker.kind === 'line') {
      allowNext = marker.alone;
      return;
    }
    if (blockOpenedAt !== undefined) {
      findings.push({
        file,
        line: blockOpenedAt,
        rule: 'allowance-not-closed',
        found: 'theme-lint-allow-start',
      });
    }
    blockOpenedAt = line;
  });
  if (blockOpenedAt !== undefined) {
    findings.push({
      file,
      line: blockOpenedAt,
      rule: 'allowance-not-closed',
      found: 'theme-lint-allow-start',
    });
  }

  const report = (line: number, rule: Rule, found: string): void => {
    if (!allowed.has(line)) findings.push({ file, line, rule, found });
  };
  const lineAt = (index: number): number => lineEnds(source.slice(0, index)) + 1;

  if (!THEME_FILES.includes(file)) {
    const sheets = sheetsIn(file, source);
    let text = source;
    for (const sheet of sheets) {
      // The value of an attribute called style that does not parse as declarations is not a style sheet:
      // a property of a component, say. It is left to the text reading.
      if (!lintSheet(sheet.css, lineAt(sheet.start), report, sheet.kind === 'sheet')) continue;
      text =
        text.slice(0, sheet.start) + blank(sheet.css) + text.slice(sheet.start + sheet.css.length);
    }
    text.split('\n').forEach((content, index) => {
      lintText(content, index + 1, report);
    });
  }

  for (const match of source.matchAll(/<html\b[^>]*>/gi)) {
    // An expression of a page, or of a template string for a page that is written as text.
    if (/\sdata-theme\s*=\s*(?:\{|["']\$\{)/.test(match[0])) continue;
    report(lineAt(match.index), 'theme-not-declared', match[0].replace(/\s+/g, ' '));
  }

  return findings.sort((one, other) => one.line - other.line);
}

type Report = (line: number, rule: Rule, found: string) => void;

/** Applies checks to a piece of text that starts on `firstLine` and may run over several lines. */
function check(text: string, firstLine: number, checks: readonly Check[], report: Report): void {
  for (const [rule, pattern] of checks) {
    for (const match of text.matchAll(pattern)) {
      report(firstLine + lineEnds(text.slice(0, match.index)), rule, match[0].trim());
    }
  }
}

/**
 * Colour names inside the square brackets of the Tailwind classes of one line, each reported once.
 * `already` holds the places in the line where a name has been reported by another reading.
 */
function checkClassBrackets(
  text: string,
  line: number,
  report: Report,
  already: ReadonlySet<number> = new Set(),
): void {
  for (const brackets of text.matchAll(CLASS_BRACKETS)) {
    const inside = withoutStringsAndUrls(brackets[1] ?? brackets[2] ?? '');
    for (const name of inside.matchAll(NAME_IN_CLASS_BRACKETS)) {
      if (!already.has(brackets.index + 1 + name.index)) report(line, 'named-colour', name[0]);
    }
  }
}

/**
 * Reads a style sheet declaration by declaration. `firstLine` is the line of the source it starts on.
 * Returns whether it was read as a style sheet. One that cannot be parsed is reported when `certain`, and
 * otherwise handed back unread.
 */
function lintSheet(css: string, firstLine: number, report: Report, certain: boolean): boolean {
  let sheet;
  try {
    sheet = postcss.parse(css);
  } catch (error) {
    if (!certain) return false;
    report(firstLine, 'style-not-read', error instanceof Error ? error.message : String(error));
    return true;
  }
  if (!certain && !sheet.some((node) => node.type === 'decl')) return false;
  // The text as written is read, with its comments: the parser's own value has them taken out, and a
  // comment that runs over lines would shift the lines counted after it.
  sheet.walkDecls((declaration) => {
    const line = declaration.source?.start?.line;
    if (line === undefined) return;
    const valueLine = firstLine + line - 1 + lineEnds(declaration.raws.between ?? '');
    const value = withoutStringsAndUrls(declaration.raws.value?.raw ?? declaration.value);
    check(value, valueLine, IN_A_STYLE_VALUE, report);
    if (!NAMING_PROPERTIES.has(declaration.prop.toLowerCase())) {
      check(value, valueLine, [NAME_IN_A_STYLE_VALUE], report);
    }
  });
  sheet.walkAtRules((rule) => {
    const line = rule.source?.start?.line;
    if (line === undefined) return;
    const parametersLine = firstLine + line - 1 + lineEnds(rule.raws.afterName ?? '');
    const parameters = withoutStringsAndUrls(rule.raws.params?.raw ?? rule.params);
    check(parameters, parametersLine, IN_A_STYLE_VALUE, report);
    if (rule.name === 'apply') {
      check(parameters, parametersLine, IN_CLASSES, report);
      parameters.split('\n').forEach((content, index) => {
        checkClassBrackets(content, parametersLine + index, report);
      });
    }
  });
  return true;
}

/** Reads one line of markup or script. */
function lintText(text: string, line: number, report: Report): void {
  const member = PRIVATE_MEMBER.exec(text);
  for (const [rule, pattern] of IN_TEXT) {
    for (const match of text.matchAll(pattern)) {
      const declaresMember =
        member !== null && match[0].startsWith('#') && match.index === member[0].length;
      if (!declaresMember) report(line, rule, match[0].trim());
    }
  }
  const named = new Set<number>();
  for (const match of text.matchAll(NAME_AS_A_PROPERTY_VALUE)) {
    const name = match[1] ?? '';
    named.add(match.index + match[0].length - name.length);
    report(line, 'named-colour', name);
  }
  checkClassBrackets(text, line, report, named);
}

function sourcesUnder(root: string, directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) files.push(...sourcesUnder(root, path));
    } else if (
      EXTENSIONS.some((extension) => entry.name.endsWith(extension)) &&
      !SKIPPED_ENDINGS.some((ending) => entry.name.endsWith(ending))
    ) {
      files.push(path);
    }
  }
  return files;
}

/** Every source file of every workspace under `apps` and `packages`, as paths from the root. */
export function interfaceSources(root: string): string[] {
  const files: string[] = [];
  for (const parent of SOURCE_PARENTS) {
    if (!existsSync(join(root, parent))) continue;
    for (const workspace of readdirSync(join(root, parent), { withFileTypes: true })) {
      const source = `${parent}/${workspace.name}/src`;
      if (workspace.isDirectory() && existsSync(join(root, source))) {
        files.push(...sourcesUnder(root, source));
      }
    }
  }
  return files.sort();
}

export function lintTheme(root: string): Finding[] {
  return interfaceSources(root).flatMap((file) =>
    lintSource(file, readFileSync(join(root, file), 'utf8')),
  );
}

export function describe(finding: Finding): string {
  return `${finding.file}:${String(finding.line)}  ${finding.rule}  ${finding.found}  (${EXPLANATIONS[finding.rule]})`;
}

if (import.meta.main) {
  const findings = lintTheme(resolve(import.meta.dirname, '..'));
  for (const finding of findings) process.stderr.write(`${describe(finding)}\n`);
  if (findings.length > 0) {
    process.stderr.write(
      `\n${String(findings.length)} found. The theme's values live in packages/ui/src/tokens.css; a value that has to be written out elsewhere carries a comment "theme-lint-allow: <reason>".\n`,
    );
    process.exitCode = 1;
  }
}
