// docs/slices/P1-22.md, 3.14: the home page holds five questions, whatever number an editor wrote (ten fit in a block).
// Those that can be read are counted, over all the blocks of the page together.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';

import type { Block, QuestionsBlock } from '@platform/content/blocks';
import { type PublicImage } from '@platform/content/public';

import HomePage from '../src/components/HomePage.astro';

const item = (name: string, answer = 'An answer.'): QuestionsBlock['items'][number] => ({
  question: { en: `Question ${name}?` },
  answer: { en: answer },
});
const block = (key: string, items: QuestionsBlock['items']): QuestionsBlock => ({
  key,
  type: 'questions',
  heading: { en: 'Before you ask' },
  items,
});

/** The questions the page draws, in their order. */
async function asked(blocks: readonly Block[]): Promise<string[]> {
  const container = await AstroContainer.create();
  const markup = await container.renderToString(HomePage, {
    props: {
      blocks,
      images: new Map<string, PublicImage>(),
      season: null,
      regions: [],
      locale: 'en',
      acceptLanguage: null,
      links: { signIn: 'https://app.example.test/' },
      organisation: 'Lantern Hollow Fellowship',
      src: (name: string) => `/files/${name}`,
      now: new Date('2027-04-02T03:55:55Z'),
    },
    partial: true,
  });
  return [...markup.matchAll(/Question (\w+)\?/g)].map(([, name]) => name ?? '');
}

describe('the questions of the home page', () => {
  it('are the first five of the block', async () => {
    const names = ['one', 'two', 'three', 'four', 'five', 'six', 'seven'];
    expect(
      await asked([
        block(
          'bques000001',
          names.map((name) => item(name)),
        ),
      ]),
    ).toEqual(names.slice(0, 5));
  });

  it('are five that can be read: one whose answer waits for a day takes no place', async () => {
    const items = [
      item('one'),
      item('blank', 'By {season.answers_by}.'),
      item('two'),
      item('three'),
      item('four'),
      item('five'),
      item('six'),
    ];
    expect(await asked([block('bques000001', items)])).toEqual([
      'one',
      'two',
      'three',
      'four',
      'five',
    ]);
  });

  it('are five of two blocks together, and a block left with none is not drawn', async () => {
    const first = block(
      'bques000001',
      ['one', 'two', 'three', 'four'].map((name) => item(name)),
    );
    const second = block(
      'bques000002',
      ['five', 'six'].map((name) => item(name)),
    );
    const third = block('bques000003', [item('seven')]);
    expect(await asked([first, second, third])).toEqual(['one', 'two', 'three', 'four', 'five']);
  });
});
