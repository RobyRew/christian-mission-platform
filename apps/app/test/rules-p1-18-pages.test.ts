// Hardening P1-18 (docs/hardening.md, "the pages moved into the panel"): a table of the panel draws as cards on a phone.
// The inbox and the materials had tables with a width of their own, 64rem; both are lists of rows at every width since
// docs/slices/P1-23.md, section 10, which inbox.render.test.ts and resource-editor.render.test.ts hold. The rule every
// table shares is left. A style sheet is read as text and its media blocks are taken apart, since the test runner draws
// no layout.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

interface Block {
  query: string;
  body: string;
}

/** The `@media` blocks of a style sheet at its top level, and what is left outside them. */
function partsOf(css: string): { media: Block[]; outside: string } {
  const media: Block[] = [];
  let outside = '';
  let index = 0;
  while (index < css.length) {
    const start = css.indexOf('@media', index);
    if (start === -1) {
      outside += css.slice(index);
      break;
    }
    outside += css.slice(index, start);
    const open = css.indexOf('{', start);
    let depth = 1;
    let end = open + 1;
    while (depth > 0 && end < css.length) {
      const char = css[end];
      if (char === '{') depth += 1;
      else if (char === '}') depth -= 1;
      end += 1;
    }
    media.push({
      query: css.slice(start + '@media'.length, open).trim(),
      body: css.slice(open + 1, end - 1),
    });
    index = end;
  }
  return { media, outside: outside.replace(/\/\*[\s\S]*?\*\//g, '') };
}

function sheet(path: string): string {
  return readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
}

describe('the tables of the panel', () => {
  const { media, outside } = partsOf(sheet('../src/layouts/panel.css'));
  /** Whether the block hides the head of a table, and so turns its rows into cards. */
  const hides = (body: string): boolean =>
    [...body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].some(
      ([, selectors = '', rules = '']) =>
        selectors.split(',').some((each) => each.trim() === '.pk-table thead') &&
        /display:\s*none/.test(rules),
    );

  test('turn into cards below 48rem, and at no other width', () => {
    expect(media.filter((block) => hides(block.body)).map((block) => block.query)).toEqual([
      '(max-width: 47.999rem)',
    ]);
  });

  test('keep their head at every other width', () => {
    expect(outside).not.toMatch(/thead\s*\{\s*display:\s*none/);
    for (const block of media.filter((each) => !hides(each.body))) {
      expect(block.body, block.query).not.toMatch(/thead\s*\{\s*display:\s*none/);
    }
  });
});
