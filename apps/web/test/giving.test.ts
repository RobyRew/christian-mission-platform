/**
 * What the page Donate draws of an editor's blocks (docs/slices/P1-22.md, 3.14): the order of its parts, their
 * addresses, "Other ways to give" with and without a donate button, and the line under "Come with us". Every text
 * is invented.
 */
import { describe, expect, test } from 'vitest';

import type { Block, RichTextBlock } from '@platform/content/blocks';
import { LOCALES } from '@platform/i18n';

import { DOES_ID, givingPage, type GivingSection, joinLine } from '@platform/home/pages/giving.ts';

const DONATE: Block = {
  key: 'bdonate0001',
  type: 'donate',
  sentence: { en: 'An invented sentence about giving.' },
  link: { label: { en: 'Other ways to give' }, href: '/get-involved#bother00001' },
};
const OTHER: RichTextBlock = {
  key: 'bother00001',
  type: 'rich_text',
  body: { en: '## Other ways to give\n\nBy bank transfer.' },
};
const DOES: RichTextBlock = {
  key: 'bdoes000001',
  type: 'rich_text',
  body: { en: 'It pays for an invented bus.' },
};
const APPLY: Block = {
  key: 'bapply00001',
  type: 'call_to_action',
  line: { en: 'Come along this summer' },
  action: { kind: 'apply' },
};

const page = (blocks: Block[], donates = true): ReturnType<typeof givingPage> =>
  givingPage(blocks, { locale: 'en', values: undefined, donates });
/** The address of each section, or its kind. */
const order = (sections: readonly GivingSection[]): string[] =>
  sections.map((section) => (section.kind === 'text' ? section.id : section.kind));

describe('the parts of Donate', () => {
  test('are what a gift does, then the other ways, in the editor’s order', () => {
    expect(order(page([DONATE, DOES, OTHER]).sections)).toEqual([DOES_ID, 'other']);
    expect(page([DONATE, DOES, OTHER]).donate).toBe(DONATE);
  });

  test('put the other ways first on a site without a donate button', () => {
    expect(order(page([DONATE, DOES, OTHER], false).sections)).toEqual(['other', DOES_ID]);
  });

  test('leave out what nobody has written', () => {
    const empty: RichTextBlock = { ...DOES, body: { en: '## What a gift does' } };
    expect(order(page([DONATE, empty]).sections)).toEqual([]);
    const open: RichTextBlock = { ...DOES, body: { en: 'By {season.registration_closes_on}.' } };
    expect(order(page([DONATE, open]).sections)).toEqual([]);
    const only: RichTextBlock = { ...OTHER, body: { en: '## Other ways to give' } };
    expect(order(page([DONATE, only]).sections)).toEqual([]);
  });

  test('give the first text the address of the page, and the next ones their own', () => {
    const second: RichTextBlock = {
      key: 'bsecond0001',
      type: 'rich_text',
      body: { en: '## One\n\nWords.\n\n## Two\n\nWords.' },
    };
    expect(order(page([DOES, second]).sections)).toEqual([DOES_ID, 'bsecond0001', 'bsecond0001-2']);
  });

  test('take the heading of the other ways off, which the page writes, and ask for a question', () => {
    const [section] = page([DONATE, OTHER]).sections;
    if (section?.kind !== 'other' || section.ways.kind !== 'text') throw new Error('no other ways');
    expect(section.ways.block).toMatchObject({ key: OTHER.key, body: { en: 'By bank transfer.' } });
    expect(section.ways.asks).toBe(true);
  });

  /** The other ways of a page whose text is `body`, drawn in `locale`. */
  const waysOf = (body: RichTextBlock['body'], locale: 'en' | 'ro' | 'es' = 'en') => {
    const { sections } = givingPage([DONATE, { ...OTHER, body }], {
      locale,
      values: undefined,
      donates: true,
    });
    const [section] = sections;
    if (section?.kind !== 'other' || section.ways.kind !== 'text') throw new Error('no other ways');
    return section.ways;
  };

  test('take their name from the heading that stands over the whole text', () => {
    expect(waysOf({ en: '## By bank transfer\n\nAn invented account.' })).toMatchObject({
      name: 'By bank transfer',
      block: { body: { en: 'An invented account.' } },
    });
    const both =
      '## Ways besides\n\n## By bank transfer\n\nAn account.\n\n## With things\n\nPaint.';
    expect(waysOf({ en: both })).toMatchObject({
      name: 'Ways besides',
      block: { body: { en: '### By bank transfer\n\nAn account.\n\n### With things\n\nPaint.' } },
    });
  });

  test('keep the heading of each way where the text opens with one of several, below the name of the part', () => {
    const several =
      '## By bank transfer\n\nAn invented account.\n\n## With things\n\nPaint and paper.';
    const below = { name: null, block: { body: { en: several.replaceAll('## ', '### ') } } };
    expect(waysOf({ en: several })).toMatchObject(below);
    // The page's own name before them is not said a second time.
    expect(waysOf({ en: `## Other ways to give\n\n${several}` })).toMatchObject(below);
  });

  test('know their name in the language the text is written in', () => {
    // English stands in: its heading is the name the page writes in Romanian.
    expect(waysOf(OTHER.body, 'ro')).toMatchObject({ name: null, lang: 'en' });
    const spanish = { ...OTHER.body, es: '## Otras formas de dar\n\nPor transferencia.' };
    expect(waysOf(spanish, 'es')).toMatchObject({ name: 'Otras formas de dar', lang: undefined });
  });

  test('give the head the quiet link of the hero, and none to an address the site refuses', () => {
    const hero = (href: string): Block => ({
      key: 'bhero000001',
      type: 'hero',
      headline: { en: 'Give a week' },
      link: { label: { en: 'How we spend it' }, href },
    });
    const drawn = givingPage([hero('/about')], { locale: 'ro', values: undefined, donates: true });
    expect(drawn.link).toEqual({ href: '/about', label: 'How we spend it', lang: 'en' });
    expect(page([hero('javascript:alert(1)')]).link).toBeUndefined();
    expect(page([DONATE]).link).toBeUndefined();
  });

  test.each(['/contact', '/about#write', '/about'])(
    'do not ask for a question again where the text leads to %s',
    (href) => {
      const block: RichTextBlock = { ...OTHER, body: { en: `Write [to us](${href}).` } };
      const [section] = page([DONATE, block]).sections;
      expect(section).toMatchObject({ kind: 'other', ways: { kind: 'text', asks: false } });
    },
  );

  test('link to the other ways where they stand on another page', () => {
    const away: Block = {
      ...DONATE,
      link: { label: { en: 'By transfer' }, href: '/about#bways000001' },
    };
    expect(page([away]).sections).toEqual([
      {
        kind: 'other',
        ways: {
          kind: 'link',
          href: '/about#bways000001',
          label: 'By transfer',
          lang: undefined,
        },
      },
    ]);
    const refused: Block = {
      ...DONATE,
      link: { label: { en: 'By transfer' }, href: 'javascript:alert(1)' },
    };
    expect(page([refused]).sections).toEqual([]);
  });

  test('draw no call to apply or to give: its words name the line, in the language of the page', () => {
    const give: Block = { ...APPLY, key: 'bgive000001', action: { kind: 'donate' } };
    const drawn = page([DONATE, APPLY, give]);
    expect(drawn.sections).toEqual([]);
    expect(drawn.call).toBe('Come along this summer');
    const romanian = givingPage([APPLY], { locale: 'ro', values: undefined, donates: true });
    expect(romanian.call).toBeNull();
  });

  test('keep every other block, those that nothing parts together', () => {
    const steps = { key: 'bsteps00001', type: 'steps', steps: [] } as unknown as Block;
    const questions = { key: 'bquest00001', type: 'questions', items: [] } as unknown as Block;
    const { sections } = page([DONATE, steps, questions, DOES]);
    expect(sections[0]).toEqual({ kind: 'blocks', blocks: [steps, questions] });
    expect(order(sections)).toEqual(['blocks', DOES_ID]);
  });
});

describe('the line under "Come with us"', () => {
  test('says the season’s age and its last day, without the year', () => {
    const season = { statedAge: 16, registrationClosesOn: '2027-05-31' };
    expect(joinLine(season, 'en')).toBe('From 16 years. Applications are open until 31 May.');
    expect(joinLine(season, 'ro')).toBe('De la 16 ani. Înscrierile sunt deschise până pe 31 mai.');
    expect(joinLine(season, 'es')).toBe(
      'A partir de 16 años. Las inscripciones están abiertas hasta el 31 de mayo.',
    );
  });

  test('leaves out what the season does not say', () => {
    for (const locale of LOCALES) {
      expect(joinLine({ statedAge: null, registrationClosesOn: null }, locale)).toBeNull();
      expect(joinLine({ statedAge: 16, registrationClosesOn: null }, locale)).not.toMatch(
        /\d{2}.*\d/,
      );
      expect(
        joinLine({ statedAge: null, registrationClosesOn: '2027-05-31' }, locale),
      ).not.toContain('16');
    }
  });
});
