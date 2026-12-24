// What the portal's style sheet holds and no page's markup shows (src/layouts/portal.css; docs/portal.md, §2): the
// ground of the upper bar goes with the bar, and the words of the phone's bar have the room their names were measured
// for. A selector the browser drops leaves no trace but the look of the page, so the sheets are read here.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import { LOCALES, translator } from '@platform/i18n';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string) =>
  readFileSync(`${ROOT}${path}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const PORTAL = read('apps/app/src/layouts/portal.css');

/** The lists of selectors in `css` that hold a pseudo-element, which the browser leaves out of them. */
const droppedIn = (css: string) => css.match(/:(?:is|where|not|has)\([^(){}]*::[a-z-]+/g) ?? [];

test('no sheet names a pseudo-element inside :is(), :where(), :not() or :has(), which leave it out', () => {
  const sheets = ['apps/app/src', 'packages/ui/src'].flatMap((folder) =>
    readdirSync(`${ROOT}${folder}`, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.(?:css|astro)$/.test(file))
      .map((file) => `${folder}/${file}`),
  );
  expect(sheets).toContain('apps/app/src/layouts/portal.css');
  expect(sheets.filter((sheet) => droppedIn(read(sheet)).length > 0)).toEqual([]);
  // The control: the rule as it was written while the ground of a bar that was not drawn lay over the window.
  expect(droppedIn('.pt--one :is(.pt-top::before, .pt-top-title) {')).toHaveLength(1);
});

test('without a bar the upper one has no ground, which would take every press on the picture and the bell', () => {
  const rule = /([^{}]*\.pt--one \.pt-top::before[^{}]*)\{([^{}]*)\}/.exec(PORTAL);
  expect(rule?.[2]).toContain('display: none');
});

test('without a bar the line of the picture stands over the page, or its open menu lies under it', () => {
  // The side and the page both have a name for the move between pages, which makes a layer of each: the later one in
  // the document covers the other unless that one is placed higher.
  const shell = read('apps/app/src/layouts/panel.css') + PORTAL;
  expect(shell).toMatch(/view-transition-name: pn-side/);
  expect(shell).toMatch(/view-transition-name: pn-main/);
  const rule = /\.pt--one \.pn-side \{([^{}]*)\}/.exec(PORTAL)?.[1] ?? '';
  expect(rule).toContain('position: relative');
  expect(Number(/z-index: (\d+)/.exec(rule)?.[1])).toBeGreaterThan(0);
});

describe('the words of the phone’s bar', () => {
  /** The first number of `name` in the rules `css` holds for `selector`. */
  const numberOf = (selector: string, name: string) => {
    const rule = PORTAL.split(`\n${selector} {`)[1]?.split('}')[0] ?? '';
    return Number(new RegExp(`${name}: ([\\d.]+)`).exec(rule)?.[1]);
  };
  // Measured in the browser at every width of a phone: a letter of these names takes at most 0.55 em in the weight of
  // the place marked. A longer name asks for another measure, and this test for the number it gives.
  test('have room for the longest name of a place, in each language', () => {
    const most = numberOf('.pt-tabbar', '--pn-tab-word');
    const trip = numberOf(".pt-tabbar:lang(ro):has([href^='/trip'])", '--pn-tab-word');
    for (const locale of LOCALES) {
      const t = translator(locale);
      for (const name of [
        t('portal.page.home'),
        t('portal.tab.team'),
        t('portal.place.money'),
        t('portal.page.resources'),
        t('portal.tab.chat'),
        ...(locale === 'ro' ? [] : [t('portal.place.trip')]),
      ]) {
        expect(name.length * 0.55, `${locale}: ${name}`).toBeLessThanOrEqual(most);
      }
    }
    expect(translator('ro')('portal.place.trip').length * 0.546).toBeLessThanOrEqual(trip);
  });

  test('stand whole beside the Receipt button from 360 px on', () => {
    const from = Number(/@container \(([\d.]+)rem <= width < 19\.5rem\)/.exec(PORTAL)?.[1]);
    // 360 px less the margins of the dock, the gap and the button.
    expect(from).toBeLessThanOrEqual(22.5 - 2 * 0.75 - 0.5 - 4);
    expect(from).toBeGreaterThan(16);
  });
});
