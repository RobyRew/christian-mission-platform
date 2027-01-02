// The gallery in the frame of the site (docs/slices/P1-22.md, 3.14): the season's button stands in its bar in every state
// of the season, and the page does not repeat it, which the home page alone does. The readers are replaced and every
// text is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { translator } from '@platform/i18n';
import type { PublicSeason } from '@platform/season/public';

import type * as Pictures from '../src/pictures.ts';
import Page from '../src/pages/gallery/index.astro';
import { SeasonReadError } from '../src/season.ts';
import type * as Season from '../src/season.ts';
import type * as Showcase from '../src/showcase.ts';
import { ShowcaseReadError } from '../src/showcase.ts';
import type * as Shown from '../src/shown-pages.ts';
import { testLocals, testSettings } from './support/locals.ts';
import { pictured } from './support/pictures.ts';

const gallery = vi.hoisted(() => vi.fn<() => Promise<unknown>>());
const featured = vi.hoisted(() => vi.fn<() => Promise<unknown>>());
vi.mock('../src/showcase.ts', async (original) => ({
  ...(await original<typeof Showcase>()),
  showcaseReader: () => ({ gallery }),
}));
vi.mock('../src/season.ts', async (original) => ({
  ...(await original<typeof Season>()),
  featuredSeason: featured,
}));
vi.mock('../src/pictures.ts', async (original) => ({
  ...(await original<typeof Pictures>()),
  picturesFor: () => Promise.resolve([]),
}));
vi.mock('../src/shown-pages.ts', async (original) => ({
  ...(await original<typeof Shown>()),
  shownPages: () => Promise.resolve(new Set(['/', '/rules', '/about', '/gallery'])),
}));

const PICTURE = {
  id: '00000000-0000-4000-8000-0000000000a1',
  source: 'upload',
  season: null,
  alt: { en: 'An invented parachute' },
  caption: null,
  postCaption: null,
  image: {
    id: '00000000-0000-4000-8000-0000000000b1',
    width: 1200,
    height: 800,
    variants: [
      { format: 'webp', width: 1200, height: 800, name: `${'b'.repeat(32)}.webp`, bytes: 9000 },
    ],
  },
};
const FOUND = {
  items: [PICTURE],
  page: 1,
  pages: 1,
  total: 1,
  counts: { upload: 1, instagram: 0, facebook: 0 },
  seasons: [],
  season: null,
};
const OPEN: Partial<PublicSeason> = {
  state: 'registration_open',
  registrationOpensOn: '2020-01-01',
  registrationClosesOn: '2099-12-31',
};
const settings = testSettings({
  DATABASE_WEB_URL: 'postgresql://web_ro:secret@db.example.org:5432/platform',
  TURNSTILE_SITE_KEY: '1x00000000000000000000BB',
  TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  WEB_FORM_SECRET: Buffer.alloc(32, 0x5a).toString('base64'),
});

async function draw(): Promise<{ status: number; markup: string; main: string }> {
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(Page, {
    locals: testLocals('en', { path: '/gallery', settings }),
    request: new Request('https://www.example.org/gallery'),
    partial: false,
  });
  const markup = await response.text();
  const main = /<main\b[\s\S]*<\/main>/.exec(markup)?.[0] ?? '';
  return { status: response.status, markup, main };
}

/** The link of the season's button in the bar. */
const inBar = (markup: string): string | undefined =>
  /<a\b[^>]*\sdata-bar-apply[^>]*>/.exec(markup)?.[0];

beforeEach(() => {
  gallery.mockResolvedValue(FOUND);
  featured.mockResolvedValue({ ...pictured(), ...OPEN });
});

describe('the gallery', () => {
  test('has the season’s button in its bar and does not end with it again', async () => {
    const { status, markup, main } = await draw();
    expect(status).toBe(200);
    expect(main).toContain('An invented parachute');
    expect(inBar(markup)).toContain('/apply/');
    expect(main).not.toContain('data-closing-action');
    expect(main).not.toContain('data-apply-end');
    expect(main).not.toContain(translator('en')('closing.apply'));
  });

  test.each(['announced', 'thanks'] as const)('ends with its pictures in %s too', async (state) => {
    featured.mockResolvedValue({ ...pictured(), ...OPEN, state });
    const { markup, main } = await draw();
    expect(main).not.toContain('data-closing-action');
    // "See how it went" leads here: the bar carries no button to the page it stands on.
    expect(inBar(markup) === undefined).toBe(state === 'thanks');
  });

  test('is drawn while the season cannot be read, and is an error page while its own pictures cannot', async () => {
    featured.mockRejectedValue(new SeasonReadError('featured_season', '57P01'));
    expect((await draw()).status).toBe(200);
    gallery.mockRejectedValue(new ShowcaseReadError('57P01'));
    const { status, main } = await draw();
    expect(status).toBe(500);
    expect(main).toContain(translator('en')('error.server.title'));
  });
});
