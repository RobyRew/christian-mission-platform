/**
 * The donate action and the address it stands at (docs/plan/05-design.md §2 and §7; docs/slices/P1-22.md, 3.14):
 * `giveHref`, the button outlined or filled with ink, with where it leads beside it, and `opens` of a page's
 * blocks, false for blocks under a head of the page's own. Every text is invented.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';

import { LOCALES, translator } from '@platform/i18n';

import type { Block } from '../src/blocks.ts';
import Blocks from '../src/components/Blocks.astro';
import GiveButton from '../src/components/GiveButton.astro';
import { giveHref } from '../src/components/give.ts';
import type { PublicImage } from '../src/public.ts';

describe('giveHref', () => {
  it('is the button, with the host the visitor came from when there is one', () => {
    expect(giveHref()).toBe('/get-involved#give');
    expect(giveHref('')).toBe('/get-involved#give');
    expect(giveHref('news.example')).toBe('/get-involved?from=news.example#give');
  });
});

describe('the donate button', () => {
  it('names where it leads beside it, in every language, and is described by that note', async () => {
    const container = await AstroContainer.create();
    for (const locale of LOCALES) {
      const markup = await container.renderToString(GiveButton, {
        props: { locale, buttonId: 'EXAMPLE0BUTTON' },
        partial: true,
      });
      expect(markup).toContain(translator(locale)('give.opens'));
      const described = /<button\b[^>]*aria-describedby="([^"]+)"/.exec(markup)?.[1];
      expect(markup).toContain(`id="${described ?? 'none'}"`);
    }
  });

  it('is outlined, and filled with ink where its page has no other action', async () => {
    const container = await AstroContainer.create();
    const draw = async (ink?: boolean): Promise<string> =>
      container.renderToString(GiveButton, {
        props: { locale: 'en', buttonId: 'EXAMPLE0BUTTON', ...(ink === undefined ? {} : { ink }) },
        partial: true,
      });
    expect(await draw(true)).toContain('bg-ink!');
    expect(await draw()).not.toContain('bg-ink!');
    // Never the orange, which is the apply action's.
    expect(await draw(true)).not.toContain('rw-btn--primary');
  });
});

describe('blocks under a head of the page', () => {
  const PICTURE = '00000000-0000-4000-8000-00000000a001';
  const IMAGE: PublicImage = {
    id: PICTURE,
    width: 1200,
    height: 800,
    variants: [{ format: 'webp', width: 1200, height: 800, name: 'example.webp', bytes: 1000 }],
  };
  const HERO: Block = {
    key: 'bgivehero01',
    type: 'hero',
    headline: { en: 'An invented headline' },
    picture: { asset: PICTURE, alt: { en: '' }, decorative: true },
  };

  it('fetch their first picture when it comes near, and at once where they open the page', async () => {
    const container = await AstroContainer.create();
    const draw = (opens?: boolean): Promise<string> =>
      container.renderToString(Blocks, {
        props: {
          blocks: [HERO],
          locale: 'en',
          images: new Map([[PICTURE, IMAGE]]),
          src: (name: string) => name,
          ...(opens === undefined ? {} : { opens }),
        },
        partial: true,
      });
    expect(await draw()).toContain('loading="eager"');
    expect(await draw(false)).toContain('loading="lazy"');
  });
});
