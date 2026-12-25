/**
 * What installs the portal to a home screen (docs/slices/P2-02.md, decisions 9 and 10; OFF-01; docs/plan/
 * 05-design.md §7, "Installed app"): the web app manifest, the icons and the splash pictures.
 *
 * The pictures are drawn here, by code, from the theme's tokens (packages/ui/src/tokens.css): the
 * organisation's orange as the field, the paper of the canvas for the mark, a sun over a line of horizon.
 * The icon is one for light and dark, an orange square on any home screen. A splash picture fills the screen before the
 * first page, so it is drawn twice, on the canvas of each set (docs/slices/P1-23.md, section 6). The manifest has room
 * for one colour alone, and keeps the light one. No photograph, no file of the repository. A picture is drawn at its
 * first request and kept for the life of the process: it changes only with the tokens, which change only with a new
 * build.
 */
import { type Locale, translator } from '@platform/i18n';
import { type Appearance, APPEARANCES } from '@platform/ui/appearance';
import {
  drawPicture,
  hexOf,
  iconLayout,
  installColours,
  type InstallColours,
  type Layout,
} from '@platform/ui/icons';
import { CANVAS, channelsIn } from '@platform/ui/theme-colour';

import { DOOR_PATH, OWN_TODAY } from '../components/door/paths.ts';

// The drawing of the icon is the design system's (packages/ui/src/icons.ts), which the public site shares.
export {
  drawPixels,
  encodePng,
  hexOf,
  type InstallColours,
  installColours,
  isMark,
  type Layout,
  type Rgb,
  tokenColour,
} from '@platform/ui/icons';

// ---------------------------------------------------------------------------------------------------------
// The pictures
// ---------------------------------------------------------------------------------------------------------

/** A splash picture: the canvas of its set, and the icon with rounded corners in its middle, a quarter of its width. */
function splashLayout(width: number, height: number, ground: Layout['ground']): Layout {
  const side = Math.round(width / 4);
  return {
    width,
    height,
    ground,
    icon: {
      left: Math.round((width - side) / 2),
      top: Math.round((height - side) / 2),
      side,
      corner: 0.225,
    },
  };
}

/** A splash picture of an iPhone screen held upright: its size in points and its pixel ratio. */
export interface Screen {
  width: number;
  height: number;
  ratio: 2 | 3;
}

/**
 * The iPhone screens a splash picture is drawn for (the review widths of 05 §10 among them). A screen not
 * listed starts on the manifest's background colour.
 */
export const SPLASH_SCREENS: readonly Screen[] = [
  { width: 375, height: 667, ratio: 2 },
  { width: 375, height: 812, ratio: 3 },
  { width: 390, height: 844, ratio: 3 },
  { width: 393, height: 852, ratio: 3 },
  { width: 402, height: 874, ratio: 3 },
  { width: 414, height: 896, ratio: 2 },
  { width: 414, height: 896, ratio: 3 },
  { width: 428, height: 926, ratio: 3 },
  { width: 430, height: 932, ratio: 3 },
  { width: 440, height: 956, ratio: 3 },
];

/** The name of the splash picture of `screen` in a set of colours, as `/icons/[icon]` serves it. */
export function splashName(screen: Screen, appearance: Appearance = 'light'): string {
  const set = appearance === 'dark' ? '-dark' : '';
  return `splash${set}-${String(screen.width * screen.ratio)}x${String(screen.height * screen.ratio)}.png`;
}

/** The media query a splash picture's link carries: the screen it is drawn for, held upright. */
export function splashMedia(screen: Screen): string {
  // theme-lint-allow-start: a media query of a screen's size in CSS pixels, which no token can name
  return (
    `(device-width: ${String(screen.width)}px) and (device-height: ${String(screen.height)}px) ` +
    `and (-webkit-device-pixel-ratio: ${String(screen.ratio)}) and (orientation: portrait)`
  );
  // theme-lint-allow-end
}

/**
 * What the links to the splash pictures say in the head of a page: those of the set that was chosen, and where nobody
 * chose those of both, each for what the device asks for.
 */
export function splashLinks(appearance: Appearance | undefined): { href: string; media: string }[] {
  const sets = appearance === undefined ? APPEARANCES : [appearance];
  return sets.flatMap((set) =>
    SPLASH_SCREENS.map((screen) => ({
      href: `/icons/${splashName(screen, set)}`,
      media:
        appearance === undefined
          ? `${splashMedia(screen)} and (prefers-color-scheme: ${set})`
          : splashMedia(screen),
    })),
  );
}

/** The pictures `/icons/[icon]` serves, by name: each its layout. */
const PICTURES: ReadonlyMap<string, (colours: InstallColours) => Layout> = new Map([
  ['icon-192.png', (colours: InstallColours) => iconLayout(192, colours)],
  ['icon-512.png', (colours: InstallColours) => iconLayout(512, colours)],
  ['apple-touch-icon.png', (colours: InstallColours) => iconLayout(180, colours)],
  ...APPEARANCES.flatMap((set) =>
    SPLASH_SCREENS.map(
      (screen) =>
        [
          splashName(screen, set),
          () =>
            splashLayout(
              screen.width * screen.ratio,
              screen.height * screen.ratio,
              channelsIn(set, CANVAS),
            ),
        ] as const,
    ),
  ),
]);

/** Whether `/icons/[icon]` serves a picture of this name. */
export function isPictureName(name: string | undefined): name is string {
  return name !== undefined && PICTURES.has(name);
}

const drawn = new Map<string, Buffer>();

/** The PNG file of the picture `name`, drawn at its first request; nothing for a name not served. */
export function pictureOf(name: string): Buffer | undefined {
  const known = drawn.get(name);
  if (known !== undefined) return known;
  const layoutOf = PICTURES.get(name);
  if (layoutOf === undefined) return undefined;
  const file = drawPicture(layoutOf);
  drawn.set(name, file);
  return file;
}

// ---------------------------------------------------------------------------------------------------------
// The manifest
// ---------------------------------------------------------------------------------------------------------

/** The address the installed app starts at: the door, which draws Today for whoever is signed in. */
export const START_PATH = DOOR_PATH;

/**
 * The identity a browser knows the installed app by (the manifest's `id`), which is the address it started at before it
 * started at the door: a copy installed then is the same app, and takes the new start with the next manifest it reads.
 */
export const INSTALLED_AS = OWN_TODAY;

/** The longest short name a home screen shows under an icon without cutting it. */
const SHORT_NAME_MOST = 12;

/**
 * The name under the icon: the organisation's when it fits, else as many of its first words as do. A first word that is
 * longer by itself is left to the phone, which cuts it.
 */
function shortName(organisation: string, locale: Locale): string {
  // Counted as a reader sees letters: a letter with its accents is one.
  const segments = new Intl.Segmenter(locale, { granularity: 'grapheme' });
  const fits = (text: string): boolean => [...segments.segment(text)].length <= SHORT_NAME_MOST;
  const words = organisation.split(/\s+/);
  while (words.length > 1 && !fits(words.join(' '))) words.pop();
  return words.join(' ');
}

/**
 * The web app manifest of the app in `locale`, for the organisation `organisation` (`ORG_NAME`), by whose name the app
 * is known: its names, its identity, the address it starts at, standalone display, the colours of the canvas, and
 * the icons.
 */
export function manifestOf(organisation: string, locale: Locale): Record<string, unknown> {
  const t = translator(locale);
  const colours = installColours();
  return {
    id: INSTALLED_AS,
    name: organisation,
    short_name: shortName(organisation, locale),
    description: t('portal.install.description'),
    lang: locale,
    dir: 'ltr',
    start_url: START_PATH,
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: hexOf(colours.paper),
    theme_color: hexOf(colours.paper),
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      // The same pictures as masked icons: the mark lies inside the safe zone (`isMark`).
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
