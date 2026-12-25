/**
 * The colour a browser gives its own bars around a page (`theme-color`), read from the theme (./tokens.css): the
 * canvas of the set of colours the page is drawn in (docs/slices/P1-23.md, section 6). Where nobody chose there are
 * two, each for what the device asks for, and the browser takes the one that holds; a choice leaves one.
 *
 * components/ThemeColour.astro writes them in the head of a page of the framework. A page that is written as text
 * (apps/app/src/layouts/frame.ts) takes the same list.
 */
import { type Appearance, APPEARANCES } from './appearance.ts';
import { hexOf, type Rgb, tokenColour } from './icons.ts';
import tokens from './tokens.css?raw';

/** The canvas of a public page, unless a page names another of the theme's grounds. */
export const CANVAS = '--ground';

export interface ThemeColour {
  colour: string;
  /** The media query it holds for, where nobody chose. */
  media?: string;
}

/** The part of the sheet that holds a set's values: the dark block for the choice, or all that stands before it. */
function setOf(appearance: Appearance): string {
  const dark = tokens.indexOf("[data-theme='dark'] {");
  if (dark < 0) throw new Error('The theme has no block for dark');
  return appearance === 'dark' ? tokens.slice(dark) : tokens.slice(0, dark);
}

/** The colour `name` has in a set, as its channels; a theme without it is a fault of the build. */
export function channelsIn(appearance: Appearance, name: string): Rgb {
  const colour = tokenColour(setOf(appearance), name);
  if (colour === undefined) {
    throw new Error(`The theme writes no colour for ${name} in ${appearance}`);
  }
  return colour;
}

/** The colour `name` has in a set, `#rrggbb`. */
export function colourIn(appearance: Appearance, name: string): string {
  return hexOf(channelsIn(appearance, name));
}

/** The colours of the browser's bars for a page drawn with `appearance`, or with the device's choice. */
export function themeColours(
  appearance: Appearance | undefined,
  ground: string = CANVAS,
): readonly ThemeColour[] {
  if (appearance !== undefined) return [{ colour: colourIn(appearance, ground) }];
  return APPEARANCES.map((one) => ({
    colour: colourIn(one, ground),
    media: `(prefers-color-scheme: ${one})`,
  }));
}
