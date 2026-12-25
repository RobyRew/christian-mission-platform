// docs/slices/P1-06.md, decision 23, as docs/slices/P1-22.md, 3.14, changes it: every type of the library is published
// on `home` here, alone. It draws something of its own, or it is one of the types that stand on Get ready or need what
// the site fills them with; a type added to the library later is in this loop from the day it is added.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';

import { BLOCK_TYPES, type Block } from '@platform/content/blocks';
import { type BlockFeeds } from '@platform/content/feeds';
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
    case 'resources_teaser':
    case 'events_teaser':
    case 'testimonials':
    case 'gallery':
      return { key: 'bteaser0001', type, heading: text };
  }
}

const FEEDS: BlockFeeds = {
  testimonials: ['Anneke', 'Bram', 'Corin', 'Dorit'].map((name) => ({
    name,
    quote: `${name} came and stayed.`,
    where: ['Larkspur 2031'],
    photo: null,
  })),
  gallery: Array.from({ length: 8 }, (_, index) => ({
    image: {
      id: `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa${String(index)}`,
      width: 480,
      height: 480,
      variants: [
        { format: 'webp', width: 480, height: 480, name: `tile${String(index)}.webp`, bytes: 9000 },
      ],
    },
    alt: 'A generated shape',
    href: `/gallery/${String(index)}`,
  })),
};

async function draw(block: Block, feeds?: BlockFeeds): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(HomePage, {
    props: {
      blocks: [block],
      feeds,
      images: new Map<string, PublicImage>(),
      season: null,
      regions: [],
      locale: 'en',
      acceptLanguage: null,
      links: { signIn: 'https://app.example.test/auth/sign-in' },
      donateButtonId: 'TESTBUTTON0001',
      organisation: 'Lantern Hollow Fellowship',
      src: (name: string) => `/files/${name}`,
      now: new Date('2027-04-02T03:55:55Z'),
    },
    partial: true,
  });
}

/** The parts of Get ready (`apps/web/src/pages/rules.astro`). */
const ELSEWHERE: readonly Block['type'][] = ['steps', 'resources_teaser', 'events_teaser'];
/** The parts that hold nothing without a voice or a picture of the site. */
const FILLED: readonly Block['type'][] = ['testimonials', 'gallery'];

describe('decision 23: every block type of the library has its place on the home page', () => {
  it.each(BLOCK_TYPES.filter((type) => ![...ELSEWHERE, ...FILLED].includes(type)))(
    'draws a published %s block',
    async (type) => {
      expect(await draw(blockOf(type))).toContain(MARK);
    },
  );

  it.each(ELSEWHERE)('leaves a %s block to Get ready', async (type) => {
    expect(await draw(blockOf(type))).not.toContain(MARK);
  });

  it.each(FILLED)(
    'draws a %s block with what the site has for it, and not without',
    async (type) => {
      expect(await draw(blockOf(type))).not.toContain(MARK);
      const markup = await draw(blockOf(type), FEEDS);
      expect(markup).toContain(MARK);
    },
  );
});

describe('the voices', () => {
  it('are at most three, each with its name and its season, and lead nowhere', async () => {
    const markup = await draw(blockOf('testimonials'), FEEDS);
    expect(markup.match(/<figure/g)).toHaveLength(3);
    for (const name of ['Anneke', 'Bram', 'Corin']) expect(markup).toContain(name);
    expect(markup).not.toContain('Dorit');
    expect(markup).toContain('Larkspur 2031');
  });
});

describe('the pictures', () => {
  it('are at most six, with the way to the gallery', async () => {
    const markup = await draw(blockOf('gallery'), FEEDS);
    expect(markup.match(/<img/g)).toHaveLength(6);
    expect(markup).toContain('href="/gallery"');
  });
});

// Concept C (D-44): a scene's second line and a fact's note are drawn under their words.
describe("a story scene's line and a fact's note", () => {
  it('draws the line under the scene words, with no number over them', async () => {
    const markup = await draw({
      key: 'bstor000001',
      type: 'story',
      scenes: [
        { words: { en: 'Teach' }, line: { en: 'Stories that stay.' } },
        { words: { en: 'Play' } },
      ],
    });
    expect(markup.indexOf('Stories that stay.')).toBeGreaterThan(markup.indexOf('Teach'));
    expect(markup).not.toMatch(/>\s*0[12]\s*</);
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
