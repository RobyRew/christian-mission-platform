/**
 * The block type `rule_cards` in its two modes, and the translations it lacks (docs/slices/P1-07.md,
 * decision 9; acceptance tests 8 and 9). Written from the specification: the schema is P1-07's
 * addition to `src/blocks.ts` and `src/limits.ts`.
 */
import { describe, expect, test } from 'vitest';

import type { BlockError } from '../src/errors.ts';
import { ITEM_KEY, missingTranslations, newBlock, parseBlocks, RULE_TONES } from '../src/blocks.ts';
import { HEADING_MAX, RULE_CARDS_COUNT, RULE_ITEMS_COUNT, SENTENCE_MAX } from '../src/limits.ts';

type Mode = 'draft' | 'publish';
type Locale = 'en' | 'ro' | 'es';
type Raw = Record<string, unknown>;
type Blocks = Extract<ReturnType<typeof parseBlocks>, { blocks: unknown }>['blocks'];

const MODES: Mode[] = ['draft', 'publish'];
const LOCALES: Locale[] = ['en', 'ro', 'es'];
const BLOCK = 'b0000000000';

const T = (en: string): Raw => ({ en });

/** An item key of the form `i` and ten characters, distinct for each pair of numbers. */
function itemKey(card: number, item: number): string {
  return `i${card.toString(36).padStart(2, '0')}${item.toString(36).padStart(8, '0')}`;
}

function item(card: number, at: number, text: Raw = T('Be on time')): Raw {
  return { key: itemKey(card, at), text };
}

function card(at: number, overrides: Raw = {}): Raw {
  return {
    tone: RULE_TONES[at % RULE_TONES.length],
    title: T('Title'),
    items: [item(at, 0)],
    ...overrides,
  };
}

/** A `rule_cards` block with every field it needs to be published. */
function block(overrides: Raw = {}): Raw {
  return { key: BLOCK, type: 'rule_cards', cards: [card(0)], ...overrides };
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

const SAMPLES: Record<'native' | 'emoji', Record<Locale, string>> = {
  native: { en: 'a', ro: 'ș', es: 'ñ' },
  emoji: { en: '\u{1F600}', ro: '\u{1F600}', es: '\u{1F600}' },
};

/** A text of `length` code points in `locale`; English stays short when another language is tested. */
function textOf(locale: Locale, sample: 'native' | 'emoji', length: number): Raw {
  const text = SAMPLES[sample][locale].repeat(length);
  return locale === 'en' ? { en: text } : { en: 'Ok', [locale]: text };
}

describe('acceptance test 8: the names of the block', () => {
  test('the tones are do, dont, bring and note, in order', () => {
    expect([...RULE_TONES]).toEqual(['do', 'dont', 'bring', 'note']);
  });

  test('the counts are 1 to 8 cards and 1 to 15 items', () => {
    expect(RULE_CARDS_COUNT).toEqual({ min: 1, max: 8 });
    expect(RULE_ITEMS_COUNT).toEqual({ min: 1, max: 15 });
  });

  test('an item key is "i" and ten lower-case letters or digits', () => {
    expect(ITEM_KEY.test('i0123456789')).toBe(true);
    expect(ITEM_KEY.test('iabcdefghij')).toBe(true);
  });

  test.each(['', 'i', 'i012345678', 'i01234567890', 'b0123456789', 'I0123456789', 'i012345678A'])(
    'an item key refuses "%s"',
    (value) => {
      expect(ITEM_KEY.test(value)).toBe(false);
    },
  );
});

describe('acceptance test 8: newBlock("rule_cards")', () => {
  const made = (): Raw => newBlock('rule_cards') as unknown as Raw;

  test('gives one card of tone do with one item of a fresh item key', () => {
    const fresh = made() as { type: string; cards: { tone: string; items: { key: string }[] }[] };
    expect(fresh.type).toBe('rule_cards');
    expect(fresh.cards).toHaveLength(1);
    expect(fresh.cards[0]?.tone).toBe('do');
    expect(fresh.cards[0]?.items).toHaveLength(1);
    expect(ITEM_KEY.test(fresh.cards[0]?.items[0]?.key ?? '')).toBe(true);
  });

  test('gives two blocks two item keys', () => {
    const first = made() as { cards: { items: { key: string }[] }[] };
    const second = made() as { cards: { items: { key: string }[] }[] };
    expect(first.cards[0]?.items[0]?.key).not.toBe(second.cards[0]?.items[0]?.key);
  });

  test('passes draft mode', () => {
    expect(parseBlocks([made()], 'draft')).toHaveProperty('blocks');
  });

  test('fails publish mode with blank on the title and on the item text', () => {
    const fresh = made() as { key: string };
    const errors = errorsOf([fresh], 'publish');
    const blank = (path: string): boolean =>
      errors.some((e) => e.block === fresh.key && e.code === 'blank' && e.field.startsWith(path));
    expect(blank('cards.0.title')).toBe(true);
    expect(blank('cards.0.items.0.text')).toBe(true);
  });
});

describe('acceptance test 8: a full block', () => {
  test('is accepted in publish mode with a heading and a card of each tone', () => {
    const raw = block({
      heading: { en: 'Rules', ro: 'Reguli', es: 'Normas' },
      cards: RULE_TONES.map((tone, at) =>
        card(at, { tone, items: [item(at, 0), item(at, 1, T('Bring water'))] }),
      ),
    });
    const [out] = accepted([raw], 'publish') as unknown as Raw[];
    expect(out).toEqual(raw);
  });

  test('is accepted with eight cards of fifteen items, every text at its limit', () => {
    const raw = block({
      heading: T('h'.repeat(HEADING_MAX)),
      cards: Array.from({ length: RULE_CARDS_COUNT.max }, (_, at) =>
        card(at, {
          title: T('t'.repeat(HEADING_MAX)),
          items: Array.from({ length: RULE_ITEMS_COUNT.max }, (_, i) =>
            item(at, i, T('x'.repeat(SENTENCE_MAX))),
          ),
        }),
      ),
    });
    expect(parseBlocks([raw], 'publish')).toHaveProperty('blocks');
  });

  test('keeps each item key as it was given', () => {
    const [out] = accepted([block()], 'publish') as unknown as {
      cards: { items: { key: string }[] }[];
    }[];
    expect(out?.cards[0]?.items[0]?.key).toBe(itemKey(0, 0));
  });

  test('is accepted without a heading', () => {
    expect(parseBlocks([block()], 'publish')).toHaveProperty('blocks');
  });
});

describe('acceptance test 8: draft mode allows what publishing does not', () => {
  test('accepts a blank title and a blank text in draft mode, and refuses them in publish mode', () => {
    const raw = block({ cards: [card(0, { title: T(''), items: [item(0, 0, T(''))] })] });
    expect(parseBlocks([raw], 'draft')).toHaveProperty('blocks');
    const errors = errorsOf([raw], 'publish');
    expect(errors.some((e) => e.code === 'blank' && e.field.startsWith('cards.0.title'))).toBe(
      true,
    );
    expect(
      errors.some((e) => e.code === 'blank' && e.field.startsWith('cards.0.items.0.text')),
    ).toBe(true);
  });

  test('accepts no card in draft mode and refuses it as too few in publish mode', () => {
    expect(parseBlocks([block({ cards: [] })], 'draft')).toHaveProperty('blocks');
    expect(errorsOf([block({ cards: [] })], 'publish')).toContainEqual({
      block: BLOCK,
      field: 'cards',
      code: 'too_few',
    });
  });

  test('accepts a card with no item in draft mode and refuses it as too few in publish mode', () => {
    const raw = block({ cards: [card(0, { items: [] })] });
    expect(parseBlocks([raw], 'draft')).toHaveProperty('blocks');
    expect(errorsOf([raw], 'publish')).toContainEqual({
      block: BLOCK,
      field: 'cards.0.items',
      code: 'too_few',
    });
  });
});

describe('acceptance test 8: what both modes refuse', () => {
  for (const mode of MODES) {
    describe(`in ${mode} mode`, () => {
      test('refuses nine cards as too many', () => {
        const raw = block({
          cards: Array.from({ length: RULE_CARDS_COUNT.max + 1 }, (_, at) => card(at)),
        });
        expect(errorsOf([raw], mode)).toContainEqual({
          block: BLOCK,
          field: 'cards',
          code: 'too_many',
        });
      });

      test('refuses sixteen items as too many', () => {
        const raw = block({
          cards: [
            card(0, {
              items: Array.from({ length: RULE_ITEMS_COUNT.max + 1 }, (_, i) => item(0, i)),
            }),
          ],
        });
        expect(errorsOf([raw], mode)).toContainEqual({
          block: BLOCK,
          field: 'cards.0.items',
          code: 'too_many',
        });
      });

      test.each(['warn', 'DO', '', 'maybe'])('refuses the unknown tone "%s" as type', (tone) => {
        const errors = errorsOf([block({ cards: [card(0, { tone })] })], mode);
        expect(errors).toContainEqual({ block: BLOCK, field: 'cards.0.tone', code: 'type' });
      });

      test.each([
        '',
        'i',
        'i012345678',
        'i01234567890',
        'b0123456789',
        'I0123456789',
        'i01234567-9',
      ])('refuses the item key "%s" as type, naming the field', (key) => {
        const raw = block({ cards: [card(0, { items: [{ key, text: T('Be kind') }] })] });
        expect(errorsOf([raw], mode)).toContainEqual({
          block: BLOCK,
          field: 'cards.0.items.0.key',
          code: 'type',
        });
      });

      test('refuses an item without a key', () => {
        const raw = block({ cards: [card(0, { items: [{ text: T('Be kind') }] })] });
        expect(errorsOf([raw], mode).some((e) => e.field.startsWith('cards.0.items.0'))).toBe(true);
      });

      test('refuses two items with one key in one card, as duplicate_key', () => {
        const raw = block({
          cards: [card(0, { items: [item(0, 0), item(0, 0, T('Another'))] })],
        });
        const errors = errorsOf([raw], mode);
        expect(
          errors.some(
            (e) =>
              e.block === BLOCK &&
              e.code === 'duplicate_key' &&
              e.field.startsWith('cards.0.items.') &&
              e.field.endsWith('.key'),
          ),
        ).toBe(true);
      });

      test('refuses two items with one key in two cards of the block, as duplicate_key', () => {
        const raw = block({
          cards: [card(0, { items: [item(0, 0)] }), card(1, { items: [item(0, 0, T('Other'))] })],
        });
        const errors = errorsOf([raw], mode);
        expect(
          errors.some(
            (e) =>
              e.block === BLOCK &&
              e.code === 'duplicate_key' &&
              e.field.startsWith('cards.') &&
              e.field.endsWith('.key'),
          ),
        ).toBe(true);
      });

      test('names a duplicate item key as duplicate_key when another field of the block fails too', () => {
        // The block holds two faults at once: a title over its limit and a key met a second time.
        const raw = block({
          cards: [
            card(0, { title: T('t'.repeat(HEADING_MAX + 1)), items: [item(0, 0)] }),
            card(1, { items: [item(0, 0, T('Other'))] }),
          ],
        });
        const errors = errorsOf([raw], mode);
        expect(errors).toContainEqual({
          block: BLOCK,
          field: 'cards.0.title.en',
          code: 'too_long',
        });
        expect(errors).toContainEqual({
          block: BLOCK,
          field: 'cards.1.items.0.key',
          code: 'duplicate_key',
        });
      });

      test('refuses an unknown field of a card', () => {
        const raw = block({ cards: [card(0, { colour: 'red' })] });
        expect(errorsOf([raw], mode).some((e) => e.field.startsWith('cards.0'))).toBe(true);
      });

      for (const locale of LOCALES) {
        test(`refuses markup in an item text in ${locale}, naming the field`, () => {
          const text = locale === 'en' ? { en: 'a <b>x' } : { en: 'Ok', [locale]: 'a <b>x' };
          const raw = block({ cards: [card(0, { items: [item(0, 0, text)] })] });
          expect(errorsOf([raw], mode)).toContainEqual({
            block: BLOCK,
            field: `cards.0.items.0.text.${locale}`,
            code: 'markup',
          });
        });

        test(`refuses a line break in an item text in ${locale}, as a one-line text does`, () => {
          const broken = 'Arrive early\nand rested';
          const text = locale === 'en' ? { en: broken } : { en: 'Ok', [locale]: broken };
          const raw = block({ cards: [card(0, { items: [item(0, 0, text)] })] });
          expect(errorsOf([raw], mode)).toContainEqual({
            block: BLOCK,
            field: `cards.0.items.0.text.${locale}`,
            code: 'control_character',
          });
        });

        test(`refuses markup in a title in ${locale}, naming the field`, () => {
          const title = locale === 'en' ? { en: '<i>T' } : { en: 'Ok', [locale]: '<i>T' };
          expect(errorsOf([block({ cards: [card(0, { title })] })], mode)).toContainEqual({
            block: BLOCK,
            field: `cards.0.title.${locale}`,
            code: 'markup',
          });
        });
      }
    });
  }
});

describe('acceptance test 8: the limits of the texts, counted in code points', () => {
  const LIMITS = [
    {
      name: 'a title',
      max: HEADING_MAX,
      path: 'cards.0.title',
      make: (text: Raw): Raw => block({ cards: [card(0, { title: text })] }),
    },
    {
      name: 'an item text',
      max: SENTENCE_MAX,
      path: 'cards.0.items.0.text',
      make: (text: Raw): Raw => block({ cards: [card(0, { items: [item(0, 0, text)] })] }),
    },
    {
      name: 'the heading',
      max: HEADING_MAX,
      path: 'heading',
      make: (text: Raw): Raw => block({ heading: text }),
    },
  ];

  test('a title is held to 40 and a text to 120', () => {
    expect(HEADING_MAX).toBe(40);
    expect(SENTENCE_MAX).toBe(120);
  });

  for (const limit of LIMITS) {
    describe(limit.name, () => {
      for (const locale of LOCALES) {
        for (const sample of ['native', 'emoji'] as const) {
          test(`is accepted at ${limit.max} code points (${locale}, ${sample})`, () => {
            const raw = limit.make(textOf(locale, sample, limit.max));
            expect(parseBlocks([raw], 'publish')).toHaveProperty('blocks');
          });

          for (const mode of MODES) {
            test(`is refused at ${limit.max + 1} code points in ${mode} mode (${locale}, ${sample})`, () => {
              const raw = limit.make(textOf(locale, sample, limit.max + 1));
              expect(errorsOf([raw], mode)).toContainEqual({
                block: BLOCK,
                field: `${limit.path}.${locale}`,
                code: 'too_long',
              });
            });
          }
        }
      }
    });
  }
});

describe('acceptance test 9: missingTranslations of a rule_cards block', () => {
  const parsed = (raw: Raw[]): Blocks => accepted(raw, 'draft');
  const full = (text: string): Raw => ({ en: text, ro: text, es: text });

  test('lists nothing when the heading, every title and every text have the three languages', () => {
    const raw = block({
      heading: full('Rules'),
      cards: [card(0, { title: full('Do'), items: [item(0, 0, full('Be kind'))] })],
    });
    expect(missingTranslations(parsed([raw]))).toEqual([]);
  });

  test('names the heading, each title and each item text by its path, Romanian before Spanish', () => {
    const raw = block({
      heading: T('Rules'),
      cards: [
        card(0, { title: T('Do'), items: [item(0, 0, T('One')), item(0, 1, T('Two'))] }),
        card(1, { title: T("Don't"), items: [item(1, 0, T('Three'))] }),
      ],
    });
    const at = (field: string): Raw[] => [
      { block: BLOCK, field, locale: 'ro' },
      { block: BLOCK, field, locale: 'es' },
    ];
    expect(missingTranslations(parsed([raw]))).toEqual([
      ...at('heading'),
      ...at('cards.0.title'),
      ...at('cards.0.items.0.text'),
      ...at('cards.0.items.1.text'),
      ...at('cards.1.title'),
      ...at('cards.1.items.0.text'),
    ]);
  });

  test('names only the language a text lacks', () => {
    const raw = block({
      heading: full('Rules'),
      cards: [
        card(0, { title: { en: 'Do', ro: 'Fă' }, items: [item(0, 0, full('One'))] }),
        card(1, {
          title: full('Bring'),
          items: [item(1, 0, full('Two')), item(1, 1, { en: 'Three', es: 'Tres' })],
        }),
      ],
    });
    expect(missingTranslations(parsed([raw]))).toEqual([
      { block: BLOCK, field: 'cards.0.title', locale: 'es' },
      { block: BLOCK, field: 'cards.1.items.1.text', locale: 'ro' },
    ]);
  });

  test('names a blank Romanian text as missing', () => {
    const raw = block({
      heading: full('Rules'),
      cards: [
        card(0, { title: full('Do'), items: [item(0, 0, { en: 'One', ro: '  ', es: 'Uno' })] }),
      ],
    });
    expect(missingTranslations(parsed([raw]))).toEqual([
      { block: BLOCK, field: 'cards.0.items.0.text', locale: 'ro' },
    ]);
  });

  test('names no heading when the block has none', () => {
    const raw = block({
      cards: [card(0, { title: full('Do'), items: [item(0, 0, full('One'))] })],
    });
    expect(missingTranslations(parsed([raw]))).toEqual([]);
  });
});
