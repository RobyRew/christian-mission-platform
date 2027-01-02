// What the frame's style sheet holds and no page's markup shows (src/layouts/one.css; docs/slices/P1-23.md, section 3):
// the words of the phone's bar have the room their names were measured for. A selector the browser drops leaves no
// trace but the look of the page, so the sheets are read here.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import { LOCALES, type MessageKey, translator } from '@platform/i18n';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string) =>
  readFileSync(`${ROOT}${path}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const ONE = read('apps/app/src/layouts/one.css');

/** The lists of selectors in `css` that hold a pseudo-element, which the browser leaves out of them. */
const droppedIn = (css: string) => css.match(/:(?:is|where|not|has)\([^(){}]*::[a-z-]+/g) ?? [];

test('no sheet names a pseudo-element inside :is(), :where(), :not() or :has(), which leave it out', () => {
  const sheets = ['apps/app/src', 'packages/ui/src'].flatMap((folder) =>
    readdirSync(`${ROOT}${folder}`, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.(?:css|astro)$/.test(file))
      .map((file) => `${folder}/${file}`),
  );
  expect(sheets).toContain('apps/app/src/layouts/one.css');
  expect(sheets.filter((sheet) => droppedIn(read(sheet)).length > 0)).toEqual([]);
  // The control: the rule as it was written while the ground of a bar that was not drawn lay over the window.
  expect(droppedIn('.pt--one :is(.pt-top::before, .pt-top-title) {')).toHaveLength(1);
});

describe('the words of the phone’s bar', () => {
  // The names of a bar stand in one row and shrink together: the sheet divides the bar's width by the letters' heights
  // the five may take. Measured in the browser: a letter of these names takes at most 0.55 em in the weight of the bar.
  const most = Number(
    /\.pn-tabbar ul:has\(> :nth-child\(4\)\) \.pn-tab-name \{[^}]*\(100cqi - [\d.]+rem\) \/ (\d+)\)/.exec(
      ONE,
    )?.[1],
  );
  const BARS: Readonly<Record<string, readonly MessageKey[]>> = {
    goer: [
      'panel.place.today',
      'portal.place.trip',
      'portal.tab.team',
      'panel.tab.materials',
      'panel.place.messages',
    ],
    leader: [
      'panel.place.today',
      'portal.tab.team',
      'panel.place.money',
      'panel.tab.materials',
      'panel.place.messages',
    ],
    office: [
      'panel.place.today',
      'panel.place.messages',
      'panel.place.people',
      'panel.place.teams',
      'app.menu',
    ],
  };
  test.each(LOCALES.flatMap((locale) => Object.keys(BARS).map((who) => [who, locale] as const)))(
    'have room for the names of the %s, in %s',
    (who, locale) => {
      const t = translator(locale);
      const letters = (BARS[who] ?? []).map((name) => t(name)).join('');
      expect(letters.length * 0.55, letters).toBeLessThanOrEqual(most);
    },
  );

  test('and give way together where a bar is too narrow for five', () => {
    expect(ONE).toMatch(
      /@container \(width < 14rem\) \{\s*\.pn-tabbar ul:has\(> :nth-child\(5\)\)/,
    );
  });
});

describe('the head of a page on a phone', () => {
  /** The rules of `sheet` for a selector, whatever stands around them. */
  const rulesOf = (selector: string) => {
    const at = ONE.split(`${selector} {`).slice(1);
    return at.map((rest) => rest.slice(0, rest.indexOf('}'))).join('\n');
  };

  test('a line whose page has no action to show takes no room beside the title', () => {
    expect(rulesOf('.sh-line:has(> .pn-actions:only-child:empty)')).toMatch(/display: none;/);
  });

  // Both lengths turn at the same width, in the letters of the page: at 320 px, and at 390 px with twice the letters,
  // the title beside a way back has the whole width and the head keeps no room beside it.
  test('a title beside a way back has a line of its own on a small phone and with larger text', () => {
    const own = /min-width: clamp\(0rem, \((\d+)rem - 100vw\) \* (\d+), 100%\);/.exec(
      rulesOf('.sh:not(.pt--app) .pn-back ~ .pn-titled'),
    );
    const beside =
      /padding-inline-end: clamp\(0rem, \(100vw - (\d+)rem\) \* (\d+), var\(--pn-beside\)\);/.exec(
        rulesOf('.sh:not(.pt--app) .pn-head:has(> .pn-back)'),
      );
    expect(beside?.slice(1)).toEqual(own?.slice(1));
    const turn = Number(own?.[1]) * 16;
    expect(turn).toBeGreaterThan(320);
    expect(turn).toBeLessThanOrEqual(360);
    expect(turn * 2).toBeGreaterThan(390);
  });

  // "Responsabilidades" takes 8.64 times the height of its letters, as office-css.test.ts measures it.
  test('a title on a line of its own is as large as its longest word allows, and not as small as beside the picture', () => {
    const own = rulesOf(
      ':where(.sh:not(.pt--app) .pn-back ~ .pn-titled:not(:has(> .pk-help))) > .pn-title',
    );
    const letters = (rule: string, width: number, rem: number): number => {
      const [, vw, less] = /min\(1\.75rem, ([\d.]+)vw - ([\d.]+)rem\)/.exec(rule) ?? [];
      return Math.min(1.75 * rem, (Number(vw) * width) / 100 - Number(less) * rem);
    };
    for (const width of [320, 390, 430]) {
      const large = letters(own, width, 32);
      expect(large * 8.64).toBeLessThan(width - 2 * 32);
      expect(large).toBeGreaterThan(letters(rulesOf('.pn-title'), width, 32) * 1.2);
    }
    expect(letters(own, 320, 16)).toBe(28);
  });

  test('the picture keeps to the middle of the line, which larger text makes higher than the picture', () => {
    expect(rulesOf('.pn-head > .sh-me--small')).toContain(
      'inset-block-start: calc((var(--mp-target) - var(--sh-me)) / 2)',
    );
  });
});

// The words of a correction may fill a window (CORRECTION_LONGEST, packages/apply/src/portal/requests.ts): in the middle
// of their height the button that answers them was out of sight while their first line was read.
test.each([
  ['components/lifecycle/data.css', '.lc-row:has(.lc-said) > :is(.lc-due, .lc-does)'],
  ['components/you/you.css', '.yo-row:has(.yo-wrote) > form'],
])(
  'what can be done stands at the head of a row with words somebody wrote, in %s',
  (sheet, row) => {
    const [, rules = ''] = read(`apps/app/src/${sheet}`).split(`${row} {`);
    expect(rules.split('}')[0]).toMatch(/align-self: flex-start;/);
  },
);

describe('the bar of the ticked rows on a phone', () => {
  const BAR = read('apps/app/src/components/panel/pick-bar.css');
  const TICKED = ".pk-hold [data-pick-row] input[type='checkbox']:checked";

  test('has its own height under the last row, at the end of the page and for what the keyboard reaches', () => {
    expect(BAR).toMatch(/html \{\s*--pk-bar: clamp\(/);
    const [, reach = ''] = BAR.split(`html:has(${TICKED}) {`);
    expect(reach.split('}')[0]).toMatch(/scroll-padding-block-end: calc\(var\(--pk-bar\) \+/);
    const [, end = ''] = BAR.split(`.sh:has(${TICKED}) .pn-main {`);
    expect(end.split('}')[0]).toMatch(/padding-block-end:[^;]*var\(--pk-bar\) \+/);
  });

  test('and no list keeps a room of its own for it', () => {
    for (const sheet of [
      'applications/people.css',
      'finance/contributions/contributions.css',
      'people/directory/everyone.css',
    ]) {
      expect(read(`apps/app/src/components/${sheet}`), sheet).not.toContain('scroll-padding');
    }
  });
});
