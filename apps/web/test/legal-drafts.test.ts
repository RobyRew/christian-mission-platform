/**
 * The English drafts of the legal texts (docs/slices/P1-07.md, decisions 6 and 14, "The legal texts";
 * acceptance test 13): each `## ` section of `docs/legal/privacy.en.md` and `docs/legal/terms.en.md` is one
 * `rich_text` block an editor pastes, so each parses, passes the normalisation and keeps to the limits; no
 * file holds a variable, an email address, a link to another host or a phone number; every link is a path
 * of the site.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

import { MAX_BLOCKS, RICH_TEXT_MAX } from '@platform/content/limits';
import { parseRichText, type Inline, type RichBlock } from '@platform/content/rich-text';
import { charCount, normaliseText } from '@platform/forms/text';

import { LAUNCH_PAGES } from '../src/navigation.ts';

const DRAFTS = ['privacy.en.md', 'terms.en.md'] as const;

function source(file: string): string {
  return readFileSync(new URL(`../../../docs/legal/${file}`, import.meta.url), 'utf8');
}

/** The sections of a draft: each starts at a line that starts with `## `. */
function sectionsOf(text: string): { before: string; sections: string[] } {
  const parts = text.replace(/\r\n?/g, '\n').split(/^(?=## )/m);
  const first = parts[0] ?? '';
  if (first.startsWith('## ')) return { before: '', sections: parts };
  return { before: first, sections: parts.slice(1) };
}

/** The inlines of a parsed rich text, in order. */
function inlinesOf(blocks: readonly RichBlock[]): Inline[] {
  return blocks.flatMap((block): Inline[] => {
    switch (block.type) {
      case 'paragraph':
        return block.lines.flat();
      case 'heading':
        return block.content;
      case 'list':
        return block.items.flat();
    }
  });
}

/** The parsed section, normalised as an editor's text is; a failure names the section's first line. */
function parsed(section: string): { text: string; blocks: RichBlock[] } {
  const normalised = normaliseText(section, true);
  if (!('text' in normalised))
    throw new Error(`${section.split('\n')[0] ?? ''}: ${normalised.error}`);
  const result = parseRichText(normalised.text);
  if (!('blocks' in result)) {
    throw new Error(`${section.split('\n')[0] ?? ''}: link refused at ${String(result.at)}`);
  }
  return { text: normalised.text, blocks: result.blocks };
}

/** The paths of the site a draft may link to: the home page and the launch pages. */
const SITE_PATHS = new Set(['/', ...LAUNCH_PAGES.map(({ path }) => path)]);

/** A phone number: an international prefix, a long run of digits, or digits grouped as a number is. */
const PHONE = /\+\s?\d|\d{7,}|\b\d{3,4}[\s.-]\d{2,4}[\s.-]\d{3,4}\b|\(\d{2,4}\)\s?\d/;

describe.each(DRAFTS)('test 13: docs/legal/%s', (file) => {
  const text = source(file);
  const { sections } = sectionsOf(text);

  // Text before the first `## ` line is a note to the reviewer, never pasted as a block; the checks of the
  // whole file below still read it.
  test('is made of `## ` sections, more than one and at most MAX_BLOCKS', () => {
    expect(sections.length).toBeGreaterThan(1);
    expect(sections.length).toBeLessThanOrEqual(MAX_BLOCKS);
  });

  test('each section passes normaliseText and parses with parseRichText without an error', () => {
    for (const section of sections) {
      const title = section.split('\n')[0] ?? '';
      const normalised = normaliseText(section, true);
      expect(normalised, title).toHaveProperty('text');
      if (!('text' in normalised)) continue;
      const result = parseRichText(normalised.text);
      expect(result, title).toHaveProperty('blocks');
      if (!('blocks' in result)) continue;
      // The section opens with its heading of level 2, the `## ` line.
      expect(result.blocks[0], title).toMatchObject({ type: 'heading', level: 2 });
      expect(result.blocks.length, title).toBeGreaterThan(1);
    }
  });

  test('each section is at most RICH_TEXT_MAX code points', () => {
    for (const section of sections) {
      const { text: normalised } = parsed(section);
      expect(charCount(normalised), section.split('\n')[0]).toBeLessThanOrEqual(RICH_TEXT_MAX);
    }
  });

  test('holds no variable and no brace', () => {
    expect(text).not.toContain('{');
  });

  test('holds no email address', () => {
    expect(text).not.toContain('@');
  });

  test('holds no `http:` address and no `//` outside an `https:` address', () => {
    expect(text).not.toMatch(/http:/i);
    expect(text.replace(/https:\/\/\S*/g, '')).not.toContain('//');
  });

  test('holds no phone number', () => {
    const found = PHONE.exec(text);
    expect(found?.[0]).toBeUndefined();
  });

  test('links only to paths of the site', () => {
    const links = sections.flatMap((section) =>
      inlinesOf(parsed(section).blocks).filter(
        (inline): inline is Extract<Inline, { type: 'link' }> => inline.type === 'link',
      ),
    );
    for (const { href } of links) {
      expect(href.startsWith('/') && !href.startsWith('//'), href).toBe(true);
      const path = href.replace(/[?#].*$/, '');
      expect(SITE_PATHS.has(path), href).toBe(true);
    }
  });
});
