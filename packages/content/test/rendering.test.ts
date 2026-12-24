/**
 * The components of the block library drawn through Astro's container API (docs/slices/P1-04.md, decisions 3,
 * 19 and 20, acceptance tests 10 to 14). The markup is read with the small reader below, so no assertion
 * depends on the order of a tag's attributes.
 *
 * "No element or attribute that a component did not write" is checked by comparison: the same blocks are
 * drawn once with plain texts and once with texts holding markup, and the second drawing may hold no
 * element, and no attribute of an element, that the first one does not.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';

import { type Translated } from '@platform/forms/definition';
import { donateForm } from '@platform/core/donate';
import { translator, type Locale } from '@platform/i18n';

import Blocks from '../src/components/Blocks.astro';
import CallToAction from '../src/components/CallToAction.astro';
import DonateBand from '../src/components/DonateBand.astro';
import Facts from '../src/components/Facts.astro';
import Hero from '../src/components/Hero.astro';
import Numbers from '../src/components/Numbers.astro';
import People from '../src/components/People.astro';
import Picture from '../src/components/Picture.astro';
import Questions from '../src/components/Questions.astro';
import RichText from '../src/components/RichText.astro';
import Steps from '../src/components/Steps.astro';
import Story from '../src/components/Story.astro';
import { BLOCK_TYPES, type Block, type BlockType, newBlock, RULE_TONES } from '../src/blocks.ts';
import {
  ALT_MAX,
  ANSWER_MAX,
  BUTTON_LABEL_MAX,
  FACT_LABEL_MAX,
  FACT_VALUE_MAX,
  FACTS_COUNT,
  HEADING_MAX,
  HEADLINE_MAX,
  NAME_MAX,
  NUMBER_LABEL_MAX,
  NUMBER_VALUE_MAX,
  NUMBERS_COUNT,
  PEOPLE_COUNT,
  QUESTION_MAX,
  QUESTIONS_COUNT,
  REGION_MAX,
  RICH_TEXT_MAX,
  ROLE_MAX,
  RULE_CARDS_COUNT,
  RULE_ITEMS_COUNT,
  SCENE_WORDS_MAX,
  SCENES_COUNT,
  SENTENCE_MAX,
  STEP_LABEL_MAX,
  STEP_TEXT_MAX,
  STEPS_COUNT,
} from '../src/limits.ts';
import { type PublicImage } from '../src/public.ts';
import { type Values } from '../src/values.ts';

type Component = Parameters<AstroContainer['renderToString']>[0];

/** The markup a component draws alone, as a fragment, with these props. */
async function render(component: Component, props: Record<string, unknown>): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(component, { props, partial: true });
}

// Every component is imported so that a missing one fails the whole file, not one test.
const IMPORTED = [
  Hero,
  Facts,
  Story,
  Numbers,
  Steps,
  DonateBand,
  Questions,
  CallToAction,
  RichText,
  People,
];

describe('the components', () => {
  it('are all imported', () => {
    for (const component of IMPORTED) expect(component).toBeDefined();
  });
});

/* ---------------------------------------------------------------------------------------------------- */
/* A small reader of the markup                                                                          */
/* ---------------------------------------------------------------------------------------------------- */

interface Element {
  tag: string;
  attributes: Map<string, string>;
}

interface Reading {
  elements: Element[];
  /** The text of the page, a break (NUL) where a tag was, character references turned into characters. */
  text: string;
}

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function unescapeEntities(text: string): string {
  return text.replace(/&(?:#x([0-9a-fA-F]+)|#([0-9]+)|([a-zA-Z]+));/g, (whole, hex, dec, name) => {
    if (typeof hex === 'string') return String.fromCodePoint(Number.parseInt(hex, 16));
    if (typeof dec === 'string') return String.fromCodePoint(Number.parseInt(dec, 10));
    return typeof name === 'string' ? (NAMED[name] ?? whole) : whole;
  });
}

const TAG = /<!--[\s\S]*?-->|<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
const ATTRIBUTE = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function read(markup: string): Reading {
  const elements: Element[] = [];
  for (const match of markup.matchAll(TAG)) {
    const [, closing, tag, rest] = match;
    if (closing === undefined || tag === undefined || closing === '/') continue;
    const attributes = new Map<string, string>();
    for (const attribute of (rest ?? '').matchAll(ATTRIBUTE)) {
      const [, name, double, single, bare] = attribute;
      if (name === undefined) continue;
      attributes.set(name.toLowerCase(), unescapeEntities(double ?? single ?? bare ?? ''));
    }
    elements.push({ tag: tag.toLowerCase(), attributes });
  }
  return { elements, text: unescapeEntities(markup.replace(TAG, '\u0000')) };
}

/** Every piece of text a person could read or hear: the text and the values of the attributes. */
function everything(reading: Reading): string {
  const values = reading.elements.flatMap((element) => [...element.attributes.values()]);
  return [reading.text, ...values].join('\u0000');
}

function all(reading: Reading, tag: string): Element[] {
  return reading.elements.filter((element) => element.tag === tag);
}

/** The shape of a drawing: each element, and each element with each of its attributes. */
function shape(reading: Reading): Set<string> {
  const result = new Set<string>();
  for (const element of reading.elements) {
    result.add(element.tag);
    for (const name of element.attributes.keys()) result.add(`${element.tag}@${name}`);
  }
  return result;
}

/* ---------------------------------------------------------------------------------------------------- */
/* Fixtures                                                                                              */
/* ---------------------------------------------------------------------------------------------------- */

const LOCALES: Locale[] = ['en', 'ro', 'es'];
const ASSET_A = '11111111-1111-4111-8111-111111111111';
const ASSET_B = '22222222-2222-4222-8222-222222222222';
const ASSET_MISSING = '33333333-3333-4333-8333-333333333333';

function image(id: string): PublicImage {
  return {
    id,
    width: 2400,
    height: 1600,
    variants: [
      {
        format: 'avif',
        width: 480,
        height: 320,
        name: `${id.slice(0, 8)}480avif`.padEnd(32, '0') + '.avif',
        bytes: 18000,
      },
      {
        format: 'avif',
        width: 960,
        height: 640,
        name: `${id.slice(0, 8)}960avif`.padEnd(32, '0') + '.avif',
        bytes: 52000,
      },
      {
        format: 'avif',
        width: 1920,
        height: 1280,
        name: `${id.slice(0, 8)}1920av`.padEnd(32, '0') + '.avif',
        bytes: 160000,
      },
      {
        format: 'webp',
        width: 480,
        height: 320,
        name: `${id.slice(0, 8)}480webp`.padEnd(32, '0') + '.webp',
        bytes: 24000,
      },
      {
        format: 'webp',
        width: 960,
        height: 640,
        name: `${id.slice(0, 8)}960webp`.padEnd(32, '0') + '.webp',
        bytes: 70000,
      },
      {
        format: 'webp',
        width: 1920,
        height: 1280,
        name: `${id.slice(0, 8)}1920we`.padEnd(32, '0') + '.webp',
        bytes: 210000,
      },
    ],
  };
}

function imagesMap(): Map<string, PublicImage> {
  return new Map([
    [ASSET_A, image(ASSET_A)],
    [ASSET_B, image(ASSET_B)],
  ]);
}

const src = (name: string): string => `/files/${name}`;

interface Props {
  blocks: Block[];
  locale: Locale;
  images?: Map<string, PublicImage>;
  actions?: unknown;
  values?: Values;
}

async function draw(props: Props): Promise<string> {
  return render(Blocks, { images: imagesMap(), src, ...props });
}

/** The key of the block of this type in the fixtures: `b` and ten characters. */
function keyOf(type: BlockType): string {
  return `b${String(BLOCK_TYPES.indexOf(type)).padStart(10, '0')}`;
}

interface Maker {
  /** A translated text of at most `max` code points. */
  text: (max: number) => Translated;
  /** An untranslated text of at most `max` code points. */
  plain: (max: number) => string;
  /** The source of a rich text, in each language. */
  rich: () => Translated;
}

function picture(make: Maker, asset: string = ASSET_A): { asset: string; alt: Translated } {
  return { asset, alt: make.text(ALT_MAX) };
}

/** The block of this type with every text at its limit and every list at its most. */
function fullBlock(type: BlockType, make: Maker): Block {
  const key = keyOf(type);
  switch (type) {
    case 'hero':
      return {
        key,
        type,
        headline: make.text(HEADLINE_MAX),
        sentence: make.text(SENTENCE_MAX),
        picture: picture(make),
        link: { label: make.text(BUTTON_LABEL_MAX), href: '/about?a=1&b=2' },
      };
    case 'facts':
      return {
        key,
        type,
        heading: make.text(HEADING_MAX),
        items: Array.from({ length: FACTS_COUNT.max }, () => ({
          label: make.text(FACT_LABEL_MAX),
          value: make.text(FACT_VALUE_MAX),
        })),
      };
    case 'story':
      return {
        key,
        type,
        scenes: Array.from({ length: SCENES_COUNT.max }, () => ({
          words: make.text(SCENE_WORDS_MAX),
          picture: picture(make, ASSET_B),
        })),
      };
    case 'numbers':
      return {
        key,
        type,
        heading: make.text(HEADING_MAX),
        items: Array.from({ length: NUMBERS_COUNT.max }, (_, index) => ({
          value: NUMBER_VALUE_MAX - index,
          label: make.text(NUMBER_LABEL_MAX),
        })),
      };
    case 'steps':
      return {
        key,
        type,
        heading: make.text(HEADING_MAX),
        items: Array.from({ length: STEPS_COUNT.max }, () => ({
          label: make.text(STEP_LABEL_MAX),
          text: make.text(STEP_TEXT_MAX),
        })),
      };
    case 'donate':
      return {
        key,
        type,
        sentence: make.text(SENTENCE_MAX),
        link: { label: make.text(BUTTON_LABEL_MAX), href: 'https://example.org/give?a=1&b=2' },
      };
    case 'questions':
      return {
        key,
        type,
        heading: make.text(HEADING_MAX),
        items: Array.from({ length: QUESTIONS_COUNT.max }, () => ({
          question: make.text(QUESTION_MAX),
          answer: make.text(ANSWER_MAX),
        })),
      };
    case 'call_to_action':
      return {
        key,
        type,
        line: make.text(HEADING_MAX),
        action: { kind: 'link', label: make.text(BUTTON_LABEL_MAX), href: '/get-involved' },
      };
    case 'rich_text':
      return { key, type, body: make.rich() };
    case 'people':
      return {
        key,
        type,
        heading: make.text(HEADING_MAX),
        people: Array.from({ length: PEOPLE_COUNT.max }, (_, index) => ({
          name: make.plain(NAME_MAX),
          role: make.text(ROLE_MAX),
          region: make.text(REGION_MAX),
          ...(index % 2 === 0 ? { picture: picture(make) } : {}),
        })),
      };
    case 'rule_cards':
      // P1-07's block (docs/slices/P1-07.md, decision 9): every card and item at its most, the tones in turn.
      return {
        key,
        type,
        heading: make.text(HEADING_MAX),
        cards: Array.from({ length: RULE_CARDS_COUNT.max }, (_, card) => ({
          tone: RULE_TONES[card % RULE_TONES.length] ?? 'note',
          title: make.text(HEADING_MAX),
          items: Array.from({ length: RULE_ITEMS_COUNT.max }, (_, item) => ({
            key: `i${String(card).padStart(2, '0')}${String(item).padStart(8, '0')}`,
            text: make.text(SENTENCE_MAX),
          })),
        })),
      };
    // docs/slices/P2-15.md: the blocks the site fills hold their heading alone.
    case 'resources_teaser':
    case 'events_teaser':
    case 'testimonials':
    case 'gallery':
      return { key, type, heading: make.text(HEADING_MAX) };
  }
}

/* The texts of the attack: markup, a quote, an ampersand and a variable. */
const FULL_ATTACK = '<b>x</b> "q" & {season.start}';
const SHORT_ATTACK = '<b>"&{a.b}';

/*
 * The values of the two variables of the attack (docs/slices/P1-01.md, ruling 21): each holds markup,
 * quotes, an ampersand and the other variable in braces, so a value resolved a second time, or written as
 * markup, shows on the page. A brace in the page comes from a value only, as the typed ones resolve.
 */
const SEASON_START_VALUE = '<u>S</u> "s" & {a.b}';
const A_B_VALUE = "<u>A</u> 'a' & {season.start}";
const VALUES: Values = new Map([
  ['season.start', SEASON_START_VALUE],
  ['a.b', A_B_VALUE],
]);

/** How many times `part` stands in `text`, without overlap. */
function occurrences(text: string, part: string): number {
  return text.split(part).length - 1;
}

/**
 * The texts `make` gave, in English (every language holds the same text), so that a test can count the
 * variables typed in a block: the translated and rich texts, which resolve, and apart the untranslated
 * ones (a person's name), which are drawn as written.
 */
function recording(make: Maker): { maker: Maker; typed: () => string; written: () => string } {
  const texts: string[] = [];
  const plains: string[] = [];
  const maker: Maker = {
    text: (max) => {
      const value = make.text(max);
      texts.push(value.en);
      return value;
    },
    plain: (max) => {
      const value = make.plain(max);
      plains.push(value);
      return value;
    },
    rich: () => {
      const value = make.rich();
      texts.push(value.en);
      return value;
    },
  };
  return { maker, typed: () => texts.join('\u0000'), written: () => plains.join('\u0000') };
}

function pad(start: string, max: number): string {
  const characters = Array.from(start);
  while (characters.length < max) characters.push('x');
  return characters.slice(0, max).join('');
}

function attackText(max: number): string {
  return pad(max >= Array.from(FULL_ATTACK).length ? FULL_ATTACK : SHORT_ATTACK, max);
}

function plainText(max: number): string {
  return pad('plain', max);
}

/** A rich text source of about `size` code points; `mark` stands where the attack goes. */
function richSource(mark: string, size: number): string {
  const unit = [
    `## Heading ${mark}`,
    `### Smaller ${mark} & "q"`,
    `A paragraph ${mark} with **strong ${mark}** and _emphasis ${mark}_ and [a link ${mark}](https://example.org/a?b=1&c=2).\nA second line ${mark} {season.start}`,
    `- first ${mark}\n- second **${mark}**`,
    `1. one ${mark}\n2. two _${mark}_`,
  ].join('\n\n');
  const parts: string[] = [];
  let length = 0;
  while (length + Array.from(unit).length + 2 <= size) {
    parts.push(unit);
    length += Array.from(unit).length + 2;
  }
  return parts.join('\n\n');
}

const ATTACK: Maker = {
  text: (max) => {
    const value = attackText(max);
    return { en: value, ro: value, es: value };
  },
  plain: attackText,
  rich: () => {
    const value = richSource('<b>"&{season.start}', RICH_TEXT_MAX);
    return { en: value, ro: value, es: value };
  },
};

const PLAIN: Maker = {
  text: (max) => {
    const value = plainText(max);
    return { en: value, ro: value, es: value };
  },
  plain: plainText,
  rich: () => {
    const value = richSource('plain', RICH_TEXT_MAX);
    return { en: value, ro: value, es: value };
  },
};

/** Fails when the markup holds a style attribute or an attribute starting with `on`. */
function expectNoStyleOrHandler(reading: Reading): void {
  for (const element of reading.elements) {
    for (const name of element.attributes.keys()) {
      expect(name, `an attribute of <${element.tag}>`).not.toBe('style');
      expect(name.startsWith('on'), `the attribute "${name}" of <${element.tag}>`).toBe(false);
    }
  }
}

const FORBIDDEN_TAGS = ['b', 'u', 'script', 'iframe', 'object', 'embed', 'form', 'input', 'base'];

/* ---------------------------------------------------------------------------------------------------- */
/* Test 10: the language of each text                                                                    */
/* ---------------------------------------------------------------------------------------------------- */

interface Tokens {
  maker: Maker;
  /** Every token given to a translated text, by number. */
  numbers: number[];
  plainTokens: string[];
}

/** Texts that name their language and their number: `en~3~`, `ro~3~`, `es~3~`. */
function tokenMaker(languages: readonly ('en' | 'ro' | 'es')[]): Tokens {
  const result: Tokens = { maker: undefined as unknown as Maker, numbers: [], plainTokens: [] };
  let next = 0;
  const translated = (): Translated => {
    next += 1;
    result.numbers.push(next);
    const value: Translated = { en: `en~${next}~` };
    if (languages.includes('ro')) value.ro = `ro~${next}~`;
    if (languages.includes('es')) value.es = `es~${next}~`;
    return value;
  };
  result.maker = {
    text: () => translated(),
    plain: () => {
      next += 1;
      const token = `name~${next}~`;
      result.plainTokens.push(token);
      return token;
    },
    rich: () => {
      const value = translated();
      const body = (language: 'en' | 'ro' | 'es'): string | undefined => {
        const token = value[language];
        if (token === undefined) return undefined;
        return `## Heading ${token}\n\nA paragraph ${token}.`;
      };
      const rich: Translated = { en: body('en') ?? '' };
      const ro = body('ro');
      const es = body('es');
      if (ro !== undefined) rich.ro = ro;
      if (es !== undefined) rich.es = es;
      return rich;
    },
  };
  return result;
}

describe('the language of the texts of each block', () => {
  for (const type of BLOCK_TYPES) {
    for (const locale of LOCALES) {
      it(`${type} in ${locale} shows the ${locale} text of every field and no other language`, async () => {
        const tokens = tokenMaker(['en', 'ro', 'es']);
        const markup = await draw({ blocks: [fullBlock(type, tokens.maker)], locale });
        const page = everything(read(markup));
        for (const number of tokens.numbers) {
          expect(page).toContain(`${locale}~${number}~`);
          for (const other of LOCALES) {
            if (other !== locale) expect(page).not.toContain(`${other}~${number}~`);
          }
        }
        for (const token of tokens.plainTokens) expect(page).toContain(token);
      });
    }

    for (const locale of ['ro', 'es'] as const) {
      it(`${type} in ${locale} shows the English text of a field with no ${locale} text`, async () => {
        const tokens = tokenMaker(['en', locale === 'ro' ? 'es' : 'ro']);
        const markup = await draw({ blocks: [fullBlock(type, tokens.maker)], locale });
        const page = everything(read(markup));
        const other = locale === 'ro' ? 'es' : 'ro';
        for (const number of tokens.numbers) {
          expect(page).toContain(`en~${number}~`);
          expect(page).not.toContain(`${locale}~${number}~`);
          expect(page).not.toContain(`${other}~${number}~`);
        }
      });
    }
  }
});

/* ---------------------------------------------------------------------------------------------------- */
/* Test 11: text written as it is, nothing written that a component did not write                       */
/* ---------------------------------------------------------------------------------------------------- */

describe('texts holding markup, quotes, ampersands and variables', () => {
  for (const type of BLOCK_TYPES) {
    for (const locale of ['en', 'ro'] as const) {
      it(`${type} in ${locale} writes the text as it was typed, escaped`, async () => {
        const typed = recording(ATTACK);
        const block = fullBlock(type, typed.maker);
        const markup = await draw({ blocks: [block], locale, values: VALUES });
        const page = everything(read(markup));
        expect(page).toContain('<b>');
        // A less-than sign inside a quoted attribute value is not markup, so only the rest is searched.
        expect(markup.replace(/"[^"]*"/g, '""')).not.toContain('<b>');
        expect(markup.replace(/"[^"]*"/g, '""')).not.toContain('<u>');
        expect(markup).toContain('&lt;b&gt;');
        expect(markup).toContain('&lt;u&gt;');

        // Each value is written once for each variable typed, as it is: the braces it holds stay as text.
        const starts = occurrences(typed.typed(), '{season.start}');
        const abs = occurrences(typed.typed(), '{a.b}');
        expect(starts + abs).toBeGreaterThan(0);
        expect(occurrences(page, SEASON_START_VALUE)).toBe(starts);
        expect(occurrences(page, A_B_VALUE)).toBe(abs);
        expect(occurrences(page, '{a.b}')).toBe(starts + occurrences(typed.written(), '{a.b}'));
        expect(occurrences(page, '{season.start}')).toBe(
          abs + occurrences(typed.written(), '{season.start}'),
        );
      });

      it(`${type} in ${locale} writes no element or attribute that its plain drawing lacks`, async () => {
        const plain = shape(
          read(await draw({ blocks: [fullBlock(type, PLAIN)], locale, values: VALUES })),
        );
        const attacked = read(
          await draw({ blocks: [fullBlock(type, ATTACK)], locale, values: VALUES }),
        );
        for (const item of shape(attacked)) {
          expect(plain.has(item), `"${item}" appears only when the texts hold markup`).toBe(true);
        }
        for (const tag of FORBIDDEN_TAGS) {
          expect(attacked.elements.some((element) => element.tag === tag)).toBe(false);
        }
      });

      it(`${type} in ${locale} writes no style attribute and no attribute starting with on`, async () => {
        expectNoStyleOrHandler(
          read(await draw({ blocks: [fullBlock(type, ATTACK)], locale, values: VALUES })),
        );
        expectNoStyleOrHandler(
          read(await draw({ blocks: [fullBlock(type, PLAIN)], locale, values: VALUES })),
        );
      });
    }
  }

  it('a whole page of every block type at its limits writes no element or attribute of its own making', async () => {
    const page = (make: Maker): Block[] => BLOCK_TYPES.map((type) => fullBlock(type, make));
    const plain = shape(read(await draw({ blocks: page(PLAIN), locale: 'en', values: VALUES })));
    const attacked = read(await draw({ blocks: page(ATTACK), locale: 'en', values: VALUES }));
    for (const item of shape(attacked)) {
      expect(plain.has(item), `"${item}" appears only when the texts hold markup`).toBe(true);
    }
    expectNoStyleOrHandler(attacked);
  });

  it('the full attack text reaches the page in a field with room for it', async () => {
    const markup = await draw({
      blocks: [fullBlock('hero', ATTACK)],
      locale: 'en',
      values: VALUES,
    });
    // The headline as typed, its one variable replaced by its value, once, and nothing in the value resolved.
    const typed = pad(FULL_ATTACK, HEADLINE_MAX);
    expect(typed).toContain('{season.start}');
    expect(read(markup).text).toContain(typed.replace('{season.start}', SEASON_START_VALUE));
  });

  it('a quote in alternative text does not end the attribute', async () => {
    const block = {
      ...newBlock('hero', keyOf('hero')),
      headline: { en: 'Headline' },
      picture: { asset: ASSET_A, alt: { en: 'a "quoted" <b>word</b> & more' } },
    } as Block;
    const reading = read(await draw({ blocks: [block], locale: 'en' }));
    const alts = all(reading, 'img').map((element) => element.attributes.get('alt'));
    expect(alts).toEqual(['a "quoted" <b>word</b> & more']);
    expectNoStyleOrHandler(reading);
  });

  it('a block with the key of an element id gives that id to its section only', async () => {
    const markup = await draw({ blocks: [fullBlock('facts', PLAIN)], locale: 'en' });
    const ids = read(markup).elements.filter(
      (element) => element.attributes.get('id') === keyOf('facts'),
    );
    expect(ids).toHaveLength(1);
  });

  it('every block gets an id from its key', async () => {
    const blocks = BLOCK_TYPES.map((type) => fullBlock(type, PLAIN));
    const reading = read(await draw({ blocks, locale: 'en', values: VALUES }));
    const ids = new Set(reading.elements.map((element) => element.attributes.get('id')));
    for (const type of BLOCK_TYPES) {
      expect(ids.has(keyOf(type)), `the id of the ${type} block`).toBe(true);
    }
  });

  it('the blocks come in the order given', async () => {
    const blocks = BLOCK_TYPES.map((type) => fullBlock(type, PLAIN));
    const reading = read(await draw({ blocks, locale: 'en', values: VALUES }));
    const positions = BLOCK_TYPES.map((type) =>
      reading.elements.findIndex((element) => element.attributes.get('id') === keyOf(type)),
    );
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(positions.every((position) => position >= 0)).toBe(true);
  });

  it('without values, leaves out a block whose required text holds a variable', async () => {
    const block = { ...newBlock('hero', keyOf('hero')), headline: { en: 'Starts {season.start}' } };
    const idOf = (markup: string): (string | undefined)[] =>
      read(markup).elements.map((element) => element.attributes.get('id'));

    const without = await draw({ blocks: [block], locale: 'en' });
    expect(idOf(without)).not.toContain(keyOf('hero'));
    expect(without).not.toContain('Starts');

    // The same block with its value is drawn, so the variable alone left it out.
    const given = await draw({ blocks: [block], locale: 'en', values: VALUES });
    expect(idOf(given)).toContain(keyOf('hero'));
  });
});

/* ---------------------------------------------------------------------------------------------------- */
/* Test 12: rich text                                                                                    */
/* ---------------------------------------------------------------------------------------------------- */

const RICH_ELEMENTS = new Set(['h2', 'h3', 'p', 'br', 'ul', 'ol', 'li', 'strong', 'em', 'a']);

function richBlock(source: string): Block {
  return { key: keyOf('rich_text'), type: 'rich_text', body: { en: source } };
}

/** The elements of the drawing that sit inside the block's own wrapper, wherever it is. */
function richElements(markup: string): Element[] {
  return read(markup).elements.filter((element) => RICH_ELEMENTS.has(element.tag));
}

describe('rich text', () => {
  const SOURCE = [
    '## Second level',
    '### Third level',
    'A paragraph with **strong**, _emphasis_ and [a link](https://example.org/a?b=1&c=2).\nA kept line break.',
    '- bullet one\n- bullet two',
    '1. number one\n2. number two',
    'A site link: [about](/about?lang=ro).',
  ].join('\n\n');

  it('writes a heading of level 2 for a line starting with two hashes', async () => {
    const reading = read(await draw({ blocks: [richBlock(SOURCE)], locale: 'en' }));
    expect(all(reading, 'h2')).toHaveLength(1);
  });

  it('writes a heading of level 3 for a line starting with three hashes', async () => {
    const reading = read(await draw({ blocks: [richBlock(SOURCE)], locale: 'en' }));
    expect(all(reading, 'h3')).toHaveLength(1);
  });

  it('writes a paragraph, with br for a line break inside it', async () => {
    const reading = read(await draw({ blocks: [richBlock(SOURCE)], locale: 'en' }));
    expect(all(reading, 'p').length).toBeGreaterThanOrEqual(2);
    expect(all(reading, 'br')).toHaveLength(1);
  });

  it('writes a bulleted list as ul with li', async () => {
    const reading = read(await draw({ blocks: [richBlock(SOURCE)], locale: 'en' }));
    expect(all(reading, 'ul')).toHaveLength(1);
    expect(all(reading, 'li')).toHaveLength(4);
  });

  it('writes a numbered list as ol', async () => {
    const reading = read(await draw({ blocks: [richBlock(SOURCE)], locale: 'en' }));
    expect(all(reading, 'ol')).toHaveLength(1);
  });

  it('writes strong and em for the two marks', async () => {
    const reading = read(await draw({ blocks: [richBlock(SOURCE)], locale: 'en' }));
    expect(all(reading, 'strong')).toHaveLength(1);
    expect(all(reading, 'em')).toHaveLength(1);
  });

  it('writes a link with its href', async () => {
    const reading = read(await draw({ blocks: [richBlock(SOURCE)], locale: 'en' }));
    const hrefs = all(reading, 'a').map((element) => element.attributes.get('href'));
    expect(hrefs).toEqual(['https://example.org/a?b=1&c=2', '/about?lang=ro']);
  });

  it('writes a link with no target', async () => {
    const reading = read(await draw({ blocks: [richBlock(SOURCE)], locale: 'en' }));
    for (const link of all(reading, 'a')) {
      expect(link.attributes.has('target')).toBe(false);
    }
  });

  it('writes only the listed elements for the rich text, among the elements of a block', async () => {
    const plainShell = shape(
      read(await draw({ blocks: [richBlock('Just words.')], locale: 'en' })),
    );
    const reading = read(await draw({ blocks: [richBlock(SOURCE)], locale: 'en' }));
    for (const element of reading.elements) {
      expect(
        RICH_ELEMENTS.has(element.tag) || plainShell.has(element.tag),
        `<${element.tag}> is neither a listed element nor part of the block's own wrapper`,
      ).toBe(true);
    }
  });

  it('writes no attribute but href on a link and none on the other listed elements', async () => {
    const elements = richElements(await draw({ blocks: [richBlock(SOURCE)], locale: 'en' }));
    const plainShell = read(await draw({ blocks: [richBlock('Just words.')], locale: 'en' }));
    const wrapperAttributes = new Set(
      plainShell.elements.flatMap((element) => [...element.attributes.keys()]),
    );
    for (const element of elements) {
      for (const name of element.attributes.keys()) {
        if (element.tag === 'a' && name === 'href') continue;
        expect(
          wrapperAttributes.has(name),
          `<${element.tag}> carries "${name}", which the block's own wrapper does not use`,
        ).toBe(true);
      }
    }
  });

  it('writes markup inside the source as text', async () => {
    const source = '<b>bold</b> and <script>alert(1)</script> and <a href="x" onclick="y">z</a>';
    const reading = read(await draw({ blocks: [richBlock(source)], locale: 'en' }));
    expect(reading.text).toContain(source);
    expect(all(reading, 'script')).toHaveLength(0);
    expect(all(reading, 'b')).toHaveLength(0);
    expect(all(reading, 'a')).toHaveLength(0);
  });

  it('writes markup inside a mark and a link text as text', async () => {
    const reading = read(
      await draw({
        blocks: [richBlock('**<b>x</b>** _<i>y</i>_ [<u>z</u>](https://example.org/)')],
        locale: 'en',
      }),
    );
    expect(reading.text).toContain('<b>x</b>');
    expect(reading.text).toContain('<i>y</i>');
    expect(reading.text).toContain('<u>z</u>');
    expect(all(reading, 'u')).toHaveLength(0);
    expect(all(reading, 'i')).toHaveLength(0);
  });

  it('keeps a lone mark as written', async () => {
    const reading = read(await draw({ blocks: [richBlock('a ** b _ c [ d')], locale: 'en' }));
    expect(reading.text).toContain('a ** b _ c [ d');
    expect(all(reading, 'strong')).toHaveLength(0);
    expect(all(reading, 'em')).toHaveLength(0);
  });

  // The review's ruling 7 (docs/slices/P1-04.md, "As built, and after the review"): a loop over the links
  // passed with no link drawn. The link is drawn once, with the address as URL writes it (the quotes
  // encoded) as the value of its one attribute, and the markup holds the ampersand as a reference.
  it('writes the link address as an attribute value, escaped', async () => {
    const markup = await draw({
      blocks: [richBlock('[x](https://example.org/a?b=1&c="2")')],
      locale: 'en',
    });
    const reading = read(markup);
    const links = all(reading, 'a');
    expect(links).toHaveLength(1);
    expect([...(links[0]?.attributes.keys() ?? [])]).toEqual(['href']);
    expect(links[0]?.attributes.get('href')).toBe('https://example.org/a?b=1&c=%222%22');
    expect(markup).toContain('href="https://example.org/a?b=1&amp;c=%222%22"');
    expect(markup).not.toContain('"2"');
    expectNoStyleOrHandler(reading);
  });

  it('draws the rich text of the language of the page', async () => {
    const block: Block = {
      key: keyOf('rich_text'),
      type: 'rich_text',
      body: { en: 'English words', ro: 'Cuvinte romanesti', es: 'Palabras en espanol' },
    };
    const ro = read(await draw({ blocks: [block], locale: 'ro' })).text;
    expect(ro).toContain('Cuvinte romanesti');
    expect(ro).not.toContain('English words');
    expect(ro).not.toContain('Palabras');
  });
});

/* ---------------------------------------------------------------------------------------------------- */
/* Test 13: pictures                                                                                     */
/* ---------------------------------------------------------------------------------------------------- */

describe('Picture', () => {
  const photo = image(ASSET_A);
  const SIZES = '(min-width: 48rem) 50vw, 100vw';

  async function drawPicture(extra: Record<string, unknown> = {}): Promise<Reading> {
    return read(
      await render(Picture, { image: photo, alt: 'A view', sizes: SIZES, src, ...extra }),
    );
  }

  function sourceOf(reading: Reading, type: string): Element {
    const found = all(reading, 'source').find((element) => element.attributes.get('type') === type);
    if (found === undefined) throw new Error(`no source of type ${type}`);
    return found;
  }

  function candidates(element: Element): string[] {
    return (element.attributes.get('srcset') ?? '').split(',').map((item) => item.trim());
  }

  it('writes a picture element', async () => {
    expect(all(await drawPicture(), 'picture')).toHaveLength(1);
  });

  it('writes one source of type image/avif', async () => {
    const reading = await drawPicture();
    expect(
      all(reading, 'source').filter((element) => element.attributes.get('type') === 'image/avif'),
    ).toHaveLength(1);
  });

  it('writes one source of type image/webp', async () => {
    const reading = await drawPicture();
    expect(
      all(reading, 'source').filter((element) => element.attributes.get('type') === 'image/webp'),
    ).toHaveLength(1);
  });

  it('writes the AVIF source before the WebP one', async () => {
    const types = all(await drawPicture(), 'source').map((element) =>
      element.attributes.get('type'),
    );
    expect(types.indexOf('image/avif')).toBeLessThan(types.indexOf('image/webp'));
  });

  for (const format of ['avif', 'webp'] as const) {
    for (const variant of image(ASSET_A).variants.filter((item) => item.format === format)) {
      it(`names the ${format} copy ${variant.width} pixels wide in its srcset, with its address`, async () => {
        const element = sourceOf(await drawPicture(), `image/${format}`);
        expect(candidates(element)).toContain(`${src(variant.name)} ${variant.width}w`);
      });
    }

    it(`lists only ${format} copies in the ${format} source`, async () => {
      const element = sourceOf(await drawPicture(), `image/${format}`);
      expect(candidates(element)).toHaveLength(3);
      for (const candidate of candidates(element)) expect(candidate).toContain(`.${format}`);
    });
  }

  it('gives each source the sizes it was given', async () => {
    const reading = await drawPicture();
    expect(sourceOf(reading, 'image/avif').attributes.get('sizes')).toBe(SIZES);
    expect(sourceOf(reading, 'image/webp').attributes.get('sizes')).toBe(SIZES);
  });

  it('writes the width of the source on the img', async () => {
    const [img] = all(await drawPicture(), 'img');
    expect(img?.attributes.get('width')).toBe('2400');
  });

  it('writes the height of the source on the img', async () => {
    const [img] = all(await drawPicture(), 'img');
    expect(img?.attributes.get('height')).toBe('1600');
  });

  it('writes the alternative text on the img', async () => {
    const [img] = all(await drawPicture(), 'img');
    expect(img?.attributes.get('alt')).toBe('A view');
  });

  it('writes an empty alt for an empty alternative text', async () => {
    const [img] = all(await drawPicture({ alt: '' }), 'img');
    expect(img?.attributes.get('alt')).toBe('');
  });

  it('gives the img a src that is a copy of the picture', async () => {
    const [img] = all(await drawPicture(), 'img');
    const names = photo.variants.map((variant) => src(variant.name));
    expect(names).toContain(img?.attributes.get('src'));
  });

  it('writes loading lazy', async () => {
    const [img] = all(await drawPicture(), 'img');
    expect(img?.attributes.get('loading')).toBe('lazy');
  });

  it('writes decoding async', async () => {
    const [img] = all(await drawPicture(), 'img');
    expect(img?.attributes.get('decoding')).toBe('async');
  });

  it('writes no fetchpriority on a lazy picture', async () => {
    const [img] = all(await drawPicture(), 'img');
    expect(img?.attributes.has('fetchpriority')).toBe(false);
  });

  it('writes loading eager for an eager picture', async () => {
    const [img] = all(await drawPicture({ eager: true }), 'img');
    expect(img?.attributes.get('loading')).toBe('eager');
  });

  it('writes fetchpriority high for an eager picture', async () => {
    const [img] = all(await drawPicture({ eager: true }), 'img');
    expect(img?.attributes.get('fetchpriority')).toBe('high');
  });

  it('writes the addresses through the function it was given', async () => {
    const reading = await drawPicture({ src: (name: string) => `/private/${name}` });
    for (const element of all(reading, 'source')) {
      for (const candidate of candidates(element))
        expect(candidate.startsWith('/private/')).toBe(true);
    }
    const [img] = all(reading, 'img');
    expect(img?.attributes.get('src')?.startsWith('/private/')).toBe(true);
  });

  it('writes no style attribute and no attribute starting with on', async () => {
    expectNoStyleOrHandler(await drawPicture({ alt: '"><script>alert(1)</script> & <b>' }));
  });

  it('writes an alternative text holding markup as a value, adding no element', async () => {
    const reading = await drawPicture({ alt: '"><script>alert(1)</script> & <b>' });
    expect(all(reading, 'script')).toHaveLength(0);
    expect(all(reading, 'b')).toHaveLength(0);
    expect(all(reading, 'img')[0]?.attributes.get('alt')).toBe('"><script>alert(1)</script> & <b>');
  });
});

describe('pictures inside blocks', () => {
  function hero(asset: string, extra: Partial<Block> = {}): Block {
    return {
      key: keyOf('hero'),
      type: 'hero',
      headline: { en: 'The headline' },
      picture: { asset, alt: { en: 'The hero picture' } },
      ...extra,
    } as Block;
  }

  function story(asset: string): Block {
    return {
      key: keyOf('story'),
      type: 'story',
      scenes: Array.from({ length: 3 }, (_, index) => ({
        words: { en: `Scene ${index}` },
        picture: { asset, alt: { en: `Scene picture ${index}` } },
      })),
    };
  }

  it('draws the picture of the first block eager with high fetch priority', async () => {
    const reading = read(await draw({ blocks: [hero(ASSET_A), story(ASSET_B)], locale: 'en' }));
    const img = all(reading, 'img').find(
      (element) => element.attributes.get('alt') === 'The hero picture',
    );
    expect(img?.attributes.get('loading')).toBe('eager');
    expect(img?.attributes.get('fetchpriority')).toBe('high');
  });

  it('draws the pictures of the later blocks lazy, with no fetch priority', async () => {
    const reading = read(await draw({ blocks: [hero(ASSET_A), story(ASSET_B)], locale: 'en' }));
    const later = all(reading, 'img').filter((element) =>
      (element.attributes.get('alt') ?? '').startsWith('Scene picture'),
    );
    expect(later).toHaveLength(3);
    for (const img of later) {
      expect(img.attributes.get('loading')).toBe('lazy');
      expect(img.attributes.has('fetchpriority')).toBe(false);
    }
  });

  it('draws a picture lazy when it is in a block that is not first, even a hero', async () => {
    const first = story(ASSET_B);
    const reading = read(await draw({ blocks: [first, hero(ASSET_A)], locale: 'en' }));
    const img = all(reading, 'img').find(
      (element) => element.attributes.get('alt') === 'The hero picture',
    );
    expect(img?.attributes.get('loading')).toBe('lazy');
  });

  // The review's ruling 6 (docs/slices/P1-04.md, "As built, and after the review"): only the first picture
  // drawn in the first block is fetched at once and first; every other picture of that block is lazy.
  function people(assets: string[]): Block {
    return {
      key: keyOf('people'),
      type: 'people',
      people: assets.map((asset, index) => ({
        name: `Person${String(index)} Example`,
        role: { en: 'Leader' },
        ...(asset === '' ? {} : { picture: { asset, alt: { en: `Portrait ${String(index)}` } } }),
      })),
    };
  }

  /** Each `img` drawn, in order, as its `loading` and whether it has a `fetchpriority` of `high`. */
  function loadingOf(reading: Reading): [string | undefined, boolean][] {
    return all(reading, 'img').map((img) => [
      img.attributes.get('loading'),
      img.attributes.get('fetchpriority') === 'high',
    ]);
  }

  it('draws only the first picture of a first story eager, the other scenes lazy', async () => {
    const reading = read(await draw({ blocks: [story(ASSET_B)], locale: 'en' }));
    expect(loadingOf(reading)).toEqual([
      ['eager', true],
      ['lazy', false],
      ['lazy', false],
    ]);
  });

  it('draws only the first portrait of a first people block eager, the others lazy', async () => {
    const reading = read(
      await draw({ blocks: [people([ASSET_A, ASSET_B, ASSET_A])], locale: 'en' }),
    );
    expect(loadingOf(reading)).toEqual([
      ['eager', true],
      ['lazy', false],
      ['lazy', false],
    ]);
  });

  it('draws eager the first portrait drawn, after a person with no picture or a missing one', async () => {
    const reading = read(
      await draw({
        blocks: [people(['', ASSET_MISSING, ASSET_B, ASSET_A])],
        locale: 'en',
      }),
    );
    const drawn = all(reading, 'img').map((img) => img.attributes.get('alt'));
    expect(drawn).toEqual(['Portrait 2', 'Portrait 3']);
    expect(loadingOf(reading)).toEqual([
      ['eager', true],
      ['lazy', false],
    ]);
  });

  it('draws eager the first scene picture drawn, after a scene whose picture is missing', async () => {
    const first: Block = {
      key: keyOf('story'),
      type: 'story',
      scenes: [ASSET_MISSING, ASSET_A, ASSET_B].map((asset, index) => ({
        words: { en: `Scene ${String(index)}` },
        picture: { asset, alt: { en: `Scene picture ${String(index)}` } },
      })),
    };
    const reading = read(await draw({ blocks: [first], locale: 'en' }));
    expect(loadingOf(reading)).toEqual([
      ['eager', true],
      ['lazy', false],
    ]);
  });

  it('draws nothing for a picture whose asset is not in the map', async () => {
    const reading = read(await draw({ blocks: [hero(ASSET_MISSING)], locale: 'en' }));
    expect(all(reading, 'img')).toHaveLength(0);
  });

  it('draws no picture or source element for a picture whose asset is not in the map', async () => {
    const reading = read(await draw({ blocks: [hero(ASSET_MISSING)], locale: 'en' }));
    expect(all(reading, 'picture')).toHaveLength(0);
    expect(all(reading, 'source')).toHaveLength(0);
  });

  it('leaves no empty frame for a picture whose asset is not in the map', async () => {
    const withMissing = shape(read(await draw({ blocks: [hero(ASSET_MISSING)], locale: 'en' })));
    const withoutPicture = shape(
      read(
        await draw({
          blocks: [{ key: keyOf('hero'), type: 'hero', headline: { en: 'The headline' } }],
          locale: 'en',
        }),
      ),
    );
    expect([...withMissing].sort()).toEqual([...withoutPicture].sort());
  });

  it('still draws the words of a block whose picture is missing', async () => {
    const reading = read(await draw({ blocks: [hero(ASSET_MISSING)], locale: 'en' }));
    expect(reading.text).toContain('The headline');
  });

  it('draws the other pictures of a block when one is missing', async () => {
    const block: Block = {
      key: keyOf('story'),
      type: 'story',
      scenes: [
        { words: { en: 'One' }, picture: { asset: ASSET_MISSING, alt: { en: 'Missing one' } } },
        { words: { en: 'Two' }, picture: { asset: ASSET_A, alt: { en: 'Present two' } } },
        { words: { en: 'Three' }, picture: { asset: ASSET_B, alt: { en: 'Present three' } } },
      ],
    };
    const reading = read(await draw({ blocks: [block], locale: 'en' }));
    const alts = all(reading, 'img').map((element) => element.attributes.get('alt'));
    expect(alts).toEqual(['Present two', 'Present three']);
    expect(reading.text).toContain('One');
  });

  it('draws a decorative picture with an empty alt', async () => {
    const block = hero(ASSET_A, {
      picture: { asset: ASSET_A, alt: { en: '' }, decorative: true },
    });
    const reading = read(await draw({ blocks: [block], locale: 'en' }));
    const imgs = all(reading, 'img');
    expect(imgs).toHaveLength(1);
    expect(imgs[0]?.attributes.get('alt')).toBe('');
  });

  it('draws a decorative picture with an empty alt even when its alt holds words', async () => {
    const block = hero(ASSET_A, {
      picture: { asset: ASSET_A, alt: { en: 'Words' }, decorative: true },
    });
    const reading = read(await draw({ blocks: [block], locale: 'en' }));
    expect(all(reading, 'img')[0]?.attributes.get('alt')).toBe('');
  });

  it('writes the alternative text of the language of the page', async () => {
    const block = hero(ASSET_A, {
      picture: { asset: ASSET_A, alt: { en: 'English alt', ro: 'Alt romanesc' } },
    });
    const reading = read(await draw({ blocks: [block], locale: 'ro' }));
    expect(all(reading, 'img')[0]?.attributes.get('alt')).toBe('Alt romanesc');
  });

  it('draws a person without a picture with no img', async () => {
    const block: Block = {
      key: keyOf('people'),
      type: 'people',
      people: [{ name: 'Alex Example', role: { en: 'Coordinator' } }],
    };
    const reading = read(await draw({ blocks: [block], locale: 'en' }));
    expect(all(reading, 'img')).toHaveLength(0);
    expect(reading.text).toContain('Alex Example');
  });

  it('draws a monogram for a person without a picture', async () => {
    const block: Block = {
      key: keyOf('people'),
      type: 'people',
      people: [{ name: 'Alex Example', role: { en: 'Coordinator' } }],
    };
    const reading = read(await draw({ blocks: [block], locale: 'en' }));
    expect(reading.text).toMatch(/\bAE\b|\bA\b/);
  });

  it('draws the picture of a person with an img', async () => {
    const block: Block = {
      key: keyOf('people'),
      type: 'people',
      people: [
        {
          name: 'Alex Example',
          role: { en: 'Coordinator' },
          picture: { asset: ASSET_A, alt: { en: 'Alex at the gate' } },
        },
      ],
    };
    const reading = read(await draw({ blocks: [block], locale: 'en' }));
    expect(all(reading, 'img').map((element) => element.attributes.get('alt'))).toEqual([
      'Alex at the gate',
    ]);
  });
});

/* ---------------------------------------------------------------------------------------------------- */
/* Test 14: numbers, questions, call to action                                                           */
/* ---------------------------------------------------------------------------------------------------- */

function numbers(values: number[]): Block {
  return {
    key: keyOf('numbers'),
    type: 'numbers',
    items: values.map((value, index) => ({ value, label: { en: `Label${index}` } })),
  };
}

describe('Numbers', () => {
  it('writes 1,250 in English', async () => {
    const reading = read(await draw({ blocks: [numbers([1250, 20, 30])], locale: 'en' }));
    expect(reading.text).toContain('1,250');
  });

  it('writes 1.250 in Romanian', async () => {
    const reading = read(await draw({ blocks: [numbers([1250, 20, 30])], locale: 'ro' }));
    expect(reading.text).toContain('1.250');
  });

  it('writes 1.250 in Spanish', async () => {
    const reading = read(await draw({ blocks: [numbers([1250, 20, 30])], locale: 'es' }));
    expect(reading.text).toContain('1.250');
  });

  it('writes a number of seven digits with the separators of the language', async () => {
    const english = read(await draw({ blocks: [numbers([1234567, 20, 30])], locale: 'en' }));
    const romanian = read(await draw({ blocks: [numbers([1234567, 20, 30])], locale: 'ro' }));
    expect(english.text).toContain('1,234,567');
    expect(romanian.text).toContain('1.234.567');
  });

  it('writes a small number as it is', async () => {
    const reading = read(await draw({ blocks: [numbers([7, 20, 30])], locale: 'en' }));
    expect(reading.text).toContain('7');
    expect(reading.text).toContain('Label0');
  });

  it('leaves out a figure of zero, with its label', async () => {
    const reading = read(await draw({ blocks: [numbers([0, 20, 30, 40])], locale: 'en' }));
    expect(reading.text).not.toContain('Label0');
    expect(reading.text).toContain('Label1');
    expect(reading.text).toContain('Label2');
    expect(reading.text).toContain('Label3');
  });

  it('leaves out a figure of zero wherever it stands in the list', async () => {
    const reading = read(await draw({ blocks: [numbers([10, 0, 30, 40])], locale: 'en' }));
    expect(reading.text).not.toContain('Label1');
    expect(reading.text).toContain('Label0');
  });

  it('draws three figures that are not zero', async () => {
    const reading = read(await draw({ blocks: [numbers([10, 20, 30])], locale: 'en' }));
    for (const label of ['Label0', 'Label1', 'Label2']) expect(reading.text).toContain(label);
  });

  it('draws nothing when a zero leaves fewer than three figures', async () => {
    const markup = await draw({ blocks: [numbers([0, 20, 30])], locale: 'en' });
    const reading = read(markup);
    expect(reading.text.replaceAll('\u0000', '').replace(/\s/g, '')).toBe('');
    expect(
      reading.elements.some((element) => element.attributes.get('id') === keyOf('numbers')),
    ).toBe(false);
  });

  it('draws nothing when all figures are zero', async () => {
    const reading = read(await draw({ blocks: [numbers([0, 0, 0, 0])], locale: 'en' }));
    expect(reading.text.replaceAll('\u0000', '').replace(/\s/g, '')).toBe('');
  });

  it('draws nothing when a heading is all that is left of a block with two figures', async () => {
    const block: Block = { ...numbers([0, 0, 5]), heading: { en: 'The heading' } } as Block;
    const reading = read(await draw({ blocks: [block], locale: 'en' }));
    expect(reading.text).not.toContain('The heading');
  });

  it('draws the other blocks of the page when a numbers block is left out', async () => {
    const other: Block = {
      key: keyOf('donate'),
      type: 'donate',
      sentence: { en: 'Give with joy' },
      link: { label: { en: 'Other ways' }, href: '/contact' },
    };
    const reading = read(await draw({ blocks: [numbers([0, 1, 2]), other], locale: 'en' }));
    expect(reading.text).toContain('Give with joy');
  });

  it('writes no figure as a count that moves: no script', async () => {
    const reading = read(await draw({ blocks: [numbers([10, 20, 30])], locale: 'en' }));
    expect(all(reading, 'script')).toHaveLength(0);
  });
});

describe('Questions', () => {
  const block: Block = {
    key: keyOf('questions'),
    type: 'questions',
    heading: { en: 'Good questions' },
    items: [
      { question: { en: 'First question' }, answer: { en: 'First answer' } },
      { question: { en: 'Second question' }, answer: { en: 'Second answer' } },
    ],
  };

  it('writes one details element for each question', async () => {
    expect(all(read(await draw({ blocks: [block], locale: 'en' })), 'details')).toHaveLength(2);
  });

  it('writes one summary for each question', async () => {
    expect(all(read(await draw({ blocks: [block], locale: 'en' })), 'summary')).toHaveLength(2);
  });

  it('writes the questions and answers', async () => {
    const reading = read(await draw({ blocks: [block], locale: 'en' }));
    for (const word of ['First question', 'First answer', 'Second question', 'Second answer']) {
      expect(reading.text).toContain(word);
    }
  });

  it('writes the question before its answer', async () => {
    const { text } = read(await draw({ blocks: [block], locale: 'en' }));
    expect(text.indexOf('First question')).toBeLessThan(text.indexOf('First answer'));
    expect(text.indexOf('First answer')).toBeLessThan(text.indexOf('Second question'));
  });

  it('writes no open attribute, so every answer starts closed', async () => {
    const reading = read(await draw({ blocks: [block], locale: 'en' }));
    for (const element of all(reading, 'details'))
      expect(element.attributes.has('open')).toBe(false);
  });

  it('writes the heading', async () => {
    expect(read(await draw({ blocks: [block], locale: 'en' })).text).toContain('Good questions');
  });

  it('writes no script', async () => {
    expect(all(read(await draw({ blocks: [block], locale: 'en' })), 'script')).toHaveLength(0);
  });

  it('draws nothing for a block with no question left', async () => {
    const empty: Block = { key: keyOf('questions'), type: 'questions', items: [] };
    const reading = read(await draw({ blocks: [empty], locale: 'en' }));
    expect(reading.text.replaceAll('\u0000', '').replace(/\s/g, '')).toBe('');
    expect(all(reading, 'details')).toHaveLength(0);
  });

  it('leaves out a question whose text is blank, or whose answer is', async () => {
    const partial: Block = {
      key: keyOf('questions'),
      type: 'questions',
      items: [
        { question: { en: '' }, answer: { en: 'Orphan answer' } },
        { question: { en: 'Orphan question' }, answer: { en: '' } },
        { question: { en: 'Whole question' }, answer: { en: 'Whole answer' } },
      ],
    };
    const reading = read(await draw({ blocks: [partial], locale: 'en' }));
    expect(all(reading, 'details')).toHaveLength(1);
    expect(reading.text).not.toContain('Orphan');
  });
});

describe('CallToAction', () => {
  it('draws nothing for the donate action on a site without donate', async () => {
    const block: Block = {
      key: keyOf('call_to_action'),
      type: 'call_to_action',
      line: { en: 'Give today' },
      action: { kind: 'donate' },
    };
    const markup = await draw({ blocks: [block], locale: 'en' });
    const reading = read(markup);
    expect(reading.text.replaceAll('\u0000', '').replace(/\s/g, '')).toBe('');
    expect(
      reading.elements.some((element) => element.attributes.get('id') === keyOf('call_to_action')),
    ).toBe(false);
  });

  it('draws the other blocks when its donate action is left out', async () => {
    const donate: Block = {
      key: keyOf('call_to_action'),
      type: 'call_to_action',
      line: { en: 'Give today' },
      action: { kind: 'donate' },
    };
    const other: Block = {
      key: keyOf('donate'),
      type: 'donate',
      sentence: { en: 'Give with joy' },
      link: { label: { en: 'Other ways' }, href: '/contact' },
    };
    const reading = read(await draw({ blocks: [donate, other], locale: 'en' }));
    expect(reading.text).toContain('Give with joy');
    expect(reading.text).not.toContain('Give today');
  });

  it('draws the line and a link for a link action', async () => {
    const block: Block = {
      key: keyOf('call_to_action'),
      type: 'call_to_action',
      line: { en: 'Come with us' },
      action: { kind: 'link', label: { en: 'Read more' }, href: '/get-involved' },
    };
    const reading = read(await draw({ blocks: [block], locale: 'en' }));
    expect(reading.text).toContain('Come with us');
    expect(reading.text).toContain('Read more');
    expect(all(reading, 'a').map((element) => element.attributes.get('href'))).toContain(
      '/get-involved',
    );
  });

  it('writes a link with no target', async () => {
    const block: Block = {
      key: keyOf('call_to_action'),
      type: 'call_to_action',
      line: { en: 'Come with us' },
      action: { kind: 'link', label: { en: 'Read more' }, href: 'https://example.org/a' },
    };
    const reading = read(await draw({ blocks: [block], locale: 'en' }));
    // The review's ruling 7: a loop over the links passed with no link drawn. The one link is drawn, to
    // the address of another site, and carries no target.
    const links = all(reading, 'a');
    expect(links.map((link) => link.attributes.get('href'))).toEqual(['https://example.org/a']);
    for (const link of links) expect(link.attributes.has('target')).toBe(false);
  });
});

// The review's ruling 7: the apply and the donate actions are drawn from the `actions` the page gives, and
// neither without its value.
describe('the actions of a page', () => {
  const APPLY = '/apply/2026-summer';
  const BUTTON = 'EXAMPLEBUTTON1';
  const applyCall: Block = {
    key: keyOf('call_to_action'),
    type: 'call_to_action',
    line: { en: 'Come for ten days' },
    action: { kind: 'apply' },
  };
  const donateCall: Block = {
    key: keyOf('call_to_action'),
    type: 'call_to_action',
    line: { en: 'Send the minibus' },
    action: { kind: 'donate' },
  };
  const band: Block = {
    key: keyOf('donate'),
    type: 'donate',
    sentence: { en: 'Give with joy' },
  };

  interface DrawnForm {
    method: string | undefined;
    action: string | undefined;
    fields: { name: string | undefined; value: string | undefined }[];
  }

  /** The form of each `form` element drawn: its method, its address and its hidden fields, in order. */
  function formsOf(markup: string): DrawnForm[] {
    const forms: DrawnForm[] = [];
    for (const element of read(markup).elements) {
      if (element.tag === 'form') {
        forms.push({
          method: element.attributes.get('method'),
          action: element.attributes.get('action'),
          fields: [],
        });
      } else if (element.tag === 'input' && element.attributes.get('type') === 'hidden') {
        forms.at(-1)?.fields.push({
          name: element.attributes.get('name'),
          value: element.attributes.get('value'),
        });
      }
    }
    return forms;
  }

  const expectedForm = {
    method: 'post',
    action: donateForm(BUTTON).action,
    fields: donateForm(BUTTON).fields.map(({ name, value }) => ({ name, value })),
  };

  it('draws the apply action of a call as a link to the apply address, with the apply words', async () => {
    const reading = read(
      await draw({ blocks: [applyCall], locale: 'en', actions: { apply: APPLY } }),
    );
    expect(all(reading, 'a').map((link) => link.attributes.get('href'))).toEqual([APPLY]);
    expect(reading.text).toContain(translator('en')('shell.apply'));
    expect(reading.text).toContain('Come for ten days');
  });

  it('draws no call with the apply action without an apply address', async () => {
    for (const actions of [undefined, {}, { apply: '' }, { donateButtonId: BUTTON }]) {
      const reading = read(
        await draw({
          blocks: [applyCall],
          locale: 'en',
          ...(actions === undefined ? {} : { actions }),
        }),
      );
      expect(all(reading, 'a')).toHaveLength(0);
      expect(reading.text).not.toContain('Come for ten days');
    }
  });

  // "Donate" leads to the giving section, which says what a gift pays for before the visitor leaves; the
  // band and the section alone hold the form.
  it('draws the donate action of a call as a link to the giving section', async () => {
    const markup = await draw({
      blocks: [donateCall],
      locale: 'en',
      actions: { donateButtonId: BUTTON },
    });
    expect(formsOf(markup)).toEqual([]);
    const reading = read(markup);
    expect(all(reading, 'a').map((link) => link.attributes.get('href'))).toEqual([
      '/get-involved#give',
    ]);
    expect(reading.text).toContain(translator('en')('shell.donate'));
  });

  it('draws no call with the donate action without a button id', async () => {
    for (const actions of [{}, { donateButtonId: '' }, { apply: APPLY }]) {
      const markup = await draw({ blocks: [donateCall], locale: 'en', actions });
      expect(formsOf(markup)).toEqual([]);
      expect(read(markup).text).not.toContain('Send the minibus');
    }
  });

  it('draws the donate action of a give band as the form of donateForm for the button id', async () => {
    const markup = await draw({
      blocks: [band],
      locale: 'en',
      actions: { donateButtonId: BUTTON },
    });
    expect(formsOf(markup)).toEqual([expectedForm]);
  });

  // docs/slices/P1-10.md, part 2, 6: the form carries the host of the other site the visitor came from in its
  // address, never in its fields, which go to the provider.
  it('carries the site the visitor came from in the donate address of a give band', async () => {
    const markup = await draw({
      blocks: [band],
      locale: 'en',
      actions: { donateButtonId: BUTTON, from: 'search.example' },
    });
    expect(formsOf(markup)).toEqual([{ ...expectedForm, action: '/donate?from=search.example' }]);
  });

  it('carries the site the visitor came from in the address a call leads to', async () => {
    const markup = await draw({
      blocks: [donateCall],
      locale: 'en',
      actions: { donateButtonId: BUTTON, from: 'search.example' },
    });
    expect(all(read(markup), 'a').map((link) => link.attributes.get('href'))).toEqual([
      '/get-involved?from=search.example#give',
    ]);
  });

  it('draws a give band without a button id with its link alone, and none without either', async () => {
    const linked: Block = {
      ...band,
      link: { label: { en: 'Other ways' }, href: '/contact' },
    };
    for (const actions of [{}, { donateButtonId: '' }, { apply: APPLY }]) {
      const markup = await draw({ blocks: [linked], locale: 'en', actions });
      expect(formsOf(markup)).toEqual([]);
      expect(read(markup).text).toContain('Give with joy');
      // A box that asks and gives no way to do it is not drawn.
      const alone = await draw({ blocks: [band], locale: 'en', actions });
      expect(read(alone).text).not.toContain('Give with joy');
    }
  });

  it('names the payment provider beside the button that posts to it', async () => {
    const markup = await draw({
      blocks: [band],
      locale: 'en',
      actions: { donateButtonId: BUTTON },
    });
    expect(read(markup).text).toContain(translator('en')('give.opens'));
  });

  it('leads from a person with a contact route to the form with that route, and from no other', async () => {
    const people: Block = {
      key: keyOf('people'),
      type: 'people',
      people: [
        { name: 'Ana Example', role: { en: 'Coordinator' }, contact: 'example_east' },
        { name: 'Dan Example', role: { en: 'Director' } },
      ],
    };
    const reading = read(await draw({ blocks: [people], locale: 'en' }));
    expect(all(reading, 'a').map((link) => link.attributes.get('href'))).toEqual([
      '/contact?to=example_east#contact-form',
    ]);
    expect(reading.text).toContain(translator('en')('contact.person.write', { name: 'Ana' }));
  });

  it('draws the date of a step whose variable has a value, and leaves out one without', async () => {
    const steps: Block = {
      key: keyOf('steps'),
      type: 'steps',
      items: [
        { label: { en: 'Apply' }, date: { en: 'Until {season.registration_closes}' } },
        { label: { en: 'Train' }, date: { en: 'On {season.training_day}' } },
        { label: { en: 'Go' } },
      ],
    };
    const { text } = read(
      await draw({
        blocks: [steps],
        locale: 'en',
        values: new Map([['season.registration_closes', '31 May']]),
      }),
    );
    expect(text).toContain('Until 31 May');
    expect(text).toContain('Train');
    expect(text).not.toContain('{season');
    expect(text).not.toContain('On ');
  });
});

describe('Hero, DonateBand, Facts, Steps and Story', () => {
  it('draws the headline of a hero as a heading', async () => {
    const block: Block = { key: keyOf('hero'), type: 'hero', headline: { en: 'The headline' } };
    const reading = read(await draw({ blocks: [block], locale: 'en' }));
    expect(all(reading, 'h1').length + all(reading, 'h2').length).toBeGreaterThanOrEqual(1);
  });

  it('draws the second action of a hero as a link with its address', async () => {
    const block: Block = {
      key: keyOf('hero'),
      type: 'hero',
      headline: { en: 'The headline' },
      link: { label: { en: 'Learn more' }, href: '/about' },
    };
    const reading = read(await draw({ blocks: [block], locale: 'en' }));
    expect(all(reading, 'a').map((element) => element.attributes.get('href'))).toContain('/about');
  });

  it('draws the steps as an ordered list', async () => {
    const reading = read(await draw({ blocks: [fullBlock('steps', PLAIN)], locale: 'en' }));
    expect(all(reading, 'ol')).toHaveLength(1);
    expect(all(reading, 'li')).toHaveLength(STEPS_COUNT.max);
  });

  it('starts the step numbers on the gutter, the words beside them (ruling 25)', async () => {
    const block: Block = {
      key: keyOf('steps'),
      type: 'steps',
      items: [
        { label: { en: 'Read the rules' }, text: { en: 'They are short.' } },
        { label: { en: 'Apply' } },
        { label: { en: 'Come to the training day' } },
      ],
    };
    const markup = await draw({ blocks: [block], locale: 'en' });
    const reading = read(markup);
    const [list] = all(reading, 'ol');
    const classes = (element: Element | undefined): string[] =>
      (element?.attributes.get('class') ?? '').split(/\s+/).filter((name) => name !== '');
    // No inline-start padding and no marker outside the box: the list's edge is the section's gutter.
    expect(classes(list).filter((name) => /^(ps|pl|px)-/.test(name) && name !== 'ps-0')).toEqual(
      [],
    );
    expect(classes(list)).not.toContain('list-decimal');
    // Each item lays its number, drawn as text in a box of one width, before its words.
    for (const item of all(reading, 'li')) {
      expect(classes(item)).toContain('grid-cols-[auto_minmax(0,1fr)]');
    }
    const numbers = [
      ...markup.matchAll(/<span\b[^>]*tabular-nums[^>]*>\s*([^<]*?)\s*<\/span>/g),
    ].map((match) => match[1]);
    expect(numbers).toEqual(['1', '2', '3']);
    const text = reading.text.replaceAll('\u0000', ' ');
    expect(text.indexOf('1')).toBeLessThan(text.indexOf('Read the rules'));
    expect(text.indexOf('Read the rules')).toBeLessThan(text.indexOf('2'));
  });

  it('draws the scenes of a story one after another, in order', async () => {
    const block: Block = {
      key: keyOf('story'),
      type: 'story',
      scenes: [
        { words: { en: 'First scene' } },
        { words: { en: 'Second scene' } },
        { words: { en: 'Third scene' } },
      ],
    };
    const { text } = read(await draw({ blocks: [block], locale: 'en' }));
    expect(text.indexOf('First scene')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('First scene')).toBeLessThan(text.indexOf('Second scene'));
    expect(text.indexOf('Second scene')).toBeLessThan(text.indexOf('Third scene'));
  });

  it('sets the words of the first scene one size down and the others as captions of a grid', async () => {
    const story = (words: string[]): Block => ({
      key: keyOf('story'),
      type: 'story',
      scenes: words.map((each) => ({ words: { en: each } })),
    });
    // Three headlines of a page's own had said what each picture shows; the home page's story keeps them.
    const drawn = await draw({ blocks: [story(['Teach', 'Play', 'Serve'])], locale: 'en' });
    expect(drawn.split('text-title md:text-display').length - 1).toBe(1);
    expect(drawn).not.toContain('text-card md:text-verb');
    expect(all(read(drawn), 'figcaption')).toHaveLength(3);
  });

  it('draws a donate band with its sentence and, without actions, the link alone', async () => {
    const block: Block = {
      key: keyOf('donate'),
      type: 'donate',
      sentence: { en: 'Give with joy' },
      link: { label: { en: 'Other ways' }, href: '/get-involved' },
    };
    const reading = read(await draw({ blocks: [block], locale: 'en' }));
    expect(reading.text).toContain('Give with joy');
    expect(reading.text).toContain('Other ways');
    expect(all(reading, 'a').map((element) => element.attributes.get('href'))).toContain(
      '/get-involved',
    );
  });

  it('draws no facts block whose items have no text', async () => {
    const reading = read(await draw({ blocks: [newBlock('facts', keyOf('facts'))], locale: 'en' }));
    expect(reading.text.replaceAll('\u0000', '').replace(/\s/g, '')).toBe('');
  });

  it('draws no people block whose people have no name', async () => {
    const reading = read(
      await draw({ blocks: [newBlock('people', keyOf('people'))], locale: 'en' }),
    );
    expect(reading.text.replaceAll('\u0000', '').replace(/\s/g, '')).toBe('');
  });
});
