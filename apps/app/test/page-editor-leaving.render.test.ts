// docs/slices/P1-22.md, repair 8, as the server draws it: the sheet of the page editor that asks before typed text is
// left is on the page once, in a template that only a script opens; each block says to whoever has no script that it is
// saved before another is opened; and the form of a refused save, whose words are stored nowhere, is marked as not
// saved. What the script does with them is held in a browser (tests/e2e/specs/page-editor-rules.spec.ts).
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import type { Block } from '@platform/content/blocks';
import { type Locale, translator } from '@platform/i18n';

import BlockCard from '../src/components/page-editor/BlockCard.astro';
import { blockValues, type Values } from '../src/components/page-editor/form.ts';
import { postedValues } from '../src/components/staff/form.ts';

const LOCALES = ['en', 'ro', 'es'] as const satisfies readonly Locale[];

const BLOCKS: readonly Block[] = [
  { key: 'bexamplehr1', type: 'hero', headline: { en: 'Example headline' } },
  { key: 'bexamplegl1', type: 'gallery', heading: { en: 'Example pictures' } },
];

/** The card of one of the blocks, with the values of its form. */
async function card(index: number, locale: Locale = 'en', values?: Values): Promise<string> {
  const block = BLOCKS[index];
  if (block === undefined) throw new Error(`No block ${String(index)}`);
  const container = await AstroContainer.create();
  return container.renderToString(BlockCard, {
    request: new Request('https://app.example.org/admin/pages/home'),
    props: {
      page: 'home',
      block,
      place: index + 1,
      previous: BLOCKS[index - 1]?.type,
      last: index === BLOCKS.length - 1,
      room: true,
      expected: 3,
      values: values ?? blockValues(block),
      faults: new Map(),
      assets: new Map(),
      routes: [],
      locale,
      url: new URL('https://app.example.org/admin/pages/home'),
      self: '/admin/pages/home',
      open: false,
      seeksMissing: false,
    },
  });
}

const templates = (markup: string): string[] =>
  [...markup.matchAll(/<template data-leaving>([\s\S]*?)<\/template>/g)].map(
    ([, inner = '']) => inner,
  );
const buttons = (markup: string): string[] =>
  [...markup.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)]
    .map(([, inner = '']) => inner.replace(/<[^>]+>/g, '').trim())
    .filter((words) => words !== '');
/** The tag of the form that saves the block. */
const saves = (markup: string): string => /<form\b[^>]*-save"[^>]*>/.exec(markup)?.[0] ?? '';

describe('the sheet before typed text is left', () => {
  test('the first block alone brings it, in a template, with its script', async () => {
    const [first, second] = [await card(0), await card(1)];
    expect(templates(first)).toHaveLength(1);
    expect(first.match(/<script\b/g)).toHaveLength(1);
    expect(templates(second)).toHaveLength(0);
    expect(second).not.toMatch(/<script\b/);
    // Outside the template there is no sheet: without the script nothing of it is on the page.
    expect(first.replace(/<template\b[\s\S]*?<\/template>/g, '')).not.toContain('pk-question');
  });

  test('it has three answers in each language, each a button of at most 18 characters', async () => {
    for (const locale of LOCALES) {
      const t = translator(locale);
      const [sheet = ''] = templates(await card(0, locale));
      const answers = buttons(sheet);
      expect(answers, locale).toEqual([
        t('content.leave.drop'),
        t('content.button.save'),
        t('content.leave.keep'),
      ]);
      for (const answer of answers) expect(answer.length, answer).toBeLessThanOrEqual(18);
      // The hole for the name of the part is the script's to fill.
      expect(t('content.leave.title'), locale).toContain('{part}');
      expect(sheet, locale).toContain(t('content.leave.title'));
      // What the script says beside Save when the server cannot be reached.
      expect(sheet, locale).toContain(`data-no-answer="${t('complete.noAnswer')}"`);
    }
  });
});

describe('a block and what is not saved in it', () => {
  test('without a script each block says that it is saved before another is opened', async () => {
    for (const locale of LOCALES) {
      const words = translator(locale)('content.leave.alone');
      for (const index of BLOCKS.keys()) {
        const markup = await card(index, locale);
        const [, inner = ''] = /<noscript>([\s\S]*?)<\/noscript>/.exec(markup) ?? [];
        expect(inner.replace(/<[^>]+>/g, '').trim(), locale).toBe(words);
        expect(markup.split(words), locale).toHaveLength(2);
      }
    }
  });

  test('a form drawn from the draft is not marked, and one drawn with a refused post is', async () => {
    expect(saves(await card(1))).not.toContain('data-unsaved');
    const post = new URLSearchParams([
      ['action', 'save'],
      ['expected', '3'],
      ['block', 'bexamplegl1'],
      ['heading.en', '<b>Example</b>'],
    ]);
    const refused = await card(1, 'en', postedValues(post));
    expect(saves(refused)).toContain('data-unsaved');
    expect(refused).toContain(translator('en')('content.leave.unsaved'));
  });
});
