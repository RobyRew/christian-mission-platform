/**
 * Reads custom properties out of style sheets, and puts together the tokens a page of this platform ends up
 * with: the design system's theme with this instance's values over it, in light or in dark.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import postcss, { type Container, type Rule } from 'postcss';

import type { Appearance } from '../../src/appearance.ts';

export type Tokens = ReadonlyMap<string, string>;

/** Where this instance's values are written. */
export const INSTANCE_TOKENS = fileURLToPath(new URL('../../src/tokens.css', import.meta.url));

/** The rules of tokens.css that hold a set of colours: light, and dark for the choice and for the device. */
export const LIGHT_SET = ":root, [data-theme='light']";
export const DARK_SET = "[data-theme='dark']";
export const DARK_OF_DEVICE = ":root:not([data-theme='light'])";
/** The conditions the two dark blocks stand under: a screen, and a screen of a device that asks for dark. */
export const ON_A_SCREEN = 'screen';
export const ON_A_DARK_SCREEN = 'screen and (prefers-color-scheme: dark)';

/** The selectors of a rule in one form, so that the quotes and the spaces of a sheet do not count. */
function normal(selectors: readonly string[]): string {
  return selectors.map((one) => one.replaceAll('"', "'").trim()).join(', ');
}

/**
 * The custom properties one rule of a style sheet declares itself, with their values on one line: the
 * first rule whose list of selectors is exactly `selector`, at the top of the sheet or, with `inMedia`, at the top
 * of the first @media block whose condition holds that text. What a block nested in the rule declares is a
 * condition on the value, not the value, and is left out.
 *
 * An absent rule is an error, so a file that changed shape is noticed instead of being read as empty.
 */
export function customProperties(
  css: string,
  selector: string,
  inMedia?: string,
): Map<string, string> {
  const sheet = postcss.parse(css);
  let within: Container = sheet;
  if (inMedia !== undefined) {
    const media = sheet.nodes.find(
      (node) => node.type === 'atrule' && node.name === 'media' && node.params.includes(inMedia),
    );
    if (media?.type !== 'atrule') throw new Error(`no @media block for ${JSON.stringify(inMedia)}`);
    within = media;
  }
  const rule = within.nodes?.find(
    (node): node is Rule =>
      node.type === 'rule' && normal(node.selectors) === normal(selector.split(',')),
  );
  if (rule === undefined) {
    const place =
      inMedia === undefined ? '' : ` in the @media block for ${JSON.stringify(inMedia)}`;
    throw new Error(`no rule with the selector ${JSON.stringify(selector)}${place}`);
  }
  const found = new Map<string, string>();
  rule.each((node) => {
    if (node.type === 'decl' && node.prop.startsWith('--')) {
      found.set(node.prop, node.value.replace(/\s+/g, ' ').trim());
    }
  });
  return found;
}

/**
 * The names of the custom properties a style sheet sets under a condition: inside an @media, @supports or
 * @container block. A block whose condition `skip` accepts is passed over.
 */
export function conditionalProperties(
  css: string,
  skip: (condition: string) => boolean = () => false,
): Set<string> {
  const names = new Set<string>();
  postcss.parse(css).walkAtRules(/^(?:media|supports|container)$/, (block) => {
    if (skip(block.params)) return;
    block.walkDecls(/^--/, (declaration) => {
      names.add(declaration.prop);
    });
  });
  return names;
}

/** The end of the `var(` that opens at `start`: the index of its closing parenthesis. */
function closingParenthesis(value: string, start: number): number {
  let depth = 0;
  for (let index = start; index < value.length; index += 1) {
    if (value[index] === '(') depth += 1;
    else if (value[index] === ')') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  throw new Error(`unbalanced parentheses in ${JSON.stringify(value)}`);
}

function substitute(tokens: Tokens, value: string, seen: ReadonlySet<string>): string {
  const at = value.indexOf('var(');
  if (at < 0) return value;
  const end = closingParenthesis(value, at + 3);
  const inside = value.slice(at + 4, end);
  const comma = inside.indexOf(',');
  const name = (comma < 0 ? inside : inside.slice(0, comma)).trim();
  const fallback = comma < 0 ? undefined : inside.slice(comma + 1).trim();
  let replacement: string;
  if (tokens.has(name) && tokens.get(name) !== 'initial') {
    replacement = resolveToken(tokens, name, seen);
  } else if (fallback !== undefined) {
    replacement = substitute(tokens, fallback, seen);
  } else {
    throw new Error(`${name} is used and has no value`);
  }
  return substitute(tokens, value.slice(0, at) + replacement + value.slice(end + 1), seen);
}

function resolveToken(tokens: Tokens, name: string, seen: ReadonlySet<string>): string {
  if (seen.has(name)) throw new Error(`${name} refers to itself`);
  const value = tokens.get(name);
  if (value === undefined) throw new Error(`${name} has no value`);
  return substitute(tokens, value, new Set([...seen, name]));
}

/** The value of a token with every `var()` in it replaced, fallbacks included. */
export function resolve(tokens: Tokens, name: string): string {
  return resolveToken(tokens, name, new Set());
}

/**
 * The tokens of a page drawn in light, or in dark: what the design system declares for every theme, then its own
 * light or dark, then the instance's block, its light and, for a dark page, its dark over it, as the cascade lays
 * them; each later one replaces the earlier.
 *
 * Only what those rules set outside any other condition is read. A value a sheet sets under a condition (a
 * wider screen, a coarse pointer, a browser that knows a newer syntax) is not; no colour is set that way,
 * and test/contrast.test.ts fails if one that a listed combination uses ever is.
 */
export function effectiveTokens(
  designSystemCss: string,
  instanceCss: string,
  appearance: Appearance = 'light',
): Tokens {
  const dark = appearance === 'dark';
  return new Map([
    ...customProperties(designSystemCss, ':root'),
    ...customProperties(
      designSystemCss,
      dark ? ":root, [data-theme='dark']" : "[data-theme='light']",
    ),
    ...customProperties(instanceCss, ':root'),
    ...customProperties(instanceCss, LIGHT_SET),
    ...(dark ? customProperties(instanceCss, DARK_SET, ON_A_SCREEN) : []),
  ]);
}

/**
 * The design system's token file as installed, found the way the style sheet finds it: from the package
 * whose theme imports it.
 */
export function designSystemTokensFile(): string {
  const webConfig = createRequire(import.meta.url).resolve('@robyrew/web-config/theme.css');
  return createRequire(webConfig).resolve('@robyrew/ui/tokens.css');
}

/** The tokens of a page, read from the installed design system and from this package's tokens.css. */
export function readTheme(appearance: Appearance = 'light'): Tokens {
  return effectiveTokens(
    readFileSync(designSystemTokensFile(), 'utf8'),
    readFileSync(INSTANCE_TOKENS, 'utf8'),
    appearance,
  );
}
