/**
 * The sea at the foot of the door (docs/slices/P1-23.md, section 2): the sun low at the right and three waves, as wide
 * as the window. It is drawn twice, for a desk and for a phone, each in its own proportions, and door.css shows one of
 * them. The colours are the season's (`--mp-sea-*`, packages/ui/src/tokens.css): `data-season` on the body names them.
 *
 * Written as text, so that the page the session's callback writes itself (./document.ts) draws the same picture as
 * Door.astro.
 */

interface SeaShape {
  /** The class door.css shows it by. */
  name: 'desk' | 'phone';
  width: number;
  height: number;
  /** Where the sun stands across the width, 0 to 1. */
  at: number;
  radius: number;
}

const DESK: SeaShape = { name: 'desk', width: 1440, height: 470, at: 0.82, radius: 92 };
const PHONE: SeaShape = { name: 'phone', width: 392, height: 300, at: 0.8, radius: 46 };

/** A wave as shares of the box: where it stands, how high its crests are, how long it is, and where it begins. */
interface Wave {
  base: number;
  height: number;
  length: number;
  phase: number;
}

/** The furthest one first. */
const WAVES: readonly Wave[] = [
  { base: 0.66, height: 0.07, length: 0.62, phase: 0.6 },
  { base: 0.78, height: 0.06, length: 0.5, phase: 2.3 },
  { base: 0.92, height: 0.05, length: 0.72, phase: 4 },
];

/** How many points a wave is drawn through. */
const POINTS = 96;

function round(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/** A long swell with a shorter one riding on it, filled down to the foot of the box. */
function pathOf(wave: Wave, { width, height }: SeaShape): string {
  const points = Array.from({ length: POINTS + 1 }, (_, index) => {
    const x = (index / POINTS) * width;
    const turn = x / (wave.length * width);
    const lift =
      Math.sin(turn * 2 * Math.PI + wave.phase) + 0.3 * Math.sin(turn * 11.5 + wave.phase);
    return `${round(x)} ${round(height * (wave.base - wave.height * lift))}`;
  });
  return `M${points.join('L')}V${round(height)}H0Z`;
}

function drawingOf(shape: SeaShape): string {
  const { name, width, height, at, radius } = shape;
  // The sun goes along a flat arc: the later in the day, the lower it stands.
  const x = radius / 5 + at * (width - (2 * radius) / 5);
  const y = height * (0.62 - Math.sin(at * Math.PI) * 0.26);
  const waves = WAVES.map(
    (wave, index) => `<path class="door-wave-${String(index + 1)}" d="${pathOf(wave, shape)}"/>`,
  ).join('');
  return (
    `<svg class="door-sea door-sea--${name}" viewBox="0 0 ${String(width)} ${String(height)}" ` +
    `preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">` +
    `<circle class="door-sun" cx="${round(x)}" cy="${round(y)}" r="${String(radius)}"/>${waves}</svg>`
  );
}

/** The picture, for both widths. */
export const DOOR_SEA = [DESK, PHONE].map(drawingOf).join('');
