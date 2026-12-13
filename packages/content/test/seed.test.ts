import { SEED_PAGE_REVISIONS, SEED_PAGES } from '@platform/db/seed/data';
import { describe, expect, test } from 'vitest';

import {
  assetsOf,
  type Block,
  missingTranslations,
  PAGE_KEYS,
  parseBlocks,
  RULE_TONES,
} from '../src/blocks.ts';

// docs/slices/P1-04.md, "The seed" and acceptance test 28; docs/slices/P1-07.md, decision 16 and acceptance
// test 14; docs/slices/P1-09.md, decision 20. The seed's rows live in the database package, which does not
// know this library: here they are read as a publication would read them.

const KEYS: readonly string[] = PAGE_KEYS;
const keyOf = new Map(SEED_PAGES.map((row) => [row.id, row.key]));

const PAGES = SEED_PAGE_REVISIONS.map((row) => [keyOf.get(row.pageId) ?? '', row.blocks] as const);

const SEEDED_KEYS = [
  'about',
  'contact',
  'get-involved',
  'home',
  'mission',
  'privacy',
  'rules',
  'terms',
];

/** The blocks of a seeded page as a publication takes them; a page that fails gives none. */
function published(blocks: unknown): Block[] {
  const parsed = parseBlocks(blocks, 'publish');
  return 'blocks' in parsed ? parsed.blocks : [];
}

/** The blocks of the seeded page `key`, as a publication takes them. */
function pageBlocks(key: string): Block[] {
  const [, blocks] = PAGES.find(([each]) => each === key) ?? ['', []];
  return published(blocks);
}

/** Every text of the blocks, in every language, as one string. */
function textOf(blocks: readonly Block[]): string {
  return JSON.stringify(blocks);
}

describe('the pages of the seed', () => {
  test('are the eight pages with content, each a page of the site with one revision', () => {
    expect(SEED_PAGES.map((row) => row.key).sort()).toEqual(SEEDED_KEYS);
    for (const row of SEED_PAGES) expect(KEYS).toContain(row.key);
    expect(PAGES.map(([key]) => key).sort()).toEqual(SEEDED_KEYS);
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
      // docs/slices/P2-15.md: the blocks the site fills from what is published.
      'testimonials',
      'events_teaser',
      'resources_teaser',
      'gallery',
      'questions',
      'call_to_action',
    ]);
  });

  test('about has a rich text and a people grid whose people are all named Example', () => {
    const parsed = pageBlocks('about');
    expect(parsed.map((block) => block.type)).toEqual(['rich_text', 'people']);
    const names = parsed.flatMap((block) =>
      block.type === 'people' ? block.people.map((person) => person.name) : [],
    );
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name).toMatch(/^\p{Lu}\p{Ll}+ Example$/u);
  });

  test('mission has steps and questions whose texts name the season start and registration close', () => {
    const parsed = pageBlocks('mission');
    expect(parsed.map((block) => block.type)).toEqual(['steps', 'questions']);
    const [steps, questions] = parsed;
    for (const block of [steps, questions]) {
      expect(textOf(block ? [block] : [])).toContain('{season.start}');
      expect(textOf(block ? [block] : [])).toContain('{season.registration_closes}');
    }
  });

  test('rules has a rich text naming the training day and one rule_cards block with a card of each tone', () => {
    const parsed = pageBlocks('rules');
    expect(parsed.map((block) => block.type)).toEqual(['rich_text', 'rule_cards']);
    const [text, cards] = parsed;
    expect(text?.type === 'rich_text' ? text.body.en : '').toContain('{season.training_day}');
    const tones = cards?.type === 'rule_cards' ? cards.cards.map((card) => card.tone) : [];
    expect([...tones].sort()).toEqual([...RULE_TONES].sort());
    const bring =
      cards?.type === 'rule_cards' ? cards.cards.find((card) => card.tone === 'bring') : undefined;
    expect(bring?.items.length).toBeGreaterThan(0);
  });

  test('get-involved has steps, a donate band linking to its other ways to give, and a call to apply', () => {
    const parsed = pageBlocks('get-involved');
    expect(parsed.map((block) => block.type)).toEqual([
      'steps',
      'donate',
      'rich_text',
      'call_to_action',
    ]);
    const [, donate, give, call] = parsed;
    expect(donate?.type === 'donate' ? donate.link?.href : undefined).toBe(
      `/get-involved#${give?.key ?? ''}`,
    );
    expect(call?.type === 'call_to_action' ? call.action : undefined).toEqual({ kind: 'apply' });
  });

  test.each(['privacy', 'terms'])(
    '%s has two rich texts, the first saying in its first line that it is an invented draft, and no variable',
    (key) => {
      const parsed = pageBlocks(key);
      expect(parsed.map((block) => block.type)).toEqual(['rich_text', 'rich_text']);
      const [first] = parsed;
      const line = first?.type === 'rich_text' ? (first.body.en.split('\n')[0] ?? '') : '';
      expect(line).toMatch(/draft/i);
      expect(line).toMatch(/invented/i);
      for (const block of parsed) {
        const texts = block.type === 'rich_text' ? Object.values(block.body) : [];
        for (const text of texts) expect(text).not.toContain('{');
      }
    },
  );

  test('contact has a hero without a picture, a people grid of two people named Example, without pictures, and a rich text', () => {
    const parsed = pageBlocks('contact');
    expect(parsed.map((block) => block.type)).toEqual(['hero', 'people', 'rich_text']);
    // The hero's sentence is the introduction, drawn as the page's lead under its headline.
    const [hero] = parsed;
    expect(hero?.type === 'hero' ? hero.picture : 'not a hero').toBeUndefined();
    expect(hero?.type === 'hero' ? hero.sentence?.en : undefined).toBeTruthy();
    const people = parsed.flatMap((block) => (block.type === 'people' ? block.people : []));
    expect(people).toHaveLength(2);
    for (const person of people) {
      expect(person.name).toMatch(/^\p{Lu}\p{Ll}+ Example$/u);
      expect(person.picture).toBeUndefined();
    }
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

  test('every block has a key of its own across the pages', () => {
    const keys = PAGES.flatMap(([, blocks]) => published(blocks).map((block) => block.key));
    expect(keys.length).toBeGreaterThan(0);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
