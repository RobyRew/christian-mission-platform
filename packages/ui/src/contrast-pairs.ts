/**
 * The combinations of text and background this theme promises to keep readable, each with the least
 * contrast it must reach: 4.5:1 for text, 3:1 for a mark or the outline of a control (WCAG 2.2, level AA).
 * `npm run check:contrast` computes every one from the tokens and fails when one falls short.
 *
 * A combination is here when the design system's controls or the platform's own components put that text
 * on that background, and one of the two is a value this theme sets. A combination that is not here is not
 * allowed: the orange, for one, is never a text colour.
 */

/**
 * What a pixel is painted with:
 * - a token that holds a colour;
 * - a token laid over another paint, at its own opacity or at the one given (a number, or the token that
 *   holds it);
 * - two tokens mixed as `color-mix(in oklab, first share, second)`.
 */
export type Paint =
  | string
  | { wash: string; alpha?: number | string; over: Paint }
  | { mix: readonly [string, string]; share: number };

export interface ContrastPair {
  /** Where the combination appears. */
  what: string;
  text: Paint;
  on: Paint;
  /** The least ratio it must reach. */
  min: number;
}

const TEXT = 4.5;
const MARK = 3;

/** The three opaque surfaces of a page. */
const SURFACES = ['--ground', '--ground-2', '--panel'] as const;

function name(paint: Paint): string {
  if (typeof paint === 'string') {
    return paint === '--glass-rgb' ? 'glass' : paint.replace(/^--(?:rw-|mp-)?/, '');
  }
  if ('mix' in paint) return `${name(paint.mix[0])} mixed with ${name(paint.mix[1])}`;
  const share =
    typeof paint.alpha === 'number' ? ` at ${String(Math.round(paint.alpha * 100))}%` : '';
  return `${name(paint.wash)}${share} over ${name(paint.over)}`;
}

function each(
  what: string,
  texts: readonly Paint[],
  backgrounds: readonly Paint[],
  min: number,
): ContrastPair[] {
  return texts.flatMap((text) =>
    backgrounds.map((on) => ({ what: `${what}: ${name(text)} on ${name(on)}`, text, on, min })),
  );
}

/** A translucent token over each surface. */
function overSurfaces(wash: string, alpha?: number): Paint[] {
  return SURFACES.map((surface) =>
    alpha === undefined ? { wash, over: surface } : { wash, alpha, over: surface },
  );
}

/** The glass material over a surface, at its usual or its dense opacity. */
function glass(surface: string, alpha = '--t-alpha'): Paint {
  return { wash: '--glass-rgb', alpha, over: surface };
}

const GLASS = SURFACES.map((surface) => glass(surface));
const STATES = ['--rw-ok', '--rw-warn', '--rw-danger'] as const;
/** The light wash of the orange on a card: what is chosen in the application's form, its marks and notices. */
const BRAND_WASH: Paint = { wash: '--mp-brand', alpha: 0.24, over: '--panel' };
/** The main action under a pointer: the design system darkens a filled button by mixing in ink. */
const BRAND_HOVER: Paint = { mix: ['--mp-brand', '--ink'], share: 0.88 };

export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  ...each('text', ['--ink', '--ink-2', '--ink-3'], SURFACES, TEXT),

  // Controls lay a translucent fill over whatever surface they sit on.
  ...each('placeholder or hint in a field', ['--ink-3'], overSurfaces('--rw-fill'), TEXT),
  ...each('placeholder in a field under a pointer', ['--ink-3'], overSurfaces('--rw-fill-2'), TEXT),
  ...each(
    'table head, menu item under a pointer',
    ['--ink', '--ink-2'],
    overSurfaces('--rw-fill'),
    TEXT,
  ),
  ...each('active filter chip', ['--ink'], overSurfaces('--rw-fill-2'), TEXT),
  ...each('label in a segmented control', ['--ink-2'], overSurfaces('--rw-well'), TEXT),
  ...each(
    'selected segment',
    ['--ink'],
    SURFACES.map((surface) => ({ wash: '--rw-thumb', over: { wash: '--rw-well', over: surface } })),
    TEXT,
  ),

  // The main action, the design system's filled button: the orange with its label, at rest and under a
  // pointer.
  ...each('main action', ['--mp-on-brand'], ['--mp-brand', BRAND_HOVER], TEXT),

  // The chosen chips, the marks of the sections and the notices of the application (docs/slices/P1-19.md).
  ...each('text on the wash of the orange', ['--ink'], [BRAND_WASH], TEXT),

  // What the design system calls the accent: selected controls, links, plain buttons, set chips.
  ...each('mark on a selected control', ['--on-accent'], ['--accent'], TEXT),
  ...each('link or plain button', ['--accent'], SURFACES, TEXT),
  ...each('set chip or badge', ['--accent'], overSurfaces('--accent-soft'), TEXT),

  // States, as text and as marks. A badge and the destructive button write a state over a wash of itself
  // or over a neutral fill, on whatever surface they sit on.
  ...each('state as text', STATES, SURFACES, TEXT),
  ...each('state as text on glass', ['--rw-ok', '--rw-danger'], [glass('--ground')], TEXT),
  ...STATES.flatMap((state) => each('state badge', [state], overSurfaces(state, 0.14), TEXT)),
  ...each('destructive action', ['--rw-danger'], overSurfaces('--rw-fill-2'), TEXT),
  ...each(
    'destructive action under a pointer',
    ['--rw-danger'],
    overSurfaces('--rw-danger', 0.14),
    TEXT,
  ),
  ...STATES.flatMap((state) => {
    const callout: Paint = { wash: state, alpha: 0.08, over: '--panel' };
    return [
      ...each('text in a callout', ['--ink', '--ink-2'], [callout], TEXT),
      ...each('icon of a callout', [state], [callout], MARK),
    ];
  }),

  // Input controls: where a field is, at rest, under a pointer and when more contrast is asked for; and a
  // switch in both of its states.
  ...each(
    'outline of a field',
    ['--mp-control-line'],
    [...SURFACES, ...overSurfaces('--rw-fill'), ...overSurfaces('--rw-fill-2')],
    MARK,
  ),
  ...each(
    'outline of a field when more contrast is asked for',
    ['--ink-2'],
    [...SURFACES, ...overSurfaces('--rw-fill'), ...overSurfaces('--rw-fill-2')],
    MARK,
  ),
  ...each('track of a switch that is off', ['--mp-control-line'], SURFACES, MARK),
  ...each('knob of a switch', ['--rw-knob'], ['--mp-control-line', '--accent'], MARK),

  // Floating chrome: the glass over each surface, and its fills over the glass.
  ...each('text on glass', ['--g-ink', '--g-ink-dim', '--g-ink-mute'], GLASS, TEXT),
  // A visitor who asks for more contrast gets the dense glass.
  ...each(
    'text on dense glass',
    ['--g-ink', '--g-ink-dim', '--g-ink-mute'],
    SURFACES.map((surface) => glass(surface, '--t-alpha-dense')),
    TEXT,
  ),
  ...each(
    'field on glass',
    ['--g-ink-mute'],
    [{ wash: '--g-fill', over: glass('--ground') }],
    TEXT,
  ),
  ...each(
    'current item on glass',
    ['--g-ink'],
    [{ wash: '--g-fill-2', over: glass('--ground') }],
    TEXT,
  ),
  ...each('link on glass', ['--accent'], GLASS, TEXT),

  // The focus ring against what it is drawn beside.
  ...each('focus ring', ['--rw-focus'], [...SURFACES, '--mp-brand', glass('--ground')], MARK),
];
