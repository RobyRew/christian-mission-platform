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
