// "Who looks after you" (docs/slices/P1-22.md, 3.14): the promises an editor wrote, and the people who keep them, each
// with what they do and the region written for them (P-300: a region, which the editor lets be no village). What nobody
// wrote is not drawn. Every name is invented.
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
      region: { en: 'Southern Lowlands' },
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

  it('draws the region written for a person after what they do, and nothing where there is none', async () => {
    const words = (markup: string): string =>
      markup
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/ ,/g, ',');
    const markup = words(await draw([PROMISES, PEOPLE]));
    expect(markup).toContain('Dr. Dan Quill Director, Southern Lowlands');
    expect(markup).toContain('Mara Quill Programme');
    expect(markup).not.toMatch(/Programme ?,/);
    // The people without the promises are a part of the editor's own, and their region stands there too.
    expect(words(await draw([PEOPLE]))).toContain('Southern Lowlands');
  });

  it('says that a region without words in the page’s language is English', async () => {
    const markup = await draw([PROMISES, PEOPLE], { locale: 'ro' });
    expect(markup).toMatch(/<span lang="en">\s*Southern Lowlands\s*<\/span>/);
  });

  it('has the way to write to a person right after that person, before the next one', async () => {
    const markup = await draw([PROMISES, PEOPLE], { routes: ['organisation', 'volunteering'] });
    const order = [
      'Dr. Dan Quill',
      '/about?to=organisation',
      'Mara Quill',
      '/about?to=volunteering',
    ];
    const places = order.map((words) => markup.indexOf(words));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((one, other) => one - other));
  });

  it('keeps a person and the way to write to them in one item, so the list counts its people', async () => {
    const markup = await draw([PROMISES, PEOPLE], { routes: ['organisation', 'volunteering'] });
    const items = [...markup.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map(
      ([, inner = '']) => inner,
    );
    const people = items.filter((inner) => inner.includes('Quill'));
    expect(people).toHaveLength(2);
    expect(people.map((inner) => /\/about\?to=[a-z]+/.exec(inner)?.[0])).toEqual([
      '/about?to=organisation',
      '/about?to=volunteering',
    ]);
    expect(items).toHaveLength(PROMISES.cards.length + PEOPLE.people.length);
  });

  it('leads to whoever answers a subject the form offers, and to nobody else', async () => {
    const markup = await draw([PROMISES, PEOPLE]);
    expect(markup.match(/href="\/about\?to=[^"]*"/g)).toEqual([
      'href="/about?to=organisation#write"',
    ]);
    expect(markup).toContain('Write to Dan');
    expect(await draw([PROMISES, PEOPLE], { routes: [] })).not.toContain('/about?to=');
  });

  it('holds to the same where the people stand without the promises, as a part of the editor’s own', async () => {
    const markup = await draw([PEOPLE]);
    expect(markup).toContain('Mara Quill');
    expect(markup.match(/href="\/about\?to=[^"]*"/g)).toEqual([
      'href="/about?to=organisation#write"',
    ]);
    expect(markup).toContain('Write to Dan');
    expect(await draw([PEOPLE], { routes: [] })).not.toContain('/about?to=');
  });

  it('is not there without a promise, and says nothing in its place', async () => {
    for (const blocks of [[], [PEOPLE], [{ ...PROMISES, cards: [] }]]) {
      const markup = await draw(blocks);
      expect(markup).not.toContain('data-home-care');
      expect(markup).not.toContain(translator('en')('home.care.heading'));
    }
  });
});
