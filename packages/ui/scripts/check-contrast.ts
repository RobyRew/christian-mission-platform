/**
 * Computes the contrast of every combination in src/contrast-pairs.ts from the tokens a page ends up with,
 * and fails when one is below what it must reach (docs/plan/05-design.md §2 and §11: AA or better).
 *
 * Run with `npm run check:contrast`. Prints one line per combination and exits 1 when any falls short, or
 * when a token a combination names is missing or is not a colour.
 */
import { CONTRAST_PAIRS, type ContrastPair, type Paint } from '../src/contrast-pairs.ts';
import {
  type Colour,
  contrastRatio,
  mixOklab,
  over,
  parseColour,
  toHex,
  withAlpha,
} from './lib/colour.ts';
import { readTheme, resolve, type Tokens } from './lib/tokens.ts';

export interface Measurement {
  what: string;
  ratio: number;
  min: number;
  passes: boolean;
  /** The two colours as they reach the screen, as `#rrggbb`. */
  text: string;
  on: string;
}

function colourOf(tokens: Tokens, token: string): Colour {
  return parseColour(resolve(tokens, token));
}

function opacity(tokens: Tokens, alpha: number | string): number {
  const value = typeof alpha === 'number' ? alpha : Number(resolve(tokens, alpha));
  if (!(value >= 0 && value <= 1)) throw new Error(`not an opacity: ${String(alpha)}`);
  return value;
}

/** The opaque colour a paint comes to. A translucent token with nothing under it is an error. */
export function paint(tokens: Tokens, what: Paint): Colour {
  if (typeof what === 'string') {
    const colour = colourOf(tokens, what);
    if (colour.a < 1) throw new Error(`${what} is translucent and has nothing under it`);
    return colour;
  }
  if ('mix' in what) {
    return mixOklab(paint(tokens, what.mix[0]), paint(tokens, what.mix[1]), what.share);
  }
  const wash = colourOf(tokens, what.wash);
  const top = what.alpha === undefined ? wash : withAlpha(wash, opacity(tokens, what.alpha));
  return over(top, paint(tokens, what.over));
}

export function measure(
  tokens: Tokens,
  pairs: readonly ContrastPair[] = CONTRAST_PAIRS,
): Measurement[] {
  return pairs.map((pair) => {
    const text = paint(tokens, pair.text);
    const on = paint(tokens, pair.on);
    const ratio = contrastRatio(text, on);
    return {
      what: pair.what,
      ratio,
      min: pair.min,
      passes: ratio >= pair.min,
      text: toHex(text),
      on: toHex(on),
    };
  });
}

export function report(measurements: readonly Measurement[]): string {
  const lines = measurements.map(({ what, ratio, min, passes, text, on }) => {
    const verdict = passes ? 'pass' : 'FAIL';
    return `${verdict}  ${ratio.toFixed(2).padStart(5)}:1  (at least ${min.toFixed(1)})  ${text} on ${on}  ${what}`;
  });
  const failures = measurements.filter(({ passes }) => !passes).length;
  const summary =
    failures === 0
      ? `${String(measurements.length)} combinations, none below its minimum.`
      : `${String(failures)} of ${String(measurements.length)} combinations below their minimum.`;
  return [...lines, '', summary].join('\n');
}

if (import.meta.main) {
  const measurements = measure(readTheme());
  process.stdout.write(`${report(measurements)}\n`);
  if (measurements.some(({ passes }) => !passes)) process.exitCode = 1;
}
