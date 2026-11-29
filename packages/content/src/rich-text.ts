// The rich text of a page (docs/slices/P1-04.md, decision 7): a fixed syntax kept as its source and parsed
// into elements, never into HTML. Whatever is not in the grammar is text, which the components write
// through Astro's escaping.
//
// The grammar: blocks are separated by a blank line; a line starting `## ` or `### ` is a heading of level
// 2 or 3; consecutive lines starting `- ` make a list, consecutive lines starting a number, a dot and a
// space a numbered list; other consecutive lines make a paragraph, each line break inside it kept. Inline:
// `**strong**`, `_emphasis_` and `[text](address)`, which do not nest; a mark without its partner stays as
// written.
//
// The source given is the one `normaliseText(value, true)` of `@platform/forms/text` returned (line breaks
// as `\n`, no control character, no markup); the caller normalises it and checks its length.

import { charCount } from '@platform/forms/text';
import { safeHref } from './links.ts';

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'strong'; text: string }
  | { type: 'emphasis'; text: string }
  | { type: 'link'; text: string; href: string };

export type RichBlock =
  | { type: 'paragraph'; lines: Inline[][] }
  | { type: 'heading'; level: 2 | 3; content: Inline[] }
  | { type: 'list'; ordered: boolean; items: Inline[][] };

export type RichTextResult = { blocks: RichBlock[] } | { error: 'link'; at: number };

const HEADING = /^(#{2,3}) /;
const BULLET = /^- /;
const ORDERED = /^\d+\. /;
const BLANK = /^\s*$/u;
const WORD_CHAR = /^[\p{L}\p{N}]$/u;

/** One line of the source, and the UTF-16 offset in the source where it starts. */
interface Line {
  text: string;
  start: number;
}

/**
 * What a line is. `content` is the text after the line's mark and `offset` the UTF-16 offset in the source
 * where that text starts. A mark followed by nothing but spaces makes the line a line of text.
 */
type LineKind =
  | { kind: 'blank' }
  | { kind: 'heading'; level: 2 | 3; content: string; offset: number }
  | { kind: 'item'; ordered: boolean; content: string; offset: number }
  | { kind: 'text' };

/** The fault of the inline marks of one text: the UTF-16 offset in the source of a refused link. */
interface Refused {
  refusedAt: number;
}

function linesOf(source: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  for (const text of source.split('\n')) {
    lines.push({ text, start });
    start += text.length + 1;
  }
  return lines;
}

function kindOf(line: Line): LineKind {
  const { text, start } = line;
  if (BLANK.test(text)) return { kind: 'blank' };
  const heading = HEADING.exec(text);
  if (heading !== null) {
    const mark = heading[0];
    const content = text.slice(mark.length);
    if (!BLANK.test(content)) {
      return {
        kind: 'heading',
        level: mark.length === 3 ? 2 : 3,
        content,
        offset: start + mark.length,
      };
    }
    return { kind: 'text' };
  }
  const item = BULLET.exec(text) ?? ORDERED.exec(text);
  if (item !== null) {
    const mark = item[0];
    const content = text.slice(mark.length);
    if (!BLANK.test(content)) {
      return { kind: 'item', ordered: mark !== '- ', content, offset: start + mark.length };
    }
  }
  return { kind: 'text' };
}

/** True when the code point that ends just before `index` is a letter or a digit. */
function wordCharBefore(text: string, index: number): boolean {
  if (index <= 0) return false;
  const unit = text.charCodeAt(index - 1);
  const from = unit >= 0xdc00 && unit <= 0xdfff && index >= 2 ? index - 2 : index - 1;
  return WORD_CHAR.test(text.slice(from, index));
}

/** True when the code point that starts at `index` is a letter or a digit. */
function wordCharAt(text: string, index: number): boolean {
  const code = text.codePointAt(index);
  return code !== undefined && WORD_CHAR.test(String.fromCodePoint(code));
}

/**
 * A search for the next position at or after `from` that `matches` accepts, which remembers its last answer:
 * the parser asks with a `from` that never goes back, so the line is read about once in all, however many
 * marks without a partner it holds.
 */
function finder(length: number, matches: (index: number) => boolean): (from: number) => number {
  let lastFrom = -1;
  let lastFound = -1;
  return (from) => {
    if (lastFrom !== -1 && from >= lastFrom && (lastFound === -1 || lastFound >= from)) {
      return lastFound;
    }
    lastFrom = from;
    lastFound = -1;
    for (let index = from; index < length; index += 1) {
      if (matches(index)) {
        lastFound = index;
        break;
      }
    }
    return lastFound;
  };
}

/**
 * The inline marks of one text: strong, emphasis and links, which do not nest. An emphasis mark opens only
 * where no letter or digit comes before it and closes only where none comes after it, so `snake_case` and
 * an address written as text stay as written. `base` is the UTF-16 offset in the source where `text` starts.
 */
function parseInline(text: string, base: number): { content: Inline[] } | Refused {
  const content: Inline[] = [];
  let plain = '';
  const flush = (): void => {
    if (plain !== '') {
      content.push({ type: 'text', text: plain });
      plain = '';
    }
  };
  const nextStrong = finder(text.length, (index) => text.startsWith('**', index));
  const nextEmphasis = finder(
    text.length,
    (index) => text.charAt(index) === '_' && !wordCharAt(text, index + 1),
  );
  const nextCloseBracket = finder(text.length, (index) => text.charAt(index) === ']');
  const nextCloseParen = finder(text.length, (index) => text.charAt(index) === ')');
  // The `]` whose address was found blank. Every `[` before that `]` reads the same address, so the
  // attempt is not made again: reading the blank address once per `[` took time that grew with the square
  // of the line's length.
  let blankAddressAt = -1;

  let index = 0;
  while (index < text.length) {
    if (text.startsWith('**', index)) {
      const end = nextStrong(index + 2);
      if (end > index + 2) {
        flush();
        content.push({ type: 'strong', text: text.slice(index + 2, end) });
        index = end + 2;
      } else {
        plain += '**';
        index += 2;
      }
      continue;
    }
    const char = text.charAt(index);
    if (char === '_' && !wordCharBefore(text, index)) {
      const end = nextEmphasis(index + 1);
      if (end > index + 1) {
        flush();
        content.push({ type: 'emphasis', text: text.slice(index + 1, end) });
        index = end + 1;
        continue;
      }
    }
    if (char === '[') {
      const close = nextCloseBracket(index + 1);
      if (close !== -1 && close !== blankAddressAt && text.charAt(close + 1) === '(') {
        const end = nextCloseParen(close + 2);
        if (end !== -1) {
          const label = text.slice(index + 1, close);
          const address = text.slice(close + 2, end);
          if (BLANK.test(address)) blankAddressAt = close;
          else if (!BLANK.test(label)) {
            const link = safeHref(address);
            if ('error' in link) return { refusedAt: base + index };
            flush();
            content.push({ type: 'link', text: label, href: link.href });
            index = end + 1;
            continue;
          }
        }
      }
    }
    plain += char;
    index += 1;
  }
  flush();
  return { content };
}

/**
 * Parses a rich text into its blocks. A link whose address `safeHref` refuses gives `{ error: 'link', at }`,
 * `at` the code-point index of its `[` in `source`; a link with a blank text or address stays as written.
 * An empty source gives `{ blocks: [] }`.
 */
export function parseRichText(source: string): RichTextResult {
  const blocks: RichBlock[] = [];
  // The paragraph or the list being read; at most one of them is open at a time.
  const open: {
    paragraph: Inline[][] | null;
    list: { ordered: boolean; items: Inline[][] } | null;
  } = {
    paragraph: null,
    list: null,
  };

  const close = (): void => {
    if (open.paragraph !== null) blocks.push({ type: 'paragraph', lines: open.paragraph });
    if (open.list !== null) {
      blocks.push({ type: 'list', ordered: open.list.ordered, items: open.list.items });
    }
    open.paragraph = null;
    open.list = null;
  };
  const refused = (at: Refused): RichTextResult => ({
    error: 'link',
    at: charCount(source.slice(0, at.refusedAt)),
  });

  for (const line of linesOf(source)) {
    const kind = kindOf(line);
    if (kind.kind === 'blank') {
      close();
      continue;
    }
    if (kind.kind === 'heading') {
      close();
      const parsed = parseInline(kind.content, kind.offset);
      if ('refusedAt' in parsed) return refused(parsed);
      blocks.push({ type: 'heading', level: kind.level, content: parsed.content });
      continue;
    }
    if (kind.kind === 'item') {
      const parsed = parseInline(kind.content, kind.offset);
      if ('refusedAt' in parsed) return refused(parsed);
      let { list } = open;
      if (list?.ordered !== kind.ordered) {
        close();
        list = { ordered: kind.ordered, items: [] };
        open.list = list;
      }
      list.items.push(parsed.content);
      continue;
    }
    const parsed = parseInline(line.text, line.start);
    if ('refusedAt' in parsed) return refused(parsed);
    let { paragraph } = open;
    if (paragraph === null) {
      close();
      paragraph = [];
      open.paragraph = paragraph;
    }
    paragraph.push(parsed.content);
  }
  close();
  return { blocks };
}
