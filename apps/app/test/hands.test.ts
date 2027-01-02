// What a finger presses is 44 points high, or it is a link inside a sentence (docs/slices/P1-22.md, 3.15). One rule says
// so for the panel, in the section "Under a finger" of src/layouts/panel.css: the floor of every button, and the room of a
// link that stands alone (`pk-reach`). The links found low by a walk on a phone are named here with the class that gives
// them that room, and the rules of a form's rows beside them. What a browser measures is in tests/e2e/support/reach.ts.
import { readdirSync, readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

const read = (path: string): string =>
  readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
/** The sheet with no comment, so that a word in one is not taken for a rule. */
const rules = (path: string): string => read(path).replace(/\/\*[\s\S]*?\*\//g, '');

/** What stands in the braces that follow `head`. */
function within(css: string, head: string): string {
  const from = css.indexOf(head);
  if (from < 0) return '';
  let depth = 0;
  for (let at = css.indexOf('{', from); at < css.length; at += 1) {
    if (css[at] === '{') depth += 1;
    if (css[at] === '}') depth -= 1;
    if (depth === 0) return css.slice(css.indexOf('{', from) + 1, at);
  }
  return '';
}

const FINGER = '@media (pointer: coarse), (max-width: 47.999rem)';
const panel = rules('layouts/panel.css');

describe('under a finger', () => {
  const finger = panel
    .split(FINGER)
    .slice(1)
    .map((rest) => within(`${FINGER}${rest}`, FINGER))
    .join('\n');

  test('no button is lower than 44 points, whatever its own sheet says for a mouse', () => {
    expect(within(finger, '.pn :is(.pk-button, .se-button)')).toMatch(
      /min-height: var\(--mp-target\) !important;/,
    );
  });

  test('a link that stands alone has the height around its words, and its line keeps its place', () => {
    const reach = within(finger, '.pn .pk-reach');
    expect(reach).toMatch(/--pk-more: max\(0rem, \(var\(--mp-target\) - 1lh\) \/ 2\);/);
    expect(reach).toMatch(/margin-block: calc\(-1 \* var\(--pk-more\)\);/);
    expect(reach).toMatch(/padding-block: var\(--pk-more\);/);
  });

  test('a mouse meets neither: the rules stand in no other place of the sheet', () => {
    expect(panel.match(/\.pk-reach/g)).toHaveLength(finger.match(/\.pk-reach/g)?.length ?? 0);
  });

  test.each([
    ['components/today/Side.astro', 2],
    ['components/today/CampTeams.astro', 1],
    ['components/finance/SeasonMoney.astro', 3],
    ['components/finance/TeamMoneySheet.astro', 3],
    ['components/applications/Answers.astro', 1],
    ['components/trip/ArrivalDay.astro', 1],
    ['pages/people/arrivals.astro', 1],
    ['pages/everyone/[person]/index.astro', 1],
    ['pages/admin/people/[person]/erase.astro', 1],
    ['components/campaigns/ToWhom.astro', 1],
  ])('%s gives it to what stands alone in it', (path, times) => {
    expect(read(path).match(/class="[^"]*\bpk-reach\b[^"]*"/g)).toHaveLength(times);
  });

  test('the name of a row of Today that is a link of its own is no lower', () => {
    const today = within(rules('components/today/office.css'), FINGER);
    expect(within(today, '.of-rows a.pk-person-main')).toMatch(/min-height: var\(--mp-target\);/);
  });

  test('the name of a team on Today keeps its height where the words of its line stand under it', () => {
    // At 320 those words, later in the page, lay over the lower end of the link.
    expect(within(rules('components/portal/today.css'), '\n.pe-title-link {')).toMatch(
      /position: relative;/,
    );
  });

  test('two links close to each other share the rows between them, and neither lies over the other', () => {
    const money = within(rules('components/finance/money.css'), FINGER);
    expect(within(money, '.mo-two li')).toMatch(/min-height: var\(--mp-target\);/);
    const filled = within(money, '.pn :is(.mo-two li, .mo-next) > .pk-reach');
    expect(filled).toMatch(/margin-block: 0;/);
    expect(filled).toMatch(/min-height: var\(--mp-target\);/);
    expect(within(money, '.mo-team')).toMatch(/row-gap: 0;/);
  });
});

describe('the lists of the money', () => {
  const money = rules('components/finance/money.css');

  test('the lines of a list start under one another: its rows share the columns', () => {
    // Each row was a grid of its own, and the width of its sum moved its line.
    expect(within(money, '.pn .mo-two ul {')).toMatch(/grid-template-columns: minmax\(0, 1fr\) /);
    expect(within(money, '\n.mo-two li {')).toMatch(/grid-template-columns: subgrid;/);
    expect(money.match(/\.mo-two li \{[^}]*grid-template-columns: (?!subgrid)/g)).toBeNull();
  });

  test('no list on the columns of a grid reaches past it with a negative margin', () => {
    // Chromium widens the outer columns by it and WebKit does not: the sums of the teams stood short of their head.
    const sheets = (
      readdirSync(new URL('../src', import.meta.url), { recursive: true }) as string[]
    )
      .filter((file) => file.endsWith('.css'))
      .flatMap((file) =>
        [...rules(file).matchAll(/([^{}]+)\{([^{}]*grid-template-columns: subgrid[^{}]*)\}/g)]
          .filter(([, , body = '']) => /margin(?!-block)[^;]*-\d/.test(body))
          .map(([, head = '']) => `${file}: ${head.trim()}`),
      );
    expect(sheets).toEqual([]);
  });

  test('what a team has left stands over what it is of, and on one line where a table has the room', () => {
    // On one line the two took the room of the name, which broke in two on a phone.
    expect(within(money, '\n.mo-team-left {')).toMatch(/flex-flow: column;/);
    const table = within(money, '@container mo (min-width: 36rem)');
    expect(within(table, '.mo-team-left')).toMatch(/flex-flow: wrap;/);
  });

  test('a column of sums of the plan has the room of "11.676,41 USD", or the sums go under the name', () => {
    expect(within(money, '\n.mo-col-sum {')).toMatch(/width: 9rem;/);
    expect(within(money, '\n.mo-plan-table {')).not.toContain('table-layout: fixed');
    const [, below] =
      /@container mo \(max-width: (\d+)rem\) \{\s*\.mo-plan-table thead/.exec(money) ?? [];
    // The field and the two sums take 26.5rem of it: a name keeps 12.
    expect(Number(below)).toBeGreaterThanOrEqual(38.5);
  });
});

describe('a row of a form', () => {
  test('has its label over the field, wherever it stands', () => {
    // By the width of the window a single field of a wide page had its word at one end and itself at the other.
    for (const [condition] of panel.matchAll(/@media[^{]*min-width[^{]*(?=\{)/g))
      for (const part of panel.split(condition).slice(1))
        expect(within(`${condition}${part}`, condition), condition).not.toContain('.pk-frow');
    expect(within(panel, '\n.pk-frow {')).not.toContain('grid-template-columns');
  });

  test('has it beside the field in a group alone, by the room the group has', () => {
    expect(within(panel, '.pk-fgroup-rows {\n  container')).toMatch(/pk-rows \/ inline-size/);
    const wide = within(panel, '@container pk-rows (min-width: 36rem)');
    expect(within(wide, '.pk-fgroup-rows > .pk-frow')).toContain('grid-template-columns:');
  });
});
