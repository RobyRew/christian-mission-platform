import { describe, expect, test } from 'vitest';

import { parseRichText } from '../src/rich-text.ts';

// docs/slices/P1-04.md, decision 7 and acceptance test 2.

type Parsed = ReturnType<typeof parseRichText>;
type Blocks = Extract<Parsed, { blocks: unknown }>['blocks'];

function blocksOf(source: string): Blocks {
  const result = parseRichText(source);
  if (!('blocks' in result)) throw new Error('the source was refused');
  return result.blocks;
}

interface Node {
  type: string;
  text: string;
  href?: string;
}

/** The inline nodes of the only line of the only paragraph of a source. */
function inlineOf(source: string): Node[] {
  const [block] = blocksOf(source);
  if (block?.type !== 'paragraph') throw new Error('not a paragraph');
  const [line] = block.lines;
  if (line === undefined) throw new Error('no line');
  return line;
}

/** True when the nodes are text alone, and joined they read as the given string. */
function isPlainText(nodes: Node[], expected: string): boolean {
  return (
    nodes.every((node) => node.type === 'text') &&
    nodes.map((node) => node.text).join('') === expected
  );
}

describe('parseRichText: blocks', () => {
  test('gives no blocks for an empty source', () => {
    expect(parseRichText('')).toEqual({ blocks: [] });
  });

  test('gives no blocks for a source of spaces and line breaks', () => {
    expect(parseRichText('  \n\n  ')).toEqual({ blocks: [] });
  });

  test('reads a line starting "## " as a heading of level 2', () => {
    expect(blocksOf('## Title')).toEqual([
      { type: 'heading', level: 2, content: [{ type: 'text', text: 'Title' }] },
    ]);
  });

  test('reads a line starting "### " as a heading of level 3', () => {
    expect(blocksOf('### Title')).toEqual([
      { type: 'heading', level: 3, content: [{ type: 'text', text: 'Title' }] },
    ]);
  });

  test('reads a line of four hashes as a paragraph', () => {
    const [block] = blocksOf('#### Title');
    expect(block?.type).toBe('paragraph');
  });

  test('reads a single hash and a heading with no space as a paragraph', () => {
    expect(blocksOf('# Title')[0]?.type).toBe('paragraph');
    expect(blocksOf('##Title')[0]?.type).toBe('paragraph');
  });

  test('reads a line of text as a paragraph of one line', () => {
    expect(blocksOf('Hello there')).toEqual([
      { type: 'paragraph', lines: [[{ type: 'text', text: 'Hello there' }]] },
    ]);
  });

  test('keeps a single line break inside a paragraph as two lines', () => {
    const [block] = blocksOf('one\ntwo');
    expect(block).toEqual({
      type: 'paragraph',
      lines: [[{ type: 'text', text: 'one' }], [{ type: 'text', text: 'two' }]],
    });
  });

  test('separates paragraphs by a blank line', () => {
    const blocks = blocksOf('one\n\ntwo');
    expect(blocks).toHaveLength(2);
    expect(blocks.map((block) => block.type)).toEqual(['paragraph', 'paragraph']);
  });

  test('reads lines starting "- " as a bullet list', () => {
    expect(blocksOf('- a\n- b')).toEqual([
      {
        type: 'list',
        ordered: false,
        items: [[{ type: 'text', text: 'a' }], [{ type: 'text', text: 'b' }]],
      },
    ]);
  });

  test('reads lines starting "1. " as a numbered list', () => {
    expect(blocksOf('1. a\n2. b')).toEqual([
      {
        type: 'list',
        ordered: true,
        items: [[{ type: 'text', text: 'a' }], [{ type: 'text', text: 'b' }]],
      },
    ]);
  });

  test('takes any number before the dot of a numbered list', () => {
    const [block] = blocksOf('7. a\n42. b\n1. c');
    expect(block).toMatchObject({ type: 'list', ordered: true });
    expect(block?.type === 'list' && block.items).toHaveLength(3);
  });

  test('keeps a list, its neighbouring paragraphs and their order', () => {
    const blocks = blocksOf('Intro\n\n- a\n- b\n\nOutro');
    expect(blocks.map((block) => block.type)).toEqual(['paragraph', 'list', 'paragraph']);
  });

  test('keeps a heading between two paragraphs', () => {
    const blocks = blocksOf('Intro\n\n## Middle\n\nOutro');
    expect(blocks.map((block) => block.type)).toEqual(['paragraph', 'heading', 'paragraph']);
  });

  test('reads "-a" with no space as a paragraph', () => {
    expect(blocksOf('-a')[0]?.type).toBe('paragraph');
  });

  test('reads "1.a" with no space as a paragraph', () => {
    expect(blocksOf('1.a')[0]?.type).toBe('paragraph');
  });
});

describe('parseRichText: inline marks', () => {
  test('reads **strong**', () => {
    expect(inlineOf('**bold**')).toEqual([{ type: 'strong', text: 'bold' }]);
  });

  test('reads _emphasis_', () => {
    expect(inlineOf('_slanted_')).toEqual([{ type: 'emphasis', text: 'slanted' }]);
  });

  test('reads a link to a path of the site', () => {
    expect(inlineOf('[About](/about)')).toEqual([{ type: 'link', text: 'About', href: '/about' }]);
  });

  test('reads a link to an https address, written as URL writes it', () => {
    expect(inlineOf('[Site](https://EXAMPLE.org/a)')).toEqual([
      { type: 'link', text: 'Site', href: 'https://example.org/a' },
    ]);
  });

  test('keeps the text around a mark', () => {
    expect(inlineOf('a **b** c')).toEqual([
      { type: 'text', text: 'a ' },
      { type: 'strong', text: 'b' },
      { type: 'text', text: ' c' },
    ]);
  });

  test('reads several marks of a line in order', () => {
    const nodes = inlineOf('**a** _b_ [c](/d)');
    expect(nodes.filter((node) => node.type !== 'text').map((node) => node.type)).toEqual([
      'strong',
      'emphasis',
      'link',
    ]);
  });

  test('does not nest a mark inside a strong text', () => {
    const nodes = inlineOf('**a _b_ c**');
    expect(nodes.some((node) => node.type === 'emphasis')).toBe(false);
  });

  test('reads marks in a heading as inline', () => {
    const [block] = blocksOf('## A **b**');
    expect(block).toMatchObject({ type: 'heading', level: 2 });
    expect(block?.type === 'heading' && block.content.map((node) => node.type)).toContain('strong');
  });

  test('reads marks in a list item as inline', () => {
    const [block] = blocksOf('- a _b_\n- [c](/d)');
    expect(block?.type === 'list' && block.items[0]?.map((node) => node.type)).toContain(
      'emphasis',
    );
    expect(block?.type === 'list' && block.items[1]?.map((node) => node.type)).toEqual(['link']);
  });
});

describe('parseRichText: a mark without its partner stays as written', () => {
  test.each([
    ['a lone **', 'a ** b'],
    ['a lone _', 'a _ b'],
    ['a lone [', 'a [ b'],
    ['a lone ]', 'a ] b'],
    ['a strong never closed', '**open'],
    ['an emphasis never closed', '_open'],
    ['a link text never closed', '[open(/a)'],
    ['a link with no address part', '[text]'],
    ['a link with an unclosed address', '[text](/a'],
    ['a link with an empty address', '[text]()'],
    ['a link with an empty text', '[](/a)'],
    ['an empty strong', '****'],
    ['an empty emphasis', '__'],
  ])('%s', (_name, source) => {
    expect(isPlainText(inlineOf(source), source)).toBe(true);
  });

  test('reads "<3" as text', () => {
    expect(isPlainText(inlineOf('I <3 you'), 'I <3 you')).toBe(true);
  });
});

describe('parseRichText: refused links', () => {
  test.each([
    ['javascript:', '[x](javascript:alert(1))'],
    ['JavaScript:', '[x](JavaScript:alert(1))'],
    ['spaces around javascript:', '[x]( javascript:alert(1) )'],
    ['http:', '[x](http://example.org)'],
    ['data:', '[x](data:text/html,hi)'],
    ['mailto:', '[x](mailto:a@example.org)'],
    ['tel:', '[x](tel:+40123456789)'],
    ['a protocol-relative address', '[x](//example.org)'],
    ['an address with a user name', '[x](https://user:pass@example.org)'],
  ])('gives a link error for %s', (_name, source) => {
    expect(parseRichText(source)).toEqual({ error: 'link', at: 0 });
  });

  test('names the index of the link after other text', () => {
    expect(parseRichText('ab [x](javascript:1)')).toEqual({ error: 'link', at: 3 });
  });

  test('counts the index in code points, not in UTF-16 units', () => {
    expect(parseRichText('\u{1F600}\u{1F600} [x](javascript:1)')).toEqual({ error: 'link', at: 3 });
  });

  test('counts the index from the start of the whole source', () => {
    expect(parseRichText('ab\n\n[x](javascript:1)')).toEqual({ error: 'link', at: 4 });
  });

  test('refuses a link inside a heading', () => {
    expect(parseRichText('## [x](javascript:1)')).toEqual({ error: 'link', at: 3 });
  });

  test('refuses a link inside a list item', () => {
    expect(parseRichText('- ok\n- [x](javascript:1)')).toEqual({ error: 'link', at: 7 });
  });

  test('gives the index of the first refused link when two are refused', () => {
    expect(parseRichText('[a](javascript:1) [b](tel:1)')).toEqual({ error: 'link', at: 0 });
  });
});

// Added by the lead after the mutation checks of part 1: each rule below could be taken out of the parser
// without a test failing.
describe('parseRichText: what only one rule decides', () => {
  test('an emphasis mark after a letter does not open, even when a closing mark follows', () => {
    expect(isPlainText(inlineOf('a_b_ c'), 'a_b_ c')).toBe(true);
    expect(isPlainText(inlineOf('2_b_ c'), '2_b_ c')).toBe(true);
    expect(isPlainText(inlineOf('é_b_'), 'é_b_')).toBe(true);
  });

  test('an emphasis mark before a letter does not close', () => {
    expect(isPlainText(inlineOf('_a_b'), '_a_b')).toBe(true);
    expect(isPlainText(inlineOf('_a_9'), '_a_9')).toBe(true);
    // The first mark that may close does.
    expect(inlineOf('_a_b_ c')).toEqual([
      { type: 'emphasis', text: 'a_b' },
      { type: 'text', text: ' c' },
    ]);
  });

  test('a numbered item after a list of points starts a list of its own, and the other way round', () => {
    expect(
      blocksOf('- a\n1. b').map((block) => [block.type, 'ordered' in block && block.ordered]),
    ).toEqual([
      ['list', false],
      ['list', true],
    ]);
    expect(blocksOf('1. a\n- b\n- c')).toEqual([
      { type: 'list', ordered: true, items: [[{ type: 'text', text: 'a' }]] },
      {
        type: 'list',
        ordered: false,
        items: [[{ type: 'text', text: 'b' }], [{ type: 'text', text: 'c' }]],
      },
    ]);
  });

  test('a heading ends the paragraph before it, and the lines after it start a new one', () => {
    expect(blocksOf('first\n## Title\nsecond')).toEqual([
      { type: 'paragraph', lines: [[{ type: 'text', text: 'first' }]] },
      { type: 'heading', level: 2, content: [{ type: 'text', text: 'Title' }] },
      { type: 'paragraph', lines: [[{ type: 'text', text: 'second' }]] },
    ]);
  });

  test('a heading ends the list before it', () => {
    expect(blocksOf('- a\n### Title\n- b').map((block) => block.type)).toEqual([
      'list',
      'heading',
      'list',
    ]);
  });

  test('a paragraph ends the list before it and a list the paragraph before it', () => {
    expect(blocksOf('- a\ntext\n- b').map((block) => block.type)).toEqual([
      'list',
      'paragraph',
      'list',
    ]);
  });

  test('the mark of a heading followed by nothing but blanks is text', () => {
    expect(blocksOf('## \nnext')).toEqual([
      {
        type: 'paragraph',
        lines: [[{ type: 'text', text: '## ' }], [{ type: 'text', text: 'next' }]],
      },
    ]);
    expect(blocksOf('###    ').map((block) => block.type)).toEqual(['paragraph']);
  });

  test('the mark of an item followed by nothing but blanks is text', () => {
    expect(blocksOf('- \nnext').map((block) => block.type)).toEqual(['paragraph']);
    expect(blocksOf('1.  ').map((block) => block.type)).toEqual(['paragraph']);
  });
});

// The review's rulings 1 and 24 (docs/slices/P1-04.md, "As built, and after the review"): a text is read in
// time that grows with its length. No fixed milliseconds, which depend on the machine, and no comparison of
// one length with its double, whose margin is a third. Each text of 20 000 characters is measured against
// the same text with its marks ([ ] ( ) * _ # -) replaced by letters, so that both have the same lines and
// the same length and differ only by the marks; each time is the best of five runs after one to warm the
// parser, on the same machine in the same run. With marks, a text costs up to about three and a half times
// its text without them (measured: 0.9 to 3.5); read in time that grows with the square, a text of this
// length costs hundreds of times it. FACTOR, 25, sits between the two: far above what a slower machine or a
// busy one adds to one side of the comparison, far below what a reading that grows with the square costs.
describe('parseRichText: time against length', () => {
  const LENGTH = 20_000;
  const FACTOR = 25;

  /** The shortest time of five runs of the parser over `source`, after one run to warm it. */
  function bestOfFive(source: string): number {
    parseRichText(source);
    let best = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 5; run += 1) {
      const start = performance.now();
      parseRichText(source);
      best = Math.min(best, performance.now() - start);
    }
    return best;
  }

  /** `source` with every mark (`[ ] ( ) * _ # -`) replaced by a letter: the same lines, the same length. */
  const withoutMarks = (source: string): string => source.replace(/[[\]()*_#-]/g, 'a');

  /** `unit` repeated and cut to `LENGTH` characters. */
  const filled = (unit: string): string =>
    unit.repeat(Math.ceil(LENGTH / unit.length)).slice(0, LENGTH);

  const half = LENGTH / 2;
  const TEXTS: readonly (readonly [string, string])[] = [
    ['many [ before one address of blanks', `${'['.repeat(half - 2)}](${' '.repeat(half - 1)})`],
    ['many [ before one ]( that never closes', `${'['.repeat(LENGTH - 2)}](`],
    ['nothing but [', '['.repeat(LENGTH)],
    ['links that open inside the address of the one before', `${filled('[a](').slice(0, -3)}/x)`],
    ['links with a blank address', filled('[a]( )')],
    ['links with a blank label', filled('[ ](/x)')],
    ['strong marks without a partner', filled('**')],
    ['emphasis marks that open and never close', filled(' _a')],
    ['emphasis marks before a character outside the basic plane', filled('_\u{1F600}')],
    ['every mark, each without its partner', filled('**_[**_[')],
    [
      'words and marks of every kind',
      filled('Some **strong** and _soft_ words, a [link](/apply). '),
    ],
    ['one paragraph of ten thousand lines', filled('a\n')],
    ['a list of five thousand items', filled('- a\n')],
    ['lines of blanks', filled(`${' '.repeat(99)}\n`)],
  ];

  test.each(TEXTS)('reads %s within a few times the same text without marks', (_name, source) => {
    const plain = withoutMarks(source);
    expect(source).toHaveLength(LENGTH);
    expect(plain).toHaveLength(LENGTH);
    expect(plain.split('\n')).toHaveLength(source.split('\n').length);
    expect(plain).not.toMatch(/[[\]()*_#-]/);
    expect(bestOfFive(source)).toBeLessThan(FACTOR * bestOfFive(plain));
  });
});
