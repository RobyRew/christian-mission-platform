// docs/slices/P1-06.md, decision 23: a block type the composition has no rule for is drawn where the
// editor put it. Every type of the library is published on `home` here, alone, and must draw something of
// its own; a type added to the library later is in this loop from the day it is added.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';

import { BLOCK_TYPES, type Block } from '@platform/content/blocks';
import { type PublicImage } from '@platform/content/public';

import HomePage from '../src/components/HomePage.astro';

const MARK = 'Quillfeather';

/** A block of the type that passes publication, with `MARK` in a text the page draws. */
function blockOf(type: Block['type']): Block {
  const text = { en: `${MARK} text` };
  switch (type) {
    case 'hero':
      return { key: 'bhero000001', type, headline: text };
    case 'rich_text':
      return { key: 'brich000001', type, body: text };
    case 'facts':
      return { key: 'bfact000001', type, items: [{ label: { en: 'Where' }, value: text }] };
    case 'story':
      return { key: 'bstor000001', type, scenes: [{ words: text }] };
    case 'steps':
      return { key: 'bstep000001', type, items: [{ label: text }, { label: { en: 'Second' } }] };
    case 'numbers':
      return {
        key: 'bnumb000001',
        type,
        items: [
          { value: 12, label: text },
          { value: 3, label: { en: 'Second' } },
          { value: 7, label: { en: 'Third' } },
        ],
      };
    case 'people':
      return { key: 'bpeop000001', type, people: [{ name: `${MARK} Person`, role: text }] };
    case 'questions':
      return {
        key: 'bques000001',
        type,
        items: [{ question: text, answer: { en: 'An answer.' } }],
      };
    case 'donate':
      return { key: 'bdona000001', type, sentence: text };
    case 'call_to_action':
      return {
        key: 'bcall000001',
        type,
        line: text,
        action: { kind: 'link', label: { en: 'Read' }, href: '/about' },
      };
    case 'rule_cards':
      return {
        key: 'brule000001',
        type,
        cards: [{ tone: 'do', title: text, items: [{ key: 'iaaaaaaaaaa', text }] }],
      };
    // docs/slices/P2-15.md: without the site's feeds the block names what fills it, under its heading.
    case 'resources_teaser':
    case 'events_teaser':
    case 'testimonials':
    case 'gallery':
      return { key: 'bteaser0001', type, heading: text };
  }
}

async function draw(block: Block): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(HomePage, {
    props: {
      blocks: [block],
      images: new Map<string, PublicImage>(),
      season: null,
      regions: [],
      locale: 'en',
      acceptLanguage: null,
      links: { signIn: 'https://app.example.test/auth/sign-in' },
      donateButtonId: 'TESTBUTTON0001',
      pagePaths: [],
      organisation: 'Lantern Hollow Fellowship',
      src: (name: string) => `/files/${name}`,
      now: new Date('2027-04-02T03:55:55Z'),
    },
    partial: true,
  });
}

describe('decision 23: every block type of the library is drawn on the home page', () => {
  it.each(BLOCK_TYPES)('draws a published %s block', async (type) => {
    const markup = await draw(blockOf(type));
    expect(markup).toContain(MARK);
  });
});

// Concept C (D-44): a scene's second line and a fact's note are drawn under their words.
describe("a story scene's line and a fact's note", () => {
  it('draws the line under the scene words, with the scene index hidden from screen readers', async () => {
    const markup = await draw({
      key: 'bstor000001',
      type: 'story',
      scenes: [
        { words: { en: 'Teach' }, line: { en: 'Stories that stay.' } },
        { words: { en: 'Play' } },
      ],
    });
    expect(markup.indexOf('Stories that stay.')).toBeGreaterThan(markup.indexOf('Teach'));
    expect(markup).toMatch(/aria-hidden="true"[^>]*>\s*01\s*</);
    expect(markup).toMatch(/aria-hidden="true"[^>]*>\s*02\s*</);
  });

  it("draws a fact's note under its value", async () => {
    const markup = await draw({
      key: 'bfact000001',
      type: 'facts',
      items: [
        {
          label: { en: 'Who' },
          value: { en: 'Teens and adults' },
          note: { en: 'Under 18 with a guardian’s consent' },
        },
      ],
    });
    expect(markup.indexOf('Under 18 with a guardian’s consent')).toBeGreaterThan(
      markup.indexOf('Teens and adults'),
    );
  });
});
