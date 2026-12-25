// Acceptance test 8 of docs/slices/P1-06.md: a long text steps the type down one size, counted in code points
// against the slot's threshold (decision 13).
import { describe, expect, test } from 'vitest';

import { HEADLINE_MAX, SCENE_WORDS_MAX } from '@platform/content/limits';

import { headlineLook, stepFor, TYPE_THRESHOLDS } from '../src/type-steps.ts';

type Slot = 'scene' | 'dayFigure';
type Step = ReturnType<typeof stepFor>;

/** The sizes from the largest down: the scene size, then display, then title. */
const RANK: Record<Step, number> = { scene: 3, display: 2, title: 1 };

/**
 * The longest Romanian strings at the limits of P1-04 (recorded here): a headline of `HEADLINE_MAX` (40) code
 * points and the words of a scene of `SCENE_WORDS_MAX` (24).
 */
const LONGEST_RO_HEADLINE = 'Împreună aducem bucurie în satele uitate';
const LONGEST_RO_SCENE = 'Cântece în fiecare seară';

/**
 * What the design pass measured (ruling 5), on 2026-11-30, in Playwright's WebKit on macOS: the home page in
 * Romanian from the build of `apps/web` against the home fixture's database, at 320 and 375 px wide, in the
 * system font (`-apple-system`) and in the served one (a style naming only 'Inter Variable'). Each text was
 * set in a copy of the slot's own element beside it, so in its column and with its classes.
 *
 * - `column`: the width of the slot's column in CSS pixels (the hero's column; a story card is 85% of it).
 * - `size`, `smaller`: the font size in pixels of the slot's own size and of the size one step down.
 * - `widest`: the widest of the Romanian strings at the limit, its width on one line at each size, and the
 *   lines it takes in the column at each size.
 * - `holds`: the most code points every measured string's start sets in at most `LINE_BUDGET` lines at
 *   the slot's own size.
 *
 * The strings measured: the recorded ones below, and the 22 strings the home fixture's `romanianAt` writes
 * at each limit (long Romanian words, from each word of its text in turn).
 */
const MEASURED = {
  scene: [
    {
      width: 320,
      font: 'system',
      column: 245,
      size: 60,
      smaller: 40,
      widest: { own: 648, smaller: 451, linesOwn: 4, linesSmaller: 3 },
      holds: 19,
    },
    {
      width: 320,
      font: 'served',
      column: 245,
      size: 60,
      smaller: 40,
      widest: { own: 654, smaller: 451, linesOwn: 4, linesSmaller: 3 },
      holds: 19,
    },
    {
      width: 375,
      font: 'system',
      column: 292,
      size: 68,
      smaller: 40,
      widest: { own: 732, smaller: 451, linesOwn: 3, linesSmaller: 3 },
      holds: 20,
    },
    {
      width: 375,
      font: 'served',
      column: 292,
      size: 68,
      smaller: 40,
      widest: { own: 742, smaller: 451, linesOwn: 3, linesSmaller: 3 },
      holds: 20,
    },
  ],
} as const;

/** The widest Romanian scene words at the limit in every measure, and the ones that bind `holds`. */
const WIDEST_RO_SCENE = 'încep întotdeauna împreu';
const BINDING_RO_SCENE = 'vară încep întotdeauna î';

/**
 * The lines a slot's own size may take: the most the size one step down takes for any measured string at
 * the limit (3, at 320). Past that count the own size would take more lines than the step down needs for
 * the longest text the slot accepts.
 */
const LINE_BUDGET = 3;

/**
 * The day figure (decision 8): the width in pixels of the days' box and of the whole row of figures (days,
 * hours, minutes, seconds, with the Romanian labels) at the display and the title size, for each count of
 * digits, measured as above; `room` is the hero's column. With more digits than `holds` the row no longer
 * fits one line at the display size at 320 and its seconds wrap.
 */
const MEASURED_DAY_FIGURE = {
  320: {
    room: 288,
    system: {
      display: { 3: { day: 82, row: 273 }, 4: { day: 109, wraps: true } },
      title: { 3: { day: 58, row: 249 }, 4: { day: 77, row: 268 }, 5: { day: 96, row: 287 } },
    },
    served: {
      display: { 3: { day: 80, row: 273 }, 4: { day: 106, wraps: true } },
      title: { 3: { day: 56, row: 250 }, 4: { day: 75, row: 269 }, 5: { day: 94, row: 287 } },
    },
  },
  375: {
    room: 343,
    system: { display: { 5: { day: 136, row: 327 }, 6: { day: 164, wraps: true } } },
    served: { display: { 5: { day: 133, row: 326 }, 6: { day: 160, wraps: true } } },
  },
  holds: 3,
} as const;

/** The first length, in code points of `unit`, at which the slot's step changes; null when it never does. */
function thresholdOf(slot: Slot, unit: string, upTo: number): number | null {
  const first = stepFor(unit, slot);
  for (let length = 2; length <= upTo; length += 1) {
    if (stepFor(unit.repeat(length), slot) !== first) return length;
  }
  return null;
}

describe('acceptance 8: the recorded strings', () => {
  test('are at the limits of P1-04, in code points', () => {
    expect(Array.from(LONGEST_RO_HEADLINE)).toHaveLength(HEADLINE_MAX);
    expect(Array.from(LONGEST_RO_SCENE)).toHaveLength(SCENE_WORDS_MAX);
  });
});

describe('acceptance 8: TYPE_THRESHOLDS', () => {
  test('holds a threshold for each slot', () => {
    expect(Object.keys(TYPE_THRESHOLDS).sort()).toEqual(['dayFigure', 'scene']);
  });

  test('are the least the own size holds in every measure (ruling 5)', () => {
    for (const slot of ['scene'] as const) {
      const least = Math.min(...MEASURED[slot].map((measure) => measure.holds));
      expect(TYPE_THRESHOLDS[slot].threshold, slot).toBe(least);
    }
    expect(TYPE_THRESHOLDS.dayFigure.threshold).toBe(MEASURED_DAY_FIGURE.holds);
  });

  test('take the line budget from the step down at the limit', () => {
    for (const slot of ['scene'] as const) {
      const most = Math.max(...MEASURED[slot].map((measure) => measure.widest.linesSmaller));
      expect(most, slot).toBe(LINE_BUDGET);
    }
  });

  test('keep the day row on one line at the display size at 320, and the title size one digit past it', () => {
    const narrow = MEASURED_DAY_FIGURE[320];
    for (const font of ['system', 'served'] as const) {
      expect(narrow[font].display[3].row).toBeLessThanOrEqual(narrow.room);
      expect(narrow[font].display[4].wraps).toBe(true);
      expect(narrow[font].title[4].row).toBeLessThanOrEqual(narrow.room);
    }
  });
});

describe('acceptance 8: the measured strings', () => {
  test('are at the limits of P1-04, in code points', () => {
    for (const text of [WIDEST_RO_SCENE, BINDING_RO_SCENE]) {
      expect(Array.from(text)).toHaveLength(SCENE_WORDS_MAX);
    }
  });

  test('step down past the threshold and keep the own size up to it', () => {
    for (const [slot, text] of [['scene', BINDING_RO_SCENE]] as const) {
      const step = TYPE_THRESHOLDS[slot];
      const start = Array.from(text).slice(0, step.threshold).join('');
      const longer = Array.from(text)
        .slice(0, step.threshold + 1)
        .join('');
      expect(stepFor(start, slot), slot).toBe(step.size);
      expect(stepFor(longer, slot), slot).toBe(step.smaller);
    }
    expect(stepFor(WIDEST_RO_SCENE, 'scene')).toBe('display');
    expect(stepFor('100', 'dayFigure')).toBe('display');
    expect(stepFor('1000', 'dayFigure')).toBe('title');
  });
});

describe('acceptance 8: stepFor', () => {
  test('gives a short scene the scene size', () => {
    expect(stepFor('Bucurie', 'scene')).toBe('scene');
  });

  test('gives the longest Romanian scene words the display size', () => {
    expect(stepFor(LONGEST_RO_SCENE, 'scene')).toBe('display');
  });

  test('steps the scene words down once, from scene to display, past a threshold within the limit', () => {
    const threshold = thresholdOf('scene', 'ă', SCENE_WORDS_MAX);
    expect(threshold).not.toBeNull();
    expect(threshold ?? 0).toBeGreaterThan(1);
    expect(threshold ?? Infinity).toBeLessThanOrEqual(SCENE_WORDS_MAX);
    const length = threshold ?? 0;
    expect(stepFor('ă'.repeat(length - 1), 'scene')).toBe('scene');
    expect(stepFor('ă'.repeat(length), 'scene')).toBe('display');
    expect(stepFor('ă'.repeat(SCENE_WORDS_MAX), 'scene')).toBe('display');
  });

  test('counts code points, not UTF-16 units', () => {
    for (const [slot, max] of [['scene', SCENE_WORDS_MAX]] as const) {
      const threshold = thresholdOf(slot, 'ă', max) ?? 2;
      // Each of these letters is one code point and two UTF-16 units.
      const wide = '𝐀'.repeat(threshold - 1);
      expect(wide.length).toBe(2 * (threshold - 1));
      expect(stepFor(wide, slot), slot).toBe(stepFor('ă'.repeat(threshold - 1), slot));
    }
  });

  test('never gives a longer text a larger size, and steps at most once, in every slot', () => {
    const units: Record<Slot, string> = { scene: 'ă', dayFigure: '9' };
    for (const slot of ['scene', 'dayFigure'] as const) {
      const steps: Step[] = [];
      for (let length = 1; length <= 60; length += 1) {
        steps.push(stepFor(units[slot].repeat(length), slot));
      }
      for (let index = 1; index < steps.length; index += 1) {
        expect(RANK[steps[index] ?? 'title'], `${slot} ${String(index + 1)}`).toBeLessThanOrEqual(
          RANK[steps[index - 1] ?? 'scene'],
        );
      }
      expect(new Set(steps).size, slot).toBeLessThanOrEqual(2);
    }
  });

  test('gives the scene and the day figure sizes of their own steps', () => {
    for (const text of ['Bucurie', LONGEST_RO_SCENE]) {
      expect(['scene', 'display']).toContain(stepFor(text, 'scene'));
    }
    for (const figure of ['7', '100', '1000']) {
      expect(['display', 'title']).toContain(stepFor(figure, 'dayFigure'));
    }
  });
});

// docs/slices/P1-23.md, picture 40: the headline is as large as its longest word lets it be on a phone, and the panel
// cut into the picture is as wide as its first line. The sizes and the cuts are those of `HomeHero.astro`.
describe('headlineLook', () => {
  test.each([
    ['Twelve days in a village', { size: 1, phone: 1, cut: 1 }],
    ['Summer Camps 2027', { size: 1, phone: 1, cut: 2 }],
    // A short first word takes the next one with it, or the second line would have begun on the picture.
    ['A summer that serves', { size: 1, phone: 1, cut: 3 }],
    // "Douăsprezece" and "Campamentos" hold the size down. They would leave a sliver of the picture beside them, so a
    // phone sets them one size smaller again.
    ['Douăsprezece zile într-un sat', { size: 2, phone: 3, cut: 3 }],
    ['Campamentos de verano 2027', { size: 2, phone: 3, cut: 3 }],
    [LONGEST_RO_HEADLINE, { size: 3, phone: 3, cut: 1 }],
    ['', { size: 1, phone: 1, cut: 1 }],
  ] as const)('sets "%s", with the number of days beside it or without', (text, look) => {
    expect(headlineLook(text)).toEqual({ ...look, beside: false });
    expect(headlineLook(text, true)).toEqual({ ...look, beside: true });
  });

  test.each([
    ['Echipa se pregătește', { size: 1, phone: 3 }],
    ['El equipo se está preparando', { size: 2, phone: 3 }],
    ['Las inscripciones están abiertas', { size: 2, phone: 4 }],
  ] as const)(
    'sets "%s" smaller on a phone beside the number, or a word would fall under it with a hole above',
    (text, look) => {
      expect(headlineLook(text, true)).toMatchObject({ ...look, beside: true });
      // Without the number, and from 48 rem, it is as large as before.
      expect(headlineLook(text)).toMatchObject({ size: look.size, phone: look.size });
    },
  );

  test('puts the number under words that no size sets beside it', () => {
    const text = 'Tabăra responsabilităților';
    expect(headlineLook(text, true)).toEqual({ ...headlineLook(text), beside: false });
  });

  test('never sets a longer word larger, nor its line narrower than the panel of a shorter one', () => {
    let before = headlineLook('n');
    for (let length = 2; length <= HEADLINE_MAX; length += 1) {
      const look = headlineLook('n'.repeat(length));
      expect(look.size, String(length)).toBeGreaterThanOrEqual(before.size);
      before = look;
    }
    expect(before).toEqual({ size: 4, phone: 4, cut: 4, beside: false });
  });
});
