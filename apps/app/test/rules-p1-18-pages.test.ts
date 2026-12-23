// Hardening P1-18 (docs/hardening.md, "the pages moved into the panel"): the inbox table and the resource
// table draw as cards below 1024 px (64rem) and as tables from it. A style sheet is read as text and its
// media blocks are taken apart, since the test runner draws no layout.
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

const TABLES = [
  { name: 'the inbox', css: '../src/components/inbox/inbox.css', scope: '.in-list .pk-table' },
  {
    name: 'the resources',
    css: '../src/components/resource-editor/editor.css',
    scope: '.re-table .pk-table',
  },
] as const;

describe.each(TABLES)('the table of $name', ({ css, scope }) => {
  const { media, outside } = partsOf(sheet(css));
  /** The blocks that turn the table's rows into cards: the head is hidden and the cells stack. */
  const cards = media.filter(
    (block) =>
      block.body.includes(`${scope} thead`) &&
      /thead\s*\{\s*display:\s*none/.test(block.body) &&
      block.body.includes('attr(data-label)'),
  );

  test('turns into cards below 64rem, and at no other width', () => {
    expect(cards.map((block) => block.query)).toEqual(['(width < 64rem)']);
    const [below] = cards;
    expect(below?.body).toMatch(
      new RegExp(`${scope.replace(/[.]/g, '\\.')} tr,[\\s\\S]*?display:\\s*block`),
    );
  });

  test('keeps the head of the table outside any width below that, and outside the media blocks', () => {
    expect(outside).not.toMatch(/thead\s*\{\s*display:\s*none/);
    for (const block of media.filter((each) => !cards.includes(each))) {
      expect(block.body, block.query).not.toMatch(/thead\s*\{\s*display:\s*none/);
    }
  });

  test('leaves the table as a table from 64rem', () => {
    const wide = media.filter((block) => block.query === '(width >= 64rem)');
    expect(wide.length).toBeGreaterThan(0);
    for (const block of wide) expect(block.body).not.toMatch(/display:\s*block/);
  });
});
