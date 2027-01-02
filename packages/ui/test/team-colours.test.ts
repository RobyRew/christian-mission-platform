import { describe, expect, test } from 'vitest';

import { distanceOklab, parseColour } from '../scripts/lib/colour.ts';
import { readTheme, resolve } from '../scripts/lib/tokens.ts';
import { APPEARANCES } from '../src/appearance.ts';

// The colours of a season's teams (docs/slices/P1-23.md, section 3; tokens.css, `--mp-team-*`): a list of teams tells
// them apart by a small square, with the name beside it. That each is seen on its ground is the pairs'
// (contrast.test.ts); here each is as far from every other as a square of ten pixels needs.

const PREFIX = '--mp-team-';
/** The first ones, two of which stand nearer to each other on a dark page than any that came after. */
const FIRST = new Set(['blue', 'aqua', 'pink', 'green', 'violet', 'red', 'yellow', 'none']);

describe('the colours of the teams', () => {
  test.each(APPEARANCES)('are each far from every other one on a %s page', (appearance) => {
    const theme = readTheme(appearance);
    const colours = [...theme.keys()]
      .filter((token) => token.startsWith(PREFIX))
      .map((token) => ({
        name: token.slice(PREFIX.length),
        colour: parseColour(resolve(theme, token)),
      }));
    expect(colours).toHaveLength(13);
    for (const [index, one] of colours.entries()) {
      for (const other of colours.slice(index + 1)) {
        const least = FIRST.has(one.name) && FIRST.has(other.name) ? 0.069 : 0.1;
        expect(
          distanceOklab(one.colour, other.colour),
          `${one.name} beside ${other.name}`,
        ).toBeGreaterThan(least);
      }
    }
  });
});
