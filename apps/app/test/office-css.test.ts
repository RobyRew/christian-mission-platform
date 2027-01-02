// What the sheets of the office hold and no page's markup shows (src/layouts/one.css, src/components; docs/slices/P1-23.md,
// section 3): which of two rows of buttons a width draws, where a list of acts opens, how a title takes the room there is,
// and what stands on one line. What a browser makes of them is in tests/e2e/specs/applications.spec.ts
// and search.spec.ts.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../src/${path}`, import.meta.url)), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  );
/** What stands between the braces of the first rule that opens with `opening` alone, as the sheet writes it. */
function inside(css: string, opening: string): string {
  const start = css.search(
    new RegExp(`^ *${opening.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)} \\{`, 'm'),
  );
  if (start < 0) return '';
  const from = css.indexOf('{', start + opening.length) + 1;
  let depth = 1;
  for (let at = from; at < css.length; at += 1) {
    if (css[at] === '{') depth += 1;
    if (css[at] === '}') depth -= 1;
    if (depth === 0) return css.slice(from, at);
  }
  return css.slice(from);
}
const ONE = read('layouts/one.css');
const PEOPLE = read('components/applications/people.css');

describe('the bar of the ticked people', () => {
  test('has the buttons of a phone on a phone alone, by a selector the look of a button does not outweigh', () => {
    // `.pk-button` sets its own display in a sheet that may come later: one class against one goes by that order.
    expect(inside(PEOPLE, '.ap-foot .ap-hand')).toContain('display: none');
    expect(PEOPLE).not.toMatch(/(?:^|[},])\s*\.ap-hand\s*\{/);
    const phone = inside(PEOPLE, '@media (max-width: 47.999rem)');
    expect(inside(phone, '.ap-foot .ap-hand')).toContain('display: inline-flex');
  });

  test('opens its list of acts over its button from a tablet on', () => {
    const tablet = inside(PEOPLE, '@media (min-width: 48rem) and (max-width: 79.999rem)');
    const over = inside(tablet, '@supports (position-area: block-start span-inline-start)');
    expect(inside(over, '.ap-acts:popover-open')).toContain(
      'position-area: block-start span-inline-start',
    );
  });
});

test('a sheet that is open without a script lifts the page over the bar of a phone, and not over the edge of a desk', () => {
  const cards = read('components/teams/cards.css');
  expect(cards).toMatch(
    /@media \(max-width: 63\.999rem\) \{\s*\.pn-main:has\(\.tm-new\[open\]\) \{[^}]*z-index: 50/,
  );
  expect(cards.split('.pn-main:has(.tm-new[open])')).toHaveLength(2);
});

describe('a title', () => {
  /** What a word of seventeen letters, "Responsabilidades", takes of its own letters' height, as measured. */
  const WORD = 8.64;
  /** A length of the sheet in pixels: `a vw`, `b rem`, and the two together. */
  const size = (rule: string, width: number, rem: number): number => {
    const [, vw, less] = /min\(1\.75rem, ([\d.]+)vw - ([\d.]+)rem\)/.exec(rule) ?? [];
    return Math.min(1.75 * rem, (Number(vw) * width) / 100 - Number(less) * rem);
  };

  test.each([
    [320, 16],
    [320, 32],
    [360, 32],
    [390, 16],
    [390, 32],
    [430, 32],
  ])('keeps a word of seventeen letters whole at %i px with letters from %i px', (width, rem) => {
    // Beside the picture of whoever is signed in: what is left of the window was measured as 86 vw less 2.44 rem.
    const room = 0.86 * width - 2.44 * rem;
    const letters = size(inside(ONE, '.pn-title'), width, rem);
    expect(letters).toBeGreaterThan(20);
    expect(letters * WORD).toBeLessThan(room);
  });

  test('keeps it whole beside the side bar too, whatever the letters begin with', () => {
    const [, side] = /--pn-side: ([\d.]+)rem/.exec(ONE) ?? [];
    const desk = inside(ONE, '@media (min-width: 64rem)');
    const [, pads, parts] =
      /min\(1\.75rem, \(100vw - var\(--pn-side\) - ([\d.]+)rem\) \/ ([\d.]+)\)/.exec(
        inside(desk, '.pn-title'),
      ) ?? [];
    expect(Number(parts)).toBeGreaterThan(WORD);
    const room = 1024 - (Number(side) + Number(pads)) * 32;
    expect((room / Number(parts)) * WORD).toBeLessThan(room);
    // Letters of the usual size are left as they are.
    expect((1024 - (Number(side) + Number(pads)) * 16) / Number(parts)).toBeGreaterThan(28);
  });

  test('breaks a word longer than the page, and is no column as wide as its longest word', () => {
    expect(inside(ONE, '.pn-title')).toContain('overflow-wrap: break-word');
    expect(inside(ONE, '.pn-titled')).toContain('display: flex');
    expect(inside(ONE, '.pn-titled')).not.toContain('min-content');
    expect(inside(ONE, '.pn-titled > .pn-title')).toContain('min-width: 0');
  });

  test('that is only read, over an open record on a phone, is as small as it is hidden', () => {
    // The sheet of the frame makes the line of a title as wide as the page on a small phone, by more weight than this.
    const phone = inside(read('components/panel/record.css'), '@media (max-width: 79.999rem)');
    const hidden = inside(phone, '.pn-main:has(.pk-beside--open) > .pn-head > .pn-titled');
    expect(hidden).toContain('clip-path: inset(50%)');
    expect(hidden).toContain('min-width: 0 !important');
  });
});

test('a name of one long word breaks in the cards of the teams, and in the line that says it is taken', () => {
  const cards = read('components/teams/cards.css');
  for (const line of ['.tm-card-line', '.pn .tm-new-fault a']) {
    expect(inside(cards, line), line).toContain('overflow-wrap: anywhere');
  }
});

test('the search beside the title of All people is no wider than the room beside the side bar', () => {
  const everyone = read('components/people/directory/everyone.css');
  expect(inside(everyone, '.ev-find--title')).toContain('max-width: 100%');
  expect(inside(everyone, '.pn-actions:has(> .ev-find--title)')).toContain('min-width: 0');
});

describe('the search of a phone', () => {
  const phones = [...ONE.matchAll(/@media \(max-width: (?:63|47)\.999rem\) \{[\s\S]*?\n\}/g)]
    .map(([block]) => block)
    .filter((block) => block.includes('.sr-open--small'));

  test('stands beside the picture on every page, and the head keeps the room of both', () => {
    const head = phones.find((block) => block.includes('.pn-head > .sr-open--small {')) ?? '';
    expect(inside(head, '.pn-head:has(> .sr-open--small)')).toContain(
      'padding-inline-end: var(--pn-beside)',
    );
    const search = inside(head, '.pn-head > .sr-open--small');
    expect(search).toContain('position: absolute');
    expect(search).toContain('inset-inline-end: calc(var(--sh-me) + 0.25rem)');
    // No page has a rule of its own for where it stands.
    expect(ONE.match(/\.sr-open--small \{/g)).toHaveLength(2);
  });

  test('leaves the line under it, as wide as the page, to the views and to buttons with words', () => {
    const line = phones.find((block) => block.includes('.sh-views-button')) ?? '';
    expect(line).toContain('.pn-actions .rw-btn--primary:not(.sh-new)');
    expect(line).toContain('width: calc(100% + var(--pn-beside))');
    expect(line).toContain('margin-inline-end: calc(-1 * var(--pn-beside))');
  });
});

test('the names of the columns of Money stand on one line with its title', () => {
  expect(inside(read('components/finance/money.css'), '.mo-teams-head')).toContain(
    'align-items: baseline',
  );
});
