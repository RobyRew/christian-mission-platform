import { describe, expect, test } from 'vitest';

import type { BlockError } from '../src/errors.ts';
import {
  assetsOf,
  BLOCK_KEY,
  BLOCK_TYPES,
  blocksSchema,
  missingTranslations,
  newBlock,
  PAGE_KEYS,
  parseBlocks,
  parseStoredBlock,
  RETIRED_BLOCK_TYPES,
  storedBlockName,
} from '../src/blocks.ts';
import {
  ALT_MAX,
  ANSWER_MAX,
  BLOCKS_MAX_BYTES,
  BUTTON_LABEL_MAX,
  FACT_LABEL_MAX,
  FACT_NOTE_MAX,
  FACT_VALUE_MAX,
  FACTS_COUNT,
  HEADING_MAX,
  HEADLINE_MAX,
  MAX_BLOCKS,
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
  SCENE_LINE_MAX,
  SCENE_WORDS_MAX,
  SCENES_COUNT,
  SENTENCE_MAX,
  STEP_LABEL_MAX,
  STEP_TEXT_MAX,
  STEPS_COUNT,
  type Count,
} from '../src/limits.ts';

// docs/slices/P1-04.md, decisions 2 to 9 and 18; acceptance tests 3 to 9.

type Mode = 'draft' | 'publish';
type Blocks = Extract<ReturnType<typeof parseBlocks>, { blocks: unknown }>['blocks'];
type Raw = Record<string, unknown>;
type Locale = 'en' | 'ro' | 'es';

const LOCALES: Locale[] = ['en', 'ro', 'es'];
const MODES: Mode[] = ['draft', 'publish'];

function key(index: number): string {
  return `b${index.toString(36).padStart(10, '0')}`;
}

function uuid(index: number): string {
  return `00000000-0000-4000-8000-${index.toString().padStart(12, '0')}`;
}

const T = (en: string): Raw => ({ en });

function pic(index = 1): Raw {
  return { asset: uuid(index), alt: T('A picture') };
}

/** A block of a type with every field it needs to be published, and no more. */
function valid(type: (typeof BLOCK_TYPES)[number], at = 0): Raw {
  const base = { key: key(at), type };
  switch (type) {
    case 'hero':
      return { ...base, headline: T('Welcome') };
    case 'facts':
      return {
        ...base,
        items: Array.from({ length: FACTS_COUNT.min }, () => ({ label: T('L'), value: T('V') })),
      };
    case 'story':
      return {
        ...base,
        scenes: Array.from({ length: SCENES_COUNT.min }, (_, i) => ({
          words: T('W'),
          picture: pic(i + 1),
        })),
      };
    case 'numbers':
      return {
        ...base,
        items: Array.from({ length: NUMBERS_COUNT.min }, () => ({ value: 5, label: T('L') })),
      };
    case 'steps':
      return { ...base, items: Array.from({ length: STEPS_COUNT.min }, () => ({ label: T('S') })) };
    case 'donate':
      return { ...base, sentence: T('Give') };
    case 'questions':
      return { ...base, items: [{ question: T('Q'), answer: T('A') }] };
    case 'call_to_action':
      return { ...base, line: T('Join us'), action: { kind: 'apply' } };
    case 'rich_text':
      return { ...base, body: T('Some text') };
    case 'people':
      return { ...base, people: [{ name: 'Ana Example', role: T('Leader') }] };
    case 'rule_cards':
      return {
        ...base,
        cards: [
          { tone: 'do', title: T('Do'), items: [{ key: 'i0000000000', text: T('Be kind') }] },
        ],
      };
    // docs/slices/P2-15.md: the site fills these; a heading is all they hold.
    case 'resources_teaser':
    case 'events_teaser':
    case 'testimonials':
    case 'gallery':
      return { ...base, heading: T('Heading') };
  }
}

function errorsOf(raw: unknown, mode: Mode): BlockError[] {
  const result = parseBlocks(raw, mode);
  if ('errors' in result) return result.errors;
  throw new Error('the blocks were accepted');
}

function accepted(raw: unknown, mode: Mode): Blocks {
  const result = parseBlocks(raw, mode);
  if ('blocks' in result) return result.blocks;
  throw new Error(`the blocks were refused: ${JSON.stringify(result.errors)}`);
}

const SAMPLES: Record<Locale, { native: string; emoji: string }> = {
  en: { native: 'a', emoji: '\u{1F600}' },
  ro: { native: 'ș', emoji: '\u{1F600}' },
  es: { native: 'ñ', emoji: '\u{1F600}' },
};

function textOf(locale: Locale, sample: 'native' | 'emoji', length: number): Raw {
  const text = SAMPLES[locale][sample].repeat(length);
  return locale === 'en' ? { en: text } : { en: 'Ok', [locale]: text };
}

describe('the lists of names', () => {
  // P1-07 adds `rule_cards` (docs/slices/P1-07.md, decision 9) after P1-04's ten.
  // docs/slices/P2-15.md adds the four blocks the site fills from what is published.
  test('lists the fifteen block types in order', () => {
    expect([...BLOCK_TYPES]).toEqual([
      'hero',
      'facts',
      'story',
      'numbers',
      'steps',
      'donate',
      'questions',
      'call_to_action',
      'rich_text',
      'people',
      'rule_cards',
      'resources_teaser',
      'events_teaser',
      'testimonials',
      'gallery',
    ]);
  });

  // P1-S2 adds `calendar` (docs/slices/P1-S2.md, the piece of `packages/content`) after `rules`.
  test('lists the ten page keys in order', () => {
    expect([...PAGE_KEYS]).toEqual([
      'home',
      'about',
      'mission',
      'resources',
      'rules',
      'calendar',
      'get-involved',
      'contact',
      'privacy',
      'terms',
    ]);
  });

  test('takes a key of "b" and ten lower-case letters or digits', () => {
    expect(BLOCK_KEY.test('b0123456789')).toBe(true);
    expect(BLOCK_KEY.test('babcdefghij')).toBe(true);
  });

  test.each([
    '',
    'b',
    'b012345678',
    'b01234567890',
    'a0123456789',
    'B0123456789',
    'b012345678A',
    'b012345678-',
  ])('refuses the key "%s"', (value) => {
    expect(BLOCK_KEY.test(value)).toBe(false);
  });
});

describe('newBlock', () => {
  test.each(BLOCK_TYPES)('makes a %s block of its type', (type) => {
    expect(newBlock(type)).toMatchObject({ type });
  });

  test.each(BLOCK_TYPES)('gives a %s block a key of the block form', (type) => {
    expect(BLOCK_KEY.test((newBlock(type) as { key: string }).key)).toBe(true);
  });

  test('uses the key it is given', () => {
    expect(newBlock('donate', 'babcdefghij')).toMatchObject({ key: 'babcdefghij', type: 'donate' });
  });

  test('gives two blocks two keys', () => {
    expect((newBlock('donate') as { key: string }).key).not.toBe(
      (newBlock('donate') as { key: string }).key,
    );
  });
});

describe('parseBlocks: an empty block and a full one', () => {
  test.each(BLOCK_TYPES)('accepts newBlock("%s") in draft mode', (type) => {
    expect(parseBlocks([newBlock(type)], 'draft')).toHaveProperty('blocks');
  });

  test('accepts an empty list of blocks in both modes', () => {
    expect(accepted([], 'draft')).toEqual([]);
    expect(accepted([], 'publish')).toEqual([]);
  });

  test.each(BLOCK_TYPES)('refuses newBlock("%s") in publish mode', (type) => {
    expect(parseBlocks([newBlock(type)], 'publish')).toHaveProperty('errors');
  });

  test.each([
    ['hero', 'headline'],
    ['donate', 'sentence'],
    ['call_to_action', 'line'],
    ['rich_text', 'body'],
  ] as const)('says blank for the %s block\'s "%s" in publish mode', (type, field) => {
    const block = newBlock(type) as { key: string };
    const errors = errorsOf([block], 'publish');
    expect(
      errors.some((e) => e.block === block.key && e.code === 'blank' && e.field.startsWith(field)),
    ).toBe(true);
  });

  test.each([
    ['facts', 'items'],
    ['story', 'scenes'],
    ['numbers', 'items'],
    ['steps', 'items'],
    ['questions', 'items'],
    ['people', 'people'],
  ] as const)('says blank or too few for the %s block\'s "%s" in publish mode', (type, field) => {
    const block = newBlock(type) as { key: string };
    const errors = errorsOf([block], 'publish');
    expect(
      errors.some(
        (e) =>
          e.block === block.key &&
          (e.code === 'blank' || e.code === 'too_few') &&
          e.field.startsWith(field),
      ),
    ).toBe(true);
  });

  // The review's ruling 7 (docs/slices/P1-04.md, "As built, and after the review"): every field a block
  // needs to be published is named when newBlock leaves it blank, each with its full path.
  const REQUIRED: Record<(typeof BLOCK_TYPES)[number], string[]> = {
    hero: ['headline.en'],
    facts: ['items.0.label.en', 'items.0.value.en', 'items.1.label.en', 'items.1.value.en'],
    story: [
      'scenes.0.words.en',
      'scenes.0.picture',
      'scenes.1.words.en',
      'scenes.1.picture',
      'scenes.2.words.en',
      'scenes.2.picture',
    ],
    numbers: ['items.0.label.en', 'items.1.label.en', 'items.2.label.en'],
    steps: ['items.0.label.en', 'items.1.label.en', 'items.2.label.en'],
    donate: ['sentence.en'],
    questions: ['items.0.question.en', 'items.0.answer.en'],
    call_to_action: ['line.en'],
    rich_text: ['body.en'],
    people: ['people.0.name', 'people.0.role.en'],
    rule_cards: ['cards.0.title.en', 'cards.0.items.0.text.en'],
    resources_teaser: ['heading.en'],
    events_teaser: ['heading.en'],
    testimonials: ['heading.en'],
    gallery: ['heading.en'],
  };

  test.each(BLOCK_TYPES)(
    'names every required field of newBlock("%s") as blank in publish mode',
    (type) => {
      const block = newBlock(type) as { key: string };
      const errors = errorsOf([block], 'publish');
      for (const field of REQUIRED[type]) {
        expect(errors).toContainEqual({ block: block.key, field, code: 'blank' });
      }
    },
  );

  test.each(BLOCK_TYPES.flatMap((type) => MODES.map((mode) => [type, mode] as const)))(
    'accepts a full %s block in %s mode',
    (type, mode) => {
      expect(accepted([valid(type)], mode)).toHaveLength(1);
    },
  );

  test('gives the blocks back in the order they came', () => {
    const raw = [valid('hero', 0), valid('facts', 1), valid('donate', 2)];
    const blocks = accepted(raw, 'publish') as unknown as Raw[];
    expect(blocks.map((block) => block['key'])).toEqual([key(0), key(1), key(2)]);
    expect(blocks).toEqual(raw);
  });

  test('accepts English alone and English with Romanian and Spanish', () => {
    const block = { ...valid('hero'), headline: { en: 'Hello', ro: 'Salut', es: 'Hola' } };
    expect(accepted([block], 'publish')).toEqual([block]);
  });

  test('accepts the optional fields of a hero', () => {
    const block = {
      ...valid('hero'),
      sentence: T('A line'),
      picture: pic(),
      link: { label: T('Learn'), href: '/about' },
    };
    expect(accepted([block], 'publish')).toEqual([block]);
  });
});

describe('parseBlocks: English blank in a draft, not in a publication', () => {
  const blank = { ...valid('hero'), headline: { en: '' } };

  test('accepts a blank English text in draft mode', () => {
    expect(accepted([blank], 'draft')).toHaveLength(1);
  });

  test('refuses a blank English text in publish mode, naming the field', () => {
    expect(errorsOf([blank], 'publish')).toContainEqual({
      block: key(0),
      field: 'headline.en',
      code: 'blank',
    });
  });

  test('takes spaces alone as blank', () => {
    const spaces = { ...valid('hero'), headline: { en: '   ' } };
    expect(errorsOf([spaces], 'publish')).toContainEqual({
      block: key(0),
      field: 'headline.en',
      code: 'blank',
    });
  });

  test('refuses a missing English text in publish mode', () => {
    const missing = { ...valid('hero'), headline: { ro: 'Salut' } };
    const errors = errorsOf([missing], 'publish');
    expect(errors.some((e) => e.code === 'blank' && e.field.startsWith('headline'))).toBe(true);
  });

  test('says blank for a list item whose English text is blank', () => {
    const block = valid('facts') as { items: Raw[] };
    block.items[1] = { label: T('L'), value: T('') };
    expect(errorsOf([block], 'publish')).toContainEqual({
      block: key(0),
      field: 'items.1.value.en',
      code: 'blank',
    });
  });

  test('accepts an optional text left out in both modes', () => {
    expect(accepted([valid('hero')], 'draft')).toHaveLength(1);
    expect(accepted([valid('steps')], 'publish')).toHaveLength(1);
  });
});

describe('parseBlocks: the texts', () => {
  test('leaves out a blank Romanian or Spanish text', () => {
    const block = { ...valid('hero'), headline: { en: 'Hello', ro: '   ', es: '' } };
    for (const mode of MODES) {
      const [out] = accepted([block], mode) as unknown as Raw[];
      expect(out?.['headline']).toEqual({ en: 'Hello' });
    }
  });

  test('keeps a Romanian text beside a blank Spanish one', () => {
    const block = { ...valid('hero'), headline: { en: 'Hello', ro: 'Salut', es: '' } };
    const [out] = accepted([block], 'publish') as unknown as Raw[];
    expect(out?.['headline']).toEqual({ en: 'Hello', ro: 'Salut' });
  });

  test('gives a text in NFC and trimmed', () => {
    const block = { ...valid('hero'), headline: { en: '  Café  ' } };
    const [out] = accepted([block], 'publish') as unknown as Raw[];
    expect(out?.['headline']).toEqual({ en: 'Café' });
  });

  test('keeps "{season.start}", quotes, ampersands and "<3" as written', () => {
    const text = 'Join {season.start} "now" & <3';
    const block = { ...valid('hero'), headline: { en: text } };
    const [out] = accepted([block], 'publish') as unknown as Raw[];
    expect(out?.['headline']).toEqual({ en: text });
  });

  test.each(LOCALES)('refuses the start of a tag in %s, naming the field', (locale) => {
    const headline = locale === 'en' ? { en: 'a <b>x' } : { en: 'Ok', [locale]: 'a <b>x' };
    expect(errorsOf([{ ...valid('hero'), headline }], 'draft')).toContainEqual({
      block: key(0),
      field: `headline.${locale}`,
      code: 'markup',
    });
  });

  test.each(['<script>x', '</p>', '<!-- x', '<?x'])(
    'refuses the markup "%s" in both modes',
    (text) => {
      for (const mode of MODES) {
        const errors = errorsOf([{ ...valid('hero'), headline: { en: text } }], mode);
        expect(errors.some((e) => e.code === 'markup')).toBe(true);
      }
    },
  );

  test.each([
    ['a null', 'a\u0000b'],
    ['a tab', 'a\tb'],
    ['a line break in a one-line text', 'a\nb'],
    ['a right-to-left override', 'a‮b'],
    ['an isolate', 'a⁦b'],
    ['a lone surrogate', 'a\ud800b'],
  ])('refuses %s, as a control character', (_name, text) => {
    expect(errorsOf([{ ...valid('hero'), headline: { en: text } }], 'draft')).toContainEqual({
      block: key(0),
      field: 'headline.en',
      code: 'control_character',
    });
  });

  test('accepts a line break in a multi-line text', () => {
    const block = valid('questions') as { items: Raw[] };
    block.items[0] = { question: T('Q'), answer: T('One\nTwo') };
    expect(accepted([block], 'publish')).toHaveLength(1);
  });

  test('refuses a text of the wrong kind', () => {
    for (const headline of ['plain', 5, null, [], { en: 5 }]) {
      const errors = errorsOf([{ ...valid('hero'), headline }], 'draft');
      expect(errors.some((e) => e.code === 'type' || e.code === 'blank')).toBe(true);
    }
  });
});

interface LimitCase {
  name: string;
  max: number;
  path: string;
  make: (value: Raw) => Raw;
}

const hero = (extra: Raw): Raw => ({ ...valid('hero'), ...extra });
const items = (
  type: 'facts' | 'numbers' | 'steps' | 'questions',
  item: Raw,
  extra: Raw = {},
): Raw => ({
  ...valid(type),
  items: [item, ...(valid(type) as { items: Raw[] }).items.slice(1)],
  ...extra,
});
const withItem =
  (type: 'facts' | 'numbers' | 'steps' | 'questions', field: string, fixed: Raw) => (value: Raw) =>
    items(type, { ...fixed, [field]: value });

const LIMIT_CASES: LimitCase[] = [
  {
    name: 'hero headline',
    max: HEADLINE_MAX,
    path: 'headline',
    make: (v) => hero({ headline: v }),
  },
  {
    name: 'hero sentence',
    max: SENTENCE_MAX,
    path: 'sentence',
    make: (v) => hero({ sentence: v }),
  },
  {
    name: 'hero link label',
    max: BUTTON_LABEL_MAX,
    path: 'link.label',
    make: (v) => hero({ link: { label: v, href: '/a' } }),
  },
  {
    name: 'hero picture alt',
    max: ALT_MAX,
    path: 'picture.alt',
    make: (v) => hero({ picture: { asset: uuid(1), alt: v } }),
  },
  {
    name: 'facts heading',
    max: HEADING_MAX,
    path: 'heading',
    make: (v) => ({ ...valid('facts'), heading: v }),
  },
  {
    name: 'fact label',
    max: FACT_LABEL_MAX,
    path: 'items.0.label',
    make: withItem('facts', 'label', { value: T('V') }),
  },
  {
    name: 'fact value',
    max: FACT_VALUE_MAX,
    path: 'items.0.value',
    make: withItem('facts', 'value', { label: T('L') }),
  },
  {
    name: 'fact note',
    max: FACT_NOTE_MAX,
    path: 'items.0.note',
    make: withItem('facts', 'note', { label: T('L'), value: T('V') }),
  },
  {
    name: 'story scene line',
    max: SCENE_LINE_MAX,
    path: 'scenes.0.line',
    make: (v) => {
      const block = valid('story') as { scenes: Raw[] };
      return {
        ...block,
        scenes: [{ words: T('Teach'), line: v, picture: pic(1) }, ...block.scenes.slice(1)],
      };
    },
  },
  {
    name: 'story scene words',
    max: SCENE_WORDS_MAX,
    path: 'scenes.0.words',
    make: (v) => {
      const block = valid('story') as { scenes: Raw[] };
      return { ...block, scenes: [{ words: v, picture: pic(1) }, ...block.scenes.slice(1)] };
    },
  },
  {
    name: 'story scene alt',
    max: ALT_MAX,
    path: 'scenes.0.picture.alt',
    make: (v) => {
      const block = valid('story') as { scenes: Raw[] };
      return {
        ...block,
        scenes: [{ words: T('W'), picture: { asset: uuid(1), alt: v } }, ...block.scenes.slice(1)],
      };
    },
  },
  {
    name: 'numbers heading',
    max: HEADING_MAX,
    path: 'heading',
    make: (v) => ({ ...valid('numbers'), heading: v }),
  },
  {
    name: 'number label',
    max: NUMBER_LABEL_MAX,
    path: 'items.0.label',
    make: withItem('numbers', 'label', { value: 5 }),
  },
  {
    name: 'steps heading',
    max: HEADING_MAX,
    path: 'heading',
    make: (v) => ({ ...valid('steps'), heading: v }),
  },
  {
    name: 'step label',
    max: STEP_LABEL_MAX,
    path: 'items.0.label',
    make: withItem('steps', 'label', {}),
  },
  {
    name: 'step text',
    max: STEP_TEXT_MAX,
    path: 'items.0.text',
    make: withItem('steps', 'text', { label: T('S') }),
  },
  {
    name: 'donate sentence',
    max: SENTENCE_MAX,
    path: 'sentence',
    make: (v) => ({ ...valid('donate'), sentence: v }),
  },
  {
    name: 'donate link label',
    max: BUTTON_LABEL_MAX,
    path: 'link.label',
    make: (v) => ({ ...valid('donate'), link: { label: v, href: '/give' } }),
  },
  {
    name: 'questions heading',
    max: HEADING_MAX,
    path: 'heading',
    make: (v) => ({ ...valid('questions'), heading: v }),
  },
  {
    name: 'question',
    max: QUESTION_MAX,
    path: 'items.0.question',
    make: withItem('questions', 'question', { answer: T('A') }),
  },
  {
    name: 'answer',
    max: ANSWER_MAX,
    path: 'items.0.answer',
    make: withItem('questions', 'answer', { question: T('Q') }),
  },
  {
    name: 'call to action line',
    max: HEADING_MAX,
    path: 'line',
    make: (v) => ({ ...valid('call_to_action'), line: v }),
  },
  {
    name: 'call to action link label',
    max: BUTTON_LABEL_MAX,
    path: 'action.label',
    make: (v) => ({
      ...valid('call_to_action'),
      action: { kind: 'link', label: v, href: '/about' },
    }),
  },
  {
    name: 'rich text body',
    max: RICH_TEXT_MAX,
    path: 'body',
    make: (v) => ({ ...valid('rich_text'), body: v }),
  },
  {
    name: 'people heading',
    max: HEADING_MAX,
    path: 'heading',
    make: (v) => ({ ...valid('people'), heading: v }),
  },
  {
    name: 'person role',
    max: ROLE_MAX,
    path: 'people.0.role',
    make: (v) => ({ ...valid('people'), people: [{ name: 'Ana Example', role: v }] }),
  },
  {
    name: 'person region',
    max: REGION_MAX,
    path: 'people.0.region',
    make: (v) => ({
      ...valid('people'),
      people: [{ name: 'Ana Example', role: T('R'), region: v }],
    }),
  },
  {
    name: 'person picture alt',
    max: ALT_MAX,
    path: 'people.0.picture.alt',
    make: (v) => ({
      ...valid('people'),
      people: [{ name: 'Ana Example', role: T('R'), picture: { asset: uuid(1), alt: v } }],
    }),
  },
];

describe('the limits of texts, counted in code points', () => {
  for (const limit of LIMIT_CASES) {
    describe(limit.name, () => {
      for (const locale of LOCALES) {
        for (const sample of ['native', 'emoji'] as const) {
          const label = `${locale}, ${sample === 'emoji' ? 'a text of emoji' : 'letters'}`;

          test(`is accepted at ${limit.max} code points (${label})`, () => {
            const result = parseBlocks([limit.make(textOf(locale, sample, limit.max))], 'publish');
            expect(result).toHaveProperty('blocks');
          });

          test(`is refused at ${limit.max + 1} code points, naming the field (${label})`, () => {
            const errors = errorsOf([limit.make(textOf(locale, sample, limit.max + 1))], 'publish');
            expect(errors).toContainEqual({
              block: key(0),
              field: `${limit.path}.${locale}`,
              code: 'too_long',
            });
          });
        }

        test(`is refused one above its limit in draft mode too (${locale})`, () => {
          const errors = errorsOf([limit.make(textOf(locale, 'native', limit.max + 1))], 'draft');
          expect(errors).toContainEqual({
            block: key(0),
            field: `${limit.path}.${locale}`,
            code: 'too_long',
          });
        });
      }
    });
  }

  describe('person name, which is one string', () => {
    const person = (name: string): Raw => ({
      ...valid('people'),
      people: [{ name, role: T('R') }],
    });

    test.each(['native', 'emoji'] as const)(
      'is accepted at the most code points (%s)',
      (sample) => {
        const name = SAMPLES.en[sample].repeat(NAME_MAX);
        expect(parseBlocks([person(name)], 'publish')).toHaveProperty('blocks');
      },
    );

    test.each(['native', 'emoji'] as const)('is refused one above (%s)', (sample) => {
      const name = SAMPLES.en[sample].repeat(NAME_MAX + 1);
      expect(errorsOf([person(name)], 'publish')).toContainEqual({
        block: key(0),
        field: 'people.0.name',
        code: 'too_long',
      });
    });

    test('is refused when it is a translated text', () => {
      expect(
        parseBlocks([person({ en: 'Ana Example' } as unknown as string)], 'draft'),
      ).toHaveProperty('errors');
    });

    test('is refused when it holds the start of a tag', () => {
      expect(errorsOf([person('Ana <b>')], 'draft')).toContainEqual({
        block: key(0),
        field: 'people.0.name',
        code: 'markup',
      });
    });
  });
});

describe('the counts of lists', () => {
  interface CountCase {
    type: 'facts' | 'story' | 'numbers' | 'steps' | 'questions' | 'people';
    field: string;
    count: Count;
    item: (index: number) => Raw;
  }

  const COUNT_CASES: CountCase[] = [
    {
      type: 'facts',
      field: 'items',
      count: FACTS_COUNT,
      item: () => ({ label: T('L'), value: T('V') }),
    },
    {
      type: 'story',
      field: 'scenes',
      count: SCENES_COUNT,
      item: (i) => ({ words: T('W'), picture: pic(i + 1) }),
    },
    {
      type: 'numbers',
      field: 'items',
      count: NUMBERS_COUNT,
      item: () => ({ value: 5, label: T('L') }),
    },
    { type: 'steps', field: 'items', count: STEPS_COUNT, item: () => ({ label: T('S') }) },
    {
      type: 'questions',
      field: 'items',
      count: QUESTIONS_COUNT,
      item: () => ({ question: T('Q'), answer: T('A') }),
    },
    {
      type: 'people',
      field: 'people',
      count: PEOPLE_COUNT,
      item: () => ({ name: 'Ana Example', role: T('R') }),
    },
  ];

  for (const { type, field, count, item } of COUNT_CASES) {
    const block = (length: number): Raw => ({
      ...valid(type),
      [field]: Array.from({ length }, (_, i) => item(i)),
    });

    describe(type, () => {
      test(`is accepted with its least count of ${count.min} when published`, () => {
        expect(parseBlocks([block(count.min)], 'publish')).toHaveProperty('blocks');
      });

      test(`is accepted with its most count of ${count.max} when published`, () => {
        expect(parseBlocks([block(count.max)], 'publish')).toHaveProperty('blocks');
      });

      test(`is refused with ${count.min - 1} when published, as too few`, () => {
        expect(errorsOf([block(count.min - 1)], 'publish')).toContainEqual({
          block: key(0),
          field,
          code: 'too_few',
        });
      });

      test(`is accepted with ${count.min - 1} in draft mode`, () => {
        expect(parseBlocks([block(count.min - 1)], 'draft')).toHaveProperty('blocks');
      });

      test('is accepted with no item in draft mode', () => {
        expect(parseBlocks([block(0)], 'draft')).toHaveProperty('blocks');
      });

      for (const mode of MODES) {
        test(`is refused with ${count.max + 1} in ${mode} mode, as too many`, () => {
          expect(errorsOf([block(count.max + 1)], mode)).toContainEqual({
            block: key(0),
            field,
            code: 'too_many',
          });
        });
      }
    });
  }
});

describe('numbers: the figure', () => {
  const figure = (value: unknown): Raw => {
    const block = valid('numbers') as { items: Raw[] };
    return { ...block, items: [{ value, label: T('L') }, ...block.items.slice(1)] };
  };

  test.each([0, 1, 1250, NUMBER_VALUE_MAX])('accepts %d', (value) => {
    expect(parseBlocks([figure(value)], 'publish')).toHaveProperty('blocks');
  });

  test.each([NUMBER_VALUE_MAX + 1, -1, 1.5, '5', null, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses %s, naming the field',
    (value) => {
      const errors = errorsOf([figure(value)], 'draft');
      expect(errors.some((e) => e.block === key(0) && e.field.startsWith('items.0.value'))).toBe(
        true,
      );
    },
  );
});

describe('call_to_action: the action', () => {
  const action = (value: unknown): Raw => ({ ...valid('call_to_action'), action: value });

  test.each([
    { kind: 'apply' },
    { kind: 'donate' },
    { kind: 'link', label: T('Read'), href: '/about' },
  ])('accepts %j', (value) => {
    expect(parseBlocks([action(value)], 'publish')).toHaveProperty('blocks');
  });

  test('refuses an unknown kind', () => {
    expect(parseBlocks([action({ kind: 'share' })], 'draft')).toHaveProperty('errors');
  });

  test('refuses a link action with no address', () => {
    expect(parseBlocks([action({ kind: 'link', label: T('Read') })], 'draft')).toHaveProperty(
      'errors',
    );
  });

  test('refuses a link action whose address safeHref refuses, naming the field', () => {
    expect(
      errorsOf([action({ kind: 'link', label: T('Read'), href: 'javascript:alert(1)' })], 'draft'),
    ).toContainEqual({
      block: key(0),
      field: 'action.href',
      code: 'link',
    });
  });
});

describe('parseBlocks: links', () => {
  const heroLink = (href: string): Raw => hero({ link: { label: T('Learn'), href } });

  test.each([
    'http://example.org',
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    ' javascript:alert(1)',
    'data:text/html,x',
    'mailto:a@example.org',
    'tel:+40123456789',
    '//example.org',
    '/\\example.org',
    'https://user:pass@example.org',
    '',
  ])('refuses the address "%s", naming the field', (href) => {
    for (const mode of MODES) {
      expect(errorsOf([heroLink(href)], mode)).toContainEqual({
        block: key(0),
        field: 'link.href',
        code: 'link',
      });
    }
  });

  test.each(['https://example.org/a?b=c#d', '/about?lang=ro'])(
    'accepts the address "%s"',
    (href) => {
      expect(parseBlocks([heroLink(href)], 'publish')).toHaveProperty('blocks');
    },
  );

  test('refuses an address of 2 001 characters', () => {
    const href = 'https://example.org/' + 'a'.repeat(2001 - 'https://example.org/'.length);
    expect(errorsOf([heroLink(href)], 'draft')).toContainEqual({
      block: key(0),
      field: 'link.href',
      code: 'link',
    });
  });

  test('refuses a link of a donate block', () => {
    const block = { ...valid('donate'), link: { label: T('More'), href: 'javascript:x' } };
    expect(errorsOf([block], 'draft')).toContainEqual({
      block: key(0),
      field: 'link.href',
      code: 'link',
    });
  });
});

describe('parseBlocks: rich text', () => {
  const body = (en: string): Raw => ({ ...valid('rich_text'), body: { en } });

  test('accepts headings, lists, marks and links', () => {
    const source =
      '## Title\n\nSome **strong** and _slanted_ text with [a link](/about).\n\n- one\n- two\n\n1. first';
    expect(parseBlocks([body(source)], 'publish')).toHaveProperty('blocks');
  });

  test('refuses a link to javascript:, naming the language field', () => {
    expect(errorsOf([body('[x](javascript:alert(1))')], 'draft')).toContainEqual({
      block: key(0),
      field: 'body.en',
      code: 'link',
    });
  });

  test('refuses a refused link in Romanian', () => {
    const block = { ...valid('rich_text'), body: { en: 'Fine', ro: 'a [x](http://example.org)' } };
    expect(errorsOf([block], 'draft')).toContainEqual({
      block: key(0),
      field: 'body.ro',
      code: 'link',
    });
  });

  test('refuses markup', () => {
    expect(errorsOf([body('Hello <script>alert(1)</script>')], 'draft')).toContainEqual({
      block: key(0),
      field: 'body.en',
      code: 'markup',
    });
  });

  test('accepts "<3" as text', () => {
    expect(parseBlocks([body('I <3 this')], 'publish')).toHaveProperty('blocks');
  });

  test('accepts line breaks and blank lines', () => {
    expect(parseBlocks([body('One\nTwo\n\nThree')], 'publish')).toHaveProperty('blocks');
  });
});

describe('parseBlocks: pictures', () => {
  const picture = (value: unknown): Raw => hero({ picture: value });

  test('refuses an asset that is not a UUID, naming the field', () => {
    for (const asset of ['not-a-uuid', '', '123', uuid(1).slice(1), `${uuid(1)}0`, 5, null]) {
      const errors = errorsOf([picture({ asset, alt: T('A') })], 'draft');
      expect(
        errors.some((e) => e.block === key(0) && e.field.startsWith('picture.asset')),
        String(asset),
      ).toBe(true);
    }
  });

  test('accepts an asset that is a UUID', () => {
    expect(parseBlocks([picture(pic())], 'publish')).toHaveProperty('blocks');
  });

  test('refuses an address in place of an asset', () => {
    expect(
      parseBlocks([picture({ url: 'https://example.org/a.png', alt: T('A') })], 'draft'),
    ).toHaveProperty('errors');
  });

  test('needs English alternative text to publish a picture that is not decorative', () => {
    expect(errorsOf([picture({ asset: uuid(1), alt: T('') })], 'publish')).toContainEqual({
      block: key(0),
      field: 'picture.alt.en',
      code: 'blank',
    });
  });

  test('takes spaces alone as no alternative text', () => {
    const errors = errorsOf([picture({ asset: uuid(1), alt: T('   ') })], 'publish');
    expect(errors.some((e) => e.code === 'blank' && e.field.startsWith('picture.alt'))).toBe(true);
  });

  test('accepts a picture with no alternative text in draft mode', () => {
    expect(parseBlocks([picture({ asset: uuid(1), alt: T('') })], 'draft')).toHaveProperty(
      'blocks',
    );
  });

  test('accepts a decorative picture with an empty alternative text when published', () => {
    expect(
      parseBlocks([picture({ asset: uuid(1), alt: T(''), decorative: true })], 'publish'),
    ).toHaveProperty('blocks');
  });

  test('keeps the decorative mark', () => {
    const [out] = accepted(
      [picture({ asset: uuid(1), alt: T(''), decorative: true })],
      'publish',
    ) as unknown as Raw[];
    expect(out?.['picture']).toMatchObject({ decorative: true });
  });

  test('needs a picture for each scene of a story when published', () => {
    const block = valid('story') as { scenes: Raw[] };
    const scenes = block.scenes.map((scene, i) => (i === 0 ? { words: T('W') } : scene));
    const errors = errorsOf([{ ...block, scenes }], 'publish');
    expect(errors.some((e) => e.block === key(0) && e.field.startsWith('scenes.0.picture'))).toBe(
      true,
    );
  });

  test("needs English alternative text for a person's picture when published", () => {
    const block = {
      ...valid('people'),
      people: [{ name: 'Ana Example', role: T('R'), picture: { asset: uuid(1), alt: T('') } }],
    };
    expect(errorsOf([block], 'publish')).toContainEqual({
      block: key(0),
      field: 'people.0.picture.alt.en',
      code: 'blank',
    });
  });
});

describe('parseBlocks: what no draft may hold', () => {
  test('refuses an unknown block type', () => {
    const errors = errorsOf([{ key: key(0), type: 'video' }], 'draft');
    expect(errors.some((e) => e.code === 'type')).toBe(true);
  });

  test('refuses a block with no type', () => {
    expect(errorsOf([{ key: key(0) }], 'draft').some((e) => e.code === 'type')).toBe(true);
  });

  test.each([null, 'text', 5, [], undefined])('refuses a block that is %j', (value) => {
    expect(parseBlocks([value], 'draft')).toHaveProperty('errors');
  });

  test.each([null, 'text', 5, {}, undefined])(
    'refuses blocks that are %j and not a list',
    (value) => {
      expect(errorsOf(value, 'draft').some((e) => e.code === 'type')).toBe(true);
    },
  );

  test('refuses a block with a key out of form, naming the field', () => {
    const errors = errorsOf([{ ...valid('donate'), key: 'x' }], 'draft');
    expect(errors.some((e) => e.field === 'key')).toBe(true);
  });

  describe('an unknown field', () => {
    const cases: [string, Raw, string][] = [
      ['of the block', { ...valid('hero'), extra: 1 }, ''],
      ['of a text', { ...valid('hero'), headline: { en: 'A', fr: 'B' } }, 'headline'],
      ['of a picture', hero({ picture: { ...pic(), url: 'x' } }), 'picture'],
      [
        'of the text of a picture',
        hero({ picture: { asset: uuid(1), alt: { en: 'A', fr: 'B' } } }),
        'picture.alt',
      ],
      ['of a link', hero({ link: { label: T('L'), href: '/a', target: '_blank' } }), 'link'],
      [
        'of an item',
        {
          ...valid('facts'),
          items: [
            { label: T('L'), value: T('V'), extra: 1 },
            { label: T('L'), value: T('V') },
          ],
        },
        'items.0',
      ],
      [
        'of a scene',
        {
          ...valid('story'),
          scenes: [
            { words: T('W'), picture: pic(1), extra: 1 },
            { words: T('W'), picture: pic(2) },
            { words: T('W'), picture: pic(3) },
          ],
        },
        'scenes.0',
      ],
      [
        'of a person',
        {
          ...valid('people'),
          people: [{ name: 'Ana Example', role: T('R'), email: 'a@example.org' }],
        },
        'people.0',
      ],
      [
        'of the action of a call to action',
        { ...valid('call_to_action'), action: { kind: 'apply', href: '/x' } },
        'action',
      ],
      [
        'of a picture of a person',
        {
          ...valid('people'),
          people: [{ name: 'A', role: T('R'), picture: { ...pic(), extra: 1 } }],
        },
        'people.0.picture',
      ],
    ];

    test.each(cases)('%s is refused in draft mode', (_name, block, parent) => {
      const errors = errorsOf([block], 'draft');
      expect(
        errors.some((e) => e.code === 'type' && e.block === key(0) && e.field.startsWith(parent)),
      ).toBe(true);
    });

    test.each(cases)('%s is refused in publish mode', (_name, block) => {
      expect(parseBlocks([block], 'publish')).toHaveProperty('errors');
    });
  });

  // The review's ruling 7: the two blocks share a key, so the key alone cannot say which one an error names.
  // The schema's issue carries the block's place in the list: the second is named, and the first is not.
  test('refuses two blocks with one key, naming the second', () => {
    const raw = [valid('donate', 0), valid('rich_text', 0)];
    const errors = errorsOf(raw, 'draft');
    expect(errors).toContainEqual({ block: key(0), field: 'key', code: 'duplicate_key' });
    const parsed = blocksSchema('draft').safeParse(raw);
    const paths = parsed.success
      ? []
      : parsed.error.issues
          .filter((issue) => issue.message === 'duplicate_key')
          .map((issue) => issue.path);
    expect(paths).toEqual([[1, 'key']]);
  });

  test('accepts 30 blocks', () => {
    const raw = Array.from({ length: MAX_BLOCKS }, (_, i) => valid('donate', i));
    expect(parseBlocks(raw, 'publish')).toHaveProperty('blocks');
  });

  test('refuses 31 blocks, as too many', () => {
    const raw = Array.from({ length: MAX_BLOCKS + 1 }, (_, i) => valid('donate', i));
    for (const mode of MODES) {
      expect(errorsOf(raw, mode).some((e) => e.code === 'too_many')).toBe(true);
    }
  });

  test('accepts a hero as the first block', () => {
    expect(parseBlocks([valid('hero', 0), valid('donate', 1)], 'publish')).toHaveProperty('blocks');
  });

  test('refuses a hero at index 1, as a position', () => {
    const errors = errorsOf([valid('donate', 0), valid('hero', 1)], 'draft');
    expect(errors.some((e) => e.code === 'position')).toBe(true);
  });

  test('refuses a hero after other blocks in publish mode', () => {
    const errors = errorsOf(
      [valid('donate', 0), valid('rich_text', 1), valid('hero', 2)],
      'publish',
    );
    expect(errors.some((e) => e.code === 'position' && e.block === key(2))).toBe(true);
  });

  test('refuses two heroes', () => {
    const errors = errorsOf([valid('hero', 0), valid('hero', 1)], 'draft');
    expect(errors.some((e) => e.code === 'position')).toBe(true);
  });

  test('accepts blocks whose JSON is within BLOCKS_MAX_BYTES', () => {
    const raw = Array.from({ length: 3 }, (_, i) => ({
      ...valid('rich_text', i),
      body: {
        en: 'a'.repeat(RICH_TEXT_MAX),
        ro: 'a'.repeat(RICH_TEXT_MAX),
        es: 'a'.repeat(RICH_TEXT_MAX),
      },
    }));
    expect(Buffer.byteLength(JSON.stringify(raw))).toBeLessThan(BLOCKS_MAX_BYTES);
    expect(parseBlocks(raw, 'publish')).toHaveProperty('blocks');
  });

  /**
   * Rich-text blocks whose JSON is exactly `bytes` bytes of UTF-8: the fewest blocks whose texts can hold
   * the room left by the rest of the JSON, that room shared out among their three texts of ASCII letters,
   * which the library gives back as they came.
   */
  function blocksOfBytes(bytes: number): Raw[] {
    const make = (count: number, lengths: (index: number) => number): Raw[] =>
      Array.from({ length: count }, (_, i) => ({
        ...valid('rich_text', i),
        body: {
          en: 'a'.repeat(lengths(3 * i)),
          ro: 'a'.repeat(lengths(3 * i + 1)),
          es: 'a'.repeat(lengths(3 * i + 2)),
        },
      }));
    for (let count = 1; count <= MAX_BLOCKS; count += 1) {
      const texts = 3 * count;
      const room = bytes - Buffer.byteLength(JSON.stringify(make(count, () => 0)));
      if (room < texts || room > texts * RICH_TEXT_MAX) continue;
      const share = Math.floor(room / texts);
      return make(count, (index) => share + (index < room - share * texts ? 1 : 0));
    }
    throw new Error('no blocks of that size');
  }

  // The review's ruling 7: the limit at its value and one beyond, as the JSON of the output counts it.
  test('accepts blocks whose JSON is exactly BLOCKS_MAX_BYTES, in both modes', () => {
    const raw = blocksOfBytes(BLOCKS_MAX_BYTES);
    for (const mode of MODES) {
      const blocks = accepted(raw, mode);
      expect(Buffer.byteLength(JSON.stringify(blocks))).toBe(BLOCKS_MAX_BYTES);
    }
  });

  test('refuses blocks whose JSON is BLOCKS_MAX_BYTES and one, as too large, in both modes', () => {
    const raw = blocksOfBytes(BLOCKS_MAX_BYTES + 1);
    expect(Buffer.byteLength(JSON.stringify(raw))).toBe(BLOCKS_MAX_BYTES + 1);
    for (const mode of MODES) {
      expect(errorsOf(raw, mode)).toContainEqual({ block: '', field: '', code: 'too_large' });
    }
  });

  test('refuses blocks whose JSON passes BLOCKS_MAX_BYTES, as too large', () => {
    const raw = Array.from({ length: 4 }, (_, i) => ({
      ...valid('rich_text', i),
      body: {
        en: 'a'.repeat(RICH_TEXT_MAX),
        ro: 'a'.repeat(RICH_TEXT_MAX),
        es: 'a'.repeat(RICH_TEXT_MAX),
      },
    }));
    expect(Buffer.byteLength(JSON.stringify(raw))).toBeGreaterThan(BLOCKS_MAX_BYTES);
    for (const mode of MODES) {
      expect(errorsOf(raw, mode).some((e) => e.code === 'too_large')).toBe(true);
    }
  });
});

describe('parseBlocks: errors name the field and never the text', () => {
  const SECRET = 'SECRETPHRASE';

  test('does not hold an over-long text', () => {
    const errors = errorsOf(
      [hero({ headline: { en: SECRET + 'a'.repeat(HEADLINE_MAX) } })],
      'publish',
    );
    expect(JSON.stringify(errors)).not.toContain(SECRET);
    expect(errors.length).toBeGreaterThan(0);
  });

  test('does not hold a text with markup', () => {
    const errors = errorsOf([hero({ headline: { en: `<${SECRET}>` } })], 'draft');
    expect(JSON.stringify(errors)).not.toContain(SECRET);
  });

  test('does not hold a refused address', () => {
    const errors = errorsOf(
      [hero({ link: { label: T('L'), href: `javascript:${SECRET}` } })],
      'draft',
    );
    expect(JSON.stringify(errors)).not.toContain(SECRET);
  });

  test('does not hold a refused address in a rich text', () => {
    const block = { ...valid('rich_text'), body: { en: `[x](javascript:${SECRET})` } };
    expect(JSON.stringify(errorsOf([block], 'draft'))).not.toContain(SECRET);
  });

  test('does not hold a value of the wrong kind or a name of an unknown field', () => {
    const errors = errorsOf(
      [{ ...valid('hero'), headline: SECRET, [`${SECRET}Field`]: SECRET }],
      'draft',
    );
    expect(JSON.stringify(errors)).not.toContain(SECRET);
  });

  test("does not hold a person's name", () => {
    const block = {
      ...valid('people'),
      people: [{ name: SECRET + 'a'.repeat(NAME_MAX), role: T('R') }],
    };
    expect(JSON.stringify(errorsOf([block], 'draft'))).not.toContain(SECRET);
  });

  test('gives each error a block key, a field and a code, and nothing else', () => {
    const errors = errorsOf([hero({ headline: { en: 'a'.repeat(HEADLINE_MAX + 1) } })], 'draft');
    for (const error of errors) {
      expect(Object.keys(error).sort()).toEqual(['block', 'code', 'field']);
    }
  });

  test('names the field of an item by its place in the list', () => {
    const block = valid('facts') as { items: Raw[] };
    block.items[1] = {
      label: T('L'),
      value: { en: 'v'.repeat(FACT_VALUE_MAX + 1), ro: 'v'.repeat(FACT_VALUE_MAX + 1) },
    };
    const errors = errorsOf([block], 'draft');
    expect(errors).toContainEqual({ block: key(0), field: 'items.1.value.en', code: 'too_long' });
    expect(errors).toContainEqual({ block: key(0), field: 'items.1.value.ro', code: 'too_long' });
  });

  test('reports a fault of each of two blocks', () => {
    const errors = errorsOf(
      [
        hero({ headline: { en: 'a'.repeat(HEADLINE_MAX + 1) } }),
        { ...valid('donate', 1), sentence: { en: '<b>' } },
      ],
      'draft',
    );
    expect(errors.map((e) => e.block)).toContain(key(0));
    expect(errors.map((e) => e.block)).toContain(key(1));
  });
});

describe('parseStoredBlock', () => {
  test.each(BLOCK_TYPES)('gives a stored %s block that passes, as it is', (type) => {
    const block = valid(type);
    expect(parseStoredBlock(block)).toEqual(block);
  });

  test('gives null for an unknown type', () => {
    expect(parseStoredBlock({ key: key(0), type: 'video' })).toBeNull();
  });

  test('gives null for an unknown field', () => {
    expect(parseStoredBlock({ ...valid('donate'), extra: 1 })).toBeNull();
  });

  test('gives null for a text over its limit', () => {
    expect(parseStoredBlock(hero({ headline: T('a'.repeat(HEADLINE_MAX + 1)) }))).toBeNull();
  });

  test('gives null for a refused address', () => {
    expect(parseStoredBlock(hero({ link: { label: T('L'), href: 'javascript:x' } }))).toBeNull();
  });

  test('gives null for a list with too few items', () => {
    expect(parseStoredBlock({ ...valid('facts'), items: [] })).toBeNull();
  });

  test('gives null for a blank English text of a required field', () => {
    expect(parseStoredBlock(hero({ headline: T('') }))).toBeNull();
  });

  test.each([null, undefined, 'text', 5, [], {}])('gives null for %j', (value) => {
    expect(parseStoredBlock(value)).toBeNull();
  });
});

describe('missingTranslations', () => {
  const parsed = (raw: Raw[]): Blocks => accepted(raw, 'draft');

  test('lists nothing for blocks whose texts all have Romanian and Spanish', () => {
    const block = { ...valid('hero'), headline: { en: 'A', ro: 'B', es: 'C' } };
    expect(missingTranslations(parsed([block]))).toEqual([]);
  });

  test('lists Romanian before Spanish for a text with English alone', () => {
    expect(missingTranslations(parsed([valid('hero')]))).toEqual([
      { block: key(0), field: 'headline', locale: 'ro' },
      { block: key(0), field: 'headline', locale: 'es' },
    ]);
  });

  test('lists only Spanish for a text with English and Romanian', () => {
    const block = { ...valid('hero'), headline: { en: 'A', ro: 'B' } };
    expect(missingTranslations(parsed([block]))).toEqual([
      { block: key(0), field: 'headline', locale: 'es' },
    ]);
  });

  test('lists only Romanian for a text with English and Spanish', () => {
    const block = { ...valid('hero'), headline: { en: 'A', es: 'C' } };
    expect(missingTranslations(parsed([block]))).toEqual([
      { block: key(0), field: 'headline', locale: 'ro' },
    ]);
  });

  test('lists a text whose Romanian was blank as missing', () => {
    const block = { ...valid('hero'), headline: { en: 'A', ro: '  ', es: 'C' } };
    expect(missingTranslations(parsed([block]))).toEqual([
      { block: key(0), field: 'headline', locale: 'ro' },
    ]);
  });

  test('lists in block order', () => {
    const list = missingTranslations(
      parsed([valid('hero', 0), valid('donate', 1), valid('rich_text', 2)]),
    );
    expect(list.map((entry) => entry.block)).toEqual([
      key(0),
      key(0),
      key(1),
      key(1),
      key(2),
      key(2),
    ]);
    expect(list.map((entry) => entry.locale)).toEqual(['ro', 'es', 'ro', 'es', 'ro', 'es']);
  });

  test('names a field of a list by its path', () => {
    const block = valid('facts') as { items: Raw[] };
    block.items = [
      { label: { en: 'L', ro: 'L', es: 'L' }, value: { en: 'V', ro: 'V', es: 'V' } },
      { label: { en: 'L', ro: 'L', es: 'L' }, value: T('V') },
    ];
    expect(missingTranslations(parsed([block]))).toEqual([
      { block: key(0), field: 'items.1.value', locale: 'ro' },
      { block: key(0), field: 'items.1.value', locale: 'es' },
    ]);
  });

  test('lists a rich text with English alone', () => {
    expect(missingTranslations(parsed([valid('rich_text')]))).toEqual([
      { block: key(0), field: 'body', locale: 'ro' },
      { block: key(0), field: 'body', locale: 'es' },
    ]);
  });

  test('lists nothing for no blocks', () => {
    expect(missingTranslations([])).toEqual([]);
  });
});

describe('assetsOf', () => {
  test('gives no asset for blocks with no picture', () => {
    expect(assetsOf(accepted([valid('donate')], 'draft'))).toEqual([]);
    expect(assetsOf([])).toEqual([]);
  });

  test('gives the asset of a hero', () => {
    expect(assetsOf(accepted([hero({ picture: pic(7) })], 'draft'))).toEqual([uuid(7)]);
  });

  test('gives the assets of the scenes of a story, in order', () => {
    const story = {
      ...valid('story'),
      scenes: [3, 1, 2].map((n) => ({ words: T('W'), picture: pic(n) })),
    };
    expect(assetsOf(accepted([story], 'draft'))).toEqual([uuid(3), uuid(1), uuid(2)]);
  });

  test('gives the assets of the people', () => {
    const people = {
      ...valid('people'),
      people: [
        { name: 'Ana Example', role: T('R'), picture: pic(5) },
        { name: 'Ben Example', role: T('R') },
        { name: 'Cora Example', role: T('R'), picture: pic(6) },
      ],
    };
    expect(assetsOf(accepted([people], 'draft'))).toEqual([uuid(5), uuid(6)]);
  });

  test('gives each asset once, in order of appearance, from heroes, scenes and people', () => {
    const story = {
      ...valid('story', 1),
      scenes: [2, 1, 3].map((n) => ({ words: T('W'), picture: pic(n) })),
    };
    const people = {
      ...valid('people', 2),
      people: [
        { name: 'Ana Example', role: T('R'), picture: pic(3) },
        { name: 'Ben Example', role: T('R'), picture: pic(4) },
      ],
    };
    const blocks = accepted([hero({ picture: pic(1) }), story, people], 'draft');
    expect(assetsOf(blocks)).toEqual([uuid(1), uuid(2), uuid(3), uuid(4)]);
  });

  test('gives the asset of a decorative picture', () => {
    const decorative = hero({ picture: { asset: uuid(9), alt: T(''), decorative: true } });
    expect(assetsOf(accepted([decorative], 'publish'))).toEqual([uuid(9)]);
  });
});

// Added by the lead after the mutation checks of part 1: each rule below could be taken out of the library
// without a test failing.
describe('parseBlocks: what only one rule decides', () => {
  test('an optional text with Romanian and no English is kept in a draft and refused in a publication', () => {
    const raw = [{ ...valid('hero'), sentence: { en: '', ro: 'Doar în română' } }];
    const [block] = accepted(raw, 'draft');
    expect(block).toMatchObject({ sentence: { en: '', ro: 'Doar în română' } });
    expect(errorsOf(raw, 'publish')).toEqual([
      { block: key(0), field: 'sentence.en', code: 'blank' },
    ]);
  });

  test('an optional text that is blank in every language is left out, in both modes', () => {
    for (const mode of MODES) {
      const [block] = accepted(
        [{ ...valid('hero'), sentence: { en: ' ', ro: '', es: '  ' } }],
        mode,
      );
      expect(block).not.toHaveProperty('sentence');
    }
  });

  test('the id of an asset is stored in lower case', () => {
    const typed = 'ABCDEF00-0000-4000-8000-00000000000A';
    const blocks = accepted(
      [{ ...valid('hero'), picture: { asset: typed, alt: T('A picture') } }],
      'publish',
    );
    expect(blocks[0]).toMatchObject({ picture: { asset: typed.toLowerCase() } });
    expect(assetsOf(blocks)).toEqual([typed.toLowerCase()]);
  });

  test('the size of a page is counted in bytes, not in characters', () => {
    // Six rich texts of letters of two bytes each: under the limit as characters, over it as bytes.
    const body = 'ă'.repeat(RICH_TEXT_MAX);
    const raw = Array.from({ length: 6 }, (_, index) => ({
      key: key(index),
      type: 'rich_text',
      body: { en: body },
    }));
    const json = JSON.stringify(raw);
    expect(json.length).toBeLessThan(BLOCKS_MAX_BYTES);
    expect(new TextEncoder().encode(json).length).toBeGreaterThan(BLOCKS_MAX_BYTES);
    for (const mode of MODES) {
      expect(errorsOf(raw, mode)).toEqual([{ block: '', field: '', code: 'too_large' }]);
    }
  });

  test('a link a form left empty is no link, in both modes', () => {
    const empty = [
      { label: { en: '' }, href: '' },
      { label: { en: '  ', ro: '', es: ' ' }, href: '   ' },
    ];
    for (const mode of MODES) {
      for (const link of empty) {
        const [hero] = accepted([{ ...valid('hero'), link }], mode);
        expect(hero).not.toHaveProperty('link');
        const [donate] = accepted([{ ...valid('donate'), link }], mode);
        expect(donate).not.toHaveProperty('link');
      }
    }
  });

  test('a link with an address and no label is kept in a draft and refused in a publication', () => {
    const raw = [{ ...valid('hero'), link: { label: { en: '' }, href: '/apply' } }];
    const [block] = accepted(raw, 'draft');
    expect(block).toMatchObject({ link: { label: { en: '' }, href: '/apply' } });
    expect(errorsOf(raw, 'publish')).toEqual([
      { block: key(0), field: 'link.label.en', code: 'blank' },
    ]);
  });

  test('an error names a block whose key is out of form by no key, never by what was typed', () => {
    const raw = [{ ...valid('hero'), key: 'TYPED KEY', headline: T('x'.repeat(HEADLINE_MAX + 1)) }];
    const errors = errorsOf(raw, 'draft');
    expect(errors.map((error) => error.field).sort()).toEqual(['headline.en', 'key']);
    for (const error of errors) expect(error.block).toBe('');
    expect(JSON.stringify(errors)).not.toContain('TYPED KEY');
  });

  test('the same fault of two blocks without a key is listed once', () => {
    const one = { ...valid('donate'), key: '', sentence: T('x'.repeat(SENTENCE_MAX + 1)) };
    const errors = errorsOf([{ ...one }, { ...one }], 'draft');
    expect(errors).toHaveLength(2);
    expect(errors).toContainEqual({ block: '', field: 'sentence.en', code: 'too_long' });
    expect(errors).toContainEqual({ block: '', field: 'key', code: 'type' });
  });
});

describe('parseStoredBlock: a value that throws when it is read', () => {
  test('gives null', () => {
    const hostile = {
      key: key(0),
      get type(): string {
        throw new Error('read');
      },
    };
    expect(parseStoredBlock(hostile)).toBeNull();
  });
});

describe('missingTranslations: what it leaves out', () => {
  test('a text whose English is blank is not listed', () => {
    const blocks = accepted(
      [{ ...valid('hero'), headline: { en: '' }, sentence: { en: '', ro: 'Doar în română' } }],
      'draft',
    );
    expect(missingTranslations(blocks)).toEqual([]);
  });

  test('the words of a decorative picture are not listed, and those of any other picture are', () => {
    const headline = { en: 'Welcome', ro: 'Bun venit', es: 'Bienvenidos' };
    const decorative = accepted(
      [
        {
          ...valid('hero'),
          headline,
          picture: { asset: uuid(1), alt: T('Words nobody reads'), decorative: true },
        },
      ],
      'publish',
    );
    expect(missingTranslations(decorative)).toEqual([]);

    const shown = accepted([{ ...valid('hero'), headline, picture: pic(1) }], 'publish');
    expect(missingTranslations(shown)).toEqual([
      { block: key(0), field: 'picture.alt', locale: 'ro' },
      { block: key(0), field: 'picture.alt', locale: 'es' },
    ]);
  });
});

// The review's ruling 22 (docs/slices/P1-04.md, "As built, and after the review"): a stored block is named
// by its type only when the type is one of the library's, or one listed as retired.
describe('storedBlockName: the type', () => {
  test('no type is retired yet', () => {
    expect(RETIRED_BLOCK_TYPES).toEqual([]);
  });

  test.each(BLOCK_TYPES.map((type) => [type]))('names a block of the type %s by it', (type) => {
    expect(storedBlockName({ key: key(1), type })).toEqual({ key: key(1), type });
  });

  test.each([['carousel'], ['slideshow'], ['countdown'], ['words_of_a_row']])(
    'names a type the library does not have, %s, with an empty text',
    (type) => {
      expect(storedBlockName({ key: key(1), type })).toEqual({ key: key(1), type: '' });
    },
  );

  test('names a hero whose headline is blank, which fails as published, by its type', () => {
    const blank = { ...valid('hero'), key: key(1), headline: { en: '' } };
    expect(parseStoredBlock(blank)).toBeNull();
    expect(storedBlockName(blank)).toEqual({ key: key(1), type: 'hero' });
  });
});
