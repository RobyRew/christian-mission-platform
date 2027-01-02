// The page in the editor's frame (docs/slices/P1-23.md, section 4, Website; docs/hardening.md, "The page in our own
// frame"), at `/admin/pages/[key]/canvas`: the draft's words drawn by the site's components, each part on a card that
// opens it, and nothing of the page that works. The store is stood in for and every value is invented; its one header is
// held over HTTP by page-editor.integration.test.ts.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Block, PageKey } from '@platform/content/blocks';
import { currentRevision, getDraft, getRevision, type Revision } from '@platform/content/store';
import { translator } from '@platform/i18n';
import type * as Store from '@platform/season/store';
import { listCosts, listRegions, listSeasons, listWords } from '@platform/season/store';

import { cardsOf, drawsNothing, isBegun } from '../src/components/page-editor/canvas-cards.ts';
import { partName } from '../src/components/page-editor/words.ts';
import CanvasPage from '../src/pages/admin/pages/[key]/canvas.astro';

import { attributesOf, tags, textOf } from './support/markup.ts';
import {
  REGIONS,
  SEASON_ID,
  settingsLocals,
  settingsSeason,
} from './support/season-settings-world.ts';

vi.mock('@platform/content/store', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  currentRevision: vi.fn(),
  getDraft: vi.fn(),
  getRevision: vi.fn(),
}));
vi.mock('@platform/season/store', async (importOriginal) => ({
  ...(await importOriginal<typeof Store>()),
  listCosts: vi.fn(),
  listRegions: vi.fn(),
  listSeasons: vi.fn(),
  listWords: vi.fn(),
}));

const APP_ORIGIN = 'https://app.example.org';
const PERMISSION = /^(?!platform\.)[a-z_]+\.[a-z_]+$/;
const t = translator('en');
const TEXT = 'bexampletx1';
const HEADED = 'bexamplehr1';
const VOICES = 'bexamplets1';

const WORDS: Block = {
  key: TEXT,
  type: 'rich_text',
  body: {
    en: 'Example words of the draft, with [a link](https://elsewhere.example.org/).',
    ro: 'Cuvinte exemplu ale ciornei.',
  },
};
const OPENING: Block = {
  key: HEADED,
  type: 'hero',
  headline: { en: 'Example headline', ro: 'Titlu exemplu' },
};
const EMPTY: Block = { key: TEXT, type: 'rich_text', body: { en: '' } };
const FED: Block = { key: VOICES, type: 'testimonials', heading: { en: 'Example voices' } };

function revision(blocks: Block[], over: Partial<Revision> = {}): Revision {
  return {
    id: '5eed0098-0000-4000-8000-0000000000e1',
    pageKey: 'about',
    number: 2,
    status: 'draft',
    version: 7,
    blocks,
    leftOut: [],
    createdAt: new Date('2026-12-01T09:00:00Z'),
    updatedAt: new Date('2026-12-02T09:00:00Z'),
    publishedAt: null,
    ...over,
  };
}

beforeEach(() => {
  vi.mocked(getDraft)
    .mockReset()
    .mockResolvedValue(revision([OPENING, WORDS, FED]));
  vi.mocked(currentRevision)
    .mockReset()
    .mockResolvedValue(revision([{ ...WORDS, body: { en: 'Example words visitors see.' } }]));
  vi.mocked(getRevision)
    .mockReset()
    .mockImplementation((_client, _key, number) =>
      Promise.resolve(
        number === 1
          ? revision([{ ...WORDS, body: { en: 'Example words of version one.' } }])
          : null,
      ),
    );
  vi.mocked(listSeasons)
    .mockReset()
    .mockResolvedValue([settingsSeason({ state: 'announced' })]);
  vi.mocked(listWords)
    .mockReset()
    .mockResolvedValue([
      {
        state: 'announced',
        headline: { en: 'Example camps are coming' },
        sentence: null,
      },
      {
        state: 'thanks',
        headline: { en: 'Example thanks to all' },
        sentence: null,
      },
    ]);
  vi.mocked(listCosts).mockReset().mockResolvedValue([]);
  vi.mocked(listRegions).mockReset().mockResolvedValue(REGIONS);
});

async function draw(
  search = '',
  { key = 'about', persona = 'editor' }: { key?: string; persona?: string } = {},
): Promise<{ status: number; body: string; purposes: string[] }> {
  const url = new URL(`/admin/pages/${key}/canvas${search}`, APP_ORIGIN);
  const purposes: string[] = [];
  const base = settingsLocals({ persona, given: 'Dora', family: 'Exemplu' });
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(CanvasPage, {
    request: new Request(url),
    params: { key },
    locals: {
      ...base,
      services: () => {
        const query = (_text: unknown, values: unknown[] = []): Promise<unknown> => {
          // The permission a transaction is opened with is a value of the statement that opens it.
          purposes.push(...values.filter((value) => PERMISSION.test(String(value))).map(String));
          return Promise.resolve({ rows: [], rowCount: 0 });
        };
        const connect = (): Promise<object> => Promise.resolve({ query, release: () => undefined });
        return { ...base.services(), pool: { query, connect } } as unknown as ReturnType<
          typeof base.services
        >;
      },
    },
    partial: false,
  });
  return { status: response.status, body: await response.text(), purposes };
}

/** What of some markup is not inside an element that is `inert`: what a finger, a key and a screen reader reach. */
function reachable(markup: string): string {
  const pieces: string[] = [];
  let depth = 0;
  let from = 0;
  for (const found of markup.matchAll(/<(\/?)div\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    if (depth === 0) {
      if (found[1] !== '' || !attributesOf(found[2] ?? '').has('inert')) continue;
      pieces.push(markup.slice(from, found.index));
      depth = 1;
    } else {
      depth += found[1] === '' ? 1 : -1;
      if (depth === 0) from = found.index + found[0].length;
    }
  }
  expect(depth, 'every inert part is closed').toBe(0);
  pieces.push(markup.slice(from));
  return pieces.join('');
}

const hrefsOf = (markup: string): string[] =>
  tags(markup, 'a').map((tag) => tag.attributes.get('href') ?? '');

describe('the page in the frame', () => {
  test('shows the draft’s words in the language that is written in, and is read under content.manage', async () => {
    const english = await draw();
    expect(english.status).toBe(200);
    expect(textOf(english.body)).toContain('Example words of the draft');
    expect(textOf(english.body)).not.toContain('Example words visitors see.');
    expect([...new Set(english.purposes)]).toEqual(['content.manage']);
    expect(tags(english.body, 'html')[0]?.attributes.get('lang')).toBe('en');
    const romanian = await draw('?text=ro&lang=en');
    expect(textOf(romanian.body)).toContain('Cuvinte exemplu ale ciornei.');
    expect(tags(romanian.body, 'html')[0]?.attributes.get('lang')).toBe('ro');
  });

  test('shows the page as visitors have it where there is no draft', async () => {
    vi.mocked(getDraft).mockResolvedValue(null);
    expect(textOf((await draw()).body)).toContain('Example words visitors see.');
  });

  test('runs nothing, refreshes nothing and is found by no search engine', async () => {
    for (const key of ['about', 'home', 'get-involved', 'rules', 'contact', 'terms']) {
      const { body } = await draw('', { key });
      expect(body, key).not.toMatch(/<script\b|http-equiv|\son[a-z]+=|javascript:/i);
      expect(
        tags(body, 'meta').some(
          ({ attributes }) =>
            attributes.get('name') === 'robots' && attributes.get('content') === 'noindex',
        ),
        key,
      ).toBe(true);
    }
  });

  test('has one thing to press on each part, which opens it in the editor; what the part holds is out of reach', async () => {
    const { body } = await draw(`?part=${TEXT}&text=ro`);
    // The link the draft's words hold is drawn.
    expect(hrefsOf((await draw()).body)).toContain('https://elsewhere.example.org/');
    const within = reachable((await draw()).body);
    for (const name of ['form', 'button', 'input', 'select', 'textarea', 'iframe'])
      expect(tags(within, name), name).toEqual([]);
    expect(hrefsOf(within)).toHaveLength(3);
    expect(hrefsOf(within).every((href) => href.startsWith('/website/about?'))).toBe(true);
    const presses = tags(reachable(body), 'a');
    expect(presses.map((press) => press.attributes.get('aria-label'))).toEqual(
      [OPENING, WORDS, FED].map((block) => partName(t, block, 'en')),
    );
    for (const [index, press] of presses.entries()) {
      expect(press.attributes.get('target')).toBe('_top');
      const to = new URL(press.attributes.get('href') ?? '', APP_ORIGIN);
      expect([to.origin, to.pathname]).toEqual([APP_ORIGIN, '/website/about']);
      expect(to.searchParams.get('part')).toBe([HEADED, TEXT, VOICES][index]);
      expect(to.searchParams.get('text')).toBe('ro');
      expect(press.attributes.get('aria-current')).toBe(index === 1 ? 'true' : undefined);
    }
  });

  test('asks for no file of the site, so a page that is looked at leaves no trace there', async () => {
    for (const key of ['about', 'home']) {
      const { body } = await draw('', { key });
      for (const name of ['img', 'source', 'video', 'link'])
        for (const { attributes } of tags(body, name))
          for (const address of ['src', 'srcset', 'href'].flatMap(
            (each) => attributes.get(each) ?? [],
          ))
            expect(address, `${key}: ${name}`).toMatch(/^(?:\/|data:)/);
      expect(body, key).not.toContain('www.example.org');
    }
  });

  test('a part the site fills in says where it comes from, and an empty one says it is', async () => {
    vi.mocked(getDraft).mockResolvedValue(revision([EMPTY, FED]));
    const words = textOf((await draw()).body);
    expect(words).toContain(t('website.filled.published'));
    expect(words).toContain(t('website.empty'));
    vi.mocked(getDraft).mockResolvedValue(revision([]));
    expect(textOf((await draw()).body)).toContain(t('content.editor.empty'));
  });
});

describe('a version', () => {
  test('is drawn with its own words, and its parts lead nowhere', async () => {
    const { status, body } = await draw('?version=1');
    expect(status).toBe(200);
    expect(textOf(body)).toContain('Example words of version one.');
    expect(tags(reachable(body), 'a')).toEqual([]);
    expect(body).not.toContain('cv-grip');
  });

  test('that the page has not, or that is no number, is 404, and so is a page the site has not', async () => {
    for (const search of ['?version=9', '?version=0', '?version=x', '?version=']) {
      const { status, body } = await draw(search);
      expect(status, search).toBe(404);
      expect(textOf(body), search).not.toContain('Example words');
    }
    expect((await draw('', { key: 'example-page' })).status).toBe(404);
  });

  test('a store that fails is an answer of its own, with no word of the page', async () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.mocked(getDraft).mockRejectedValue(new Error('no connection'));
    const { status, body } = await draw();
    write.mockRestore();
    expect(status).toBeGreaterThanOrEqual(500);
    expect(textOf(body)).not.toContain('Example words');
  });
});

describe('Home', () => {
  const home = (search = '', persona = 'editor') => draw(search, { key: 'home', persona });

  test('opens with the words of the season in hand, in the state that is asked', async () => {
    expect(textOf((await home()).body)).toContain('Example camps are coming');
    expect(textOf((await home('?state=thanks')).body)).toContain('Example thanks to all');
    const between = textOf((await home('?state=none')).body);
    expect(between).toContain('Example headline');
    expect(between).not.toContain('Example camps are coming');
  });

  test('a season visitors were not told of is drawn for whoever prepares it alone', async () => {
    const next = settingsSeason({
      id: '5eed0001-0000-4000-8000-0000000000fe',
      slug: 'example-next',
      state: 'draft',
      featured: false,
    });
    vi.mocked(listSeasons).mockResolvedValue([settingsSeason({ state: 'announced' }), next]);
    for (const [persona, season] of [
      ['editor', SEASON_ID],
      ['director', next.id],
    ] as const) {
      vi.mocked(listWords).mockClear();
      await home(`?season=${next.id}`, persona);
      expect(vi.mocked(listWords).mock.calls[0]?.[1], persona).toBe(season);
    }
  });
});

describe('the cards of a page', () => {
  const ids = (key: PageKey, blocks: readonly Block[], state?: 'announced' | 'none'): string[] =>
    cardsOf(key, blocks, state).map((card) => card.id);

  test('stand in the order the parts were written in, and the opening keeps its place', () => {
    const cards = cardsOf('about', [OPENING, WORDS, FED]);
    expect(cards.map(({ id, shows, moves }) => [id, shows, moves])).toEqual([
      [HEADED, 'page', false],
      [TEXT, 'page', true],
      [VOICES, 'published', true],
    ]);
  });

  test('have no handle while one alone could move: it has no other to change places with', () => {
    const moving = (blocks: readonly Block[]): string[] =>
      cardsOf('about', blocks).flatMap((card) => (card.moves ? [card.id] : []));
    expect(moving([OPENING, WORDS])).toEqual([]);
    expect(moving([OPENING, WORDS, FED])).toEqual([TEXT, VOICES]);
  });

  test('on Home every part has one card, the opening one name, and what has no place now comes last', () => {
    for (const state of ['announced', 'none'] as const) {
      const cards = cardsOf('home', [WORDS, OPENING, FED], state);
      const own = cards.flatMap(({ block }) => (block === null ? [] : [block.key]));
      expect([...own].sort(), state).toEqual([HEADED, TEXT, VOICES].sort());
      expect(ids('home', [WORDS, OPENING, FED], state)[0], state).toBe('opening');
      const aside = cards.findIndex((card) => card.shows === 'aside');
      if (aside >= 0)
        expect(
          cards.slice(aside).every((card) => card.shows === 'aside'),
          state,
        ).toBe(true);
    }
  });

  test('a part without a word or a picture draws nothing, and its heading alone does not begin it', () => {
    expect(drawsNothing('<section><!-- x --><h2> </h2></section>')).toBe(true);
    expect(drawsNothing('<section><h2>Example</h2></section>')).toBe(false);
    expect(drawsNothing('<section><img src="/x.webp" alt=""></section>')).toBe(false);
    expect(isBegun(EMPTY)).toBe(false);
    expect(isBegun(FED)).toBe(false);
    expect(isBegun(WORDS)).toBe(true);
    expect(isBegun(null)).toBe(false);
  });
});
