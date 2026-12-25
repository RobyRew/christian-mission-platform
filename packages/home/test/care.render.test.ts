// "Who looks after you" (docs/slices/P1-22.md, 3.14): the promises an editor wrote, and the people who keep them. What
// nobody wrote is not drawn, and no place stands beside a person. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';

import type { Block, PeopleBlock, RuleCardsBlock } from '@platform/content/blocks';
import type { PublicImage } from '@platform/content/public';
import { translator } from '@platform/i18n';

import HomePage from '../src/components/HomePage.astro';

const PROMISES: RuleCardsBlock = {
  key: 'bcare000001',
  type: 'rule_cards',
  cards: [
    {
      tone: 'do',
      title: { en: 'Two leaders in every team' },
      items: [
        { key: 'iaaaaaaaaaa', text: { en: 'Both trained.' } },
        { key: 'ibbbbbbbbbb', text: { en: 'A second line.' } },
      ],
    },
    { tone: 'do', title: { en: 'Nobody goes alone' }, items: [] },
  ],
};
const PEOPLE: PeopleBlock = {
  key: 'bpeople0001',
  type: 'people',
  people: [
    {
      name: 'Dr. Dan Quill',
      role: { en: 'Director' },
      region: { en: 'Harrowgate village' },
      contact: 'organisation',
    },
    { name: 'Mara Quill', role: { en: 'Programme' }, contact: 'volunteering' },
  ],
};

async function draw(
  blocks: readonly Block[],
  extra: Record<string, unknown> = {},
): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(HomePage, {
    props: {
      blocks,
      images: new Map<string, PublicImage>(),
      season: null,
      regions: [],
      locale: 'en',
      acceptLanguage: null,
      links: { signIn: 'https://app.example.test/auth/sign-in' },
      routes: ['organisation'],
      organisation: 'Lantern Hollow Fellowship',
      src: (name: string) => `/files/${name}`,
      now: new Date('2027-04-02T03:55:55Z'),
      ...extra,
    },
    partial: true,
  });
}

describe('who looks after you', () => {
  it('draws each promise with one line under it, and the people', async () => {
    const markup = await draw([PEOPLE, PROMISES]);
    expect(markup).toContain(translator('en')('home.care.heading'));
    for (const words of ['Two leaders in every team', 'Both trained.', 'Nobody goes alone']) {
      expect(markup).toContain(words);
    }
    expect(markup).not.toContain('A second line.');
    for (const words of ['Dr. Dan Quill', 'Director', 'Mara Quill'])
      expect(markup).toContain(words);
  });

  it('puts no place beside a person', async () => {
    expect(await draw([PROMISES, PEOPLE])).not.toContain('Harrowgate');
    // Nor where the people stand without the promises, as a part of the editor's own.
    const alone = await draw([PEOPLE]);
    expect(alone).toContain('Dr. Dan Quill');
    expect(alone).not.toContain('Harrowgate');
  });

  it('leads to whoever answers a subject the form offers, and to nobody else', async () => {
    const markup = await draw([PROMISES, PEOPLE]);
    expect(markup.match(/href="\/about\?to=[^"]*"/g)).toEqual([
      'href="/about?to=organisation#write"',
    ]);
    expect(markup).toContain('Write to Dan');
    expect(await draw([PROMISES, PEOPLE], { routes: [] })).not.toContain('/about?to=');
  });

  it('is not there without a promise, and says nothing in its place', async () => {
    for (const blocks of [[], [PEOPLE], [{ ...PROMISES, cards: [] }]]) {
      const markup = await draw(blocks);
      expect(markup).not.toContain('data-home-care');
      expect(markup).not.toContain(translator('en')('home.care.heading'));
    }
  });
});
