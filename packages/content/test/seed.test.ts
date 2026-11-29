import { SEED_PAGE_REVISIONS, SEED_PAGES } from '@platform/db/seed/data';
import { describe, expect, test } from 'vitest';

import {
  assetsOf,
  type Block,
  missingTranslations,
  PAGE_KEYS,
  parseBlocks,
} from '../src/blocks.ts';

// docs/slices/P1-04.md, "The seed" and acceptance test 28. The seed's rows live in the database package,
// which does not know this library: here they are read as a publication would read them.

const KEYS: readonly string[] = PAGE_KEYS;
const keyOf = new Map(SEED_PAGES.map((row) => [row.id, row.key]));

const PAGES = SEED_PAGE_REVISIONS.map((row) => [keyOf.get(row.pageId) ?? '', row.blocks] as const);

/** The blocks of a seeded page as a publication takes them; a page that fails gives none. */
function published(blocks: unknown): Block[] {
  const parsed = parseBlocks(blocks, 'publish');
  return 'blocks' in parsed ? parsed.blocks : [];
}

describe('the pages of the seed', () => {
  test('are home and about, each a page of the site with one revision', () => {
    expect(SEED_PAGES.map((row) => row.key).sort()).toEqual(['about', 'home']);
    for (const row of SEED_PAGES) expect(KEYS).toContain(row.key);
    expect(PAGES.map(([key]) => key).sort()).toEqual(['about', 'home']);
  });

  test.each(PAGES)('%s passes as a publication, with nothing to correct', (_key, blocks) => {
    const parsed = parseBlocks(blocks, 'publish');
    expect(parsed).not.toHaveProperty('errors');
    // The stored blocks are already what the library would store: nothing trimmed, added or dropped.
    expect(parsed).toEqual({ blocks });
  });

  test('home has the blocks the specification names, in their order', () => {
    const [, blocks] = PAGES.find(([key]) => key === 'home') ?? ['', []];
    expect(published(blocks).map((block) => block.type)).toEqual([
      'hero',
      'facts',
      'steps',
      'questions',
      'call_to_action',
    ]);
  });

  test('about has a rich text and a people grid whose people are all named Example', () => {
    const [, blocks] = PAGES.find(([key]) => key === 'about') ?? ['', []];
    const parsed = published(blocks);
    expect(parsed.map((block) => block.type)).toEqual(['rich_text', 'people']);
    const names = parsed.flatMap((block) =>
      block.type === 'people' ? block.people.map((person) => person.name) : [],
    );
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name).toMatch(/^\p{Lu}\p{Ll}+ Example$/u);
  });

  test.each(PAGES)('%s has no picture', (_key, blocks) => {
    expect(assetsOf(published(blocks))).toEqual([]);
    expect(JSON.stringify(blocks)).not.toContain('"asset"');
  });

  test.each(PAGES)(
    '%s has texts in Romanian and in Spanish and texts without them, in each language',
    (_key, blocks) => {
      const parsed = published(blocks);
      const missing = missingTranslations(parsed);
      const text = JSON.stringify(parsed);
      for (const locale of ['ro', 'es'] as const) {
        expect(missing.filter((entry) => entry.locale === locale).length).toBeGreaterThan(0);
        expect(text).toContain(`"${locale}":`);
      }
    },
  );

  test('every block has a key of its own across the two pages', () => {
    const keys = PAGES.flatMap(([, blocks]) => published(blocks).map((block) => block.key));
    expect(keys.length).toBeGreaterThan(0);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
