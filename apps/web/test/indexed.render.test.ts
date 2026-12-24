// The `indexed` prop of the site's frame (docs/slices/P1-07.md, decision 5; after the review of part 1,
// ruling 8), drawn on a deployment whose settings let its pages be indexed, so that a `noindex` in the head
// can come from the prop alone: with `indexed={false}` the head asks not to be indexed and keeps the page's
// own address and its alternates; with the default it asks nothing of a search engine.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test, vi } from 'vitest';

import ContentPage from '../src/components/ContentPage.astro';
import Head from '../src/components/Head.astro';
import Site from '../src/layouts/Site.astro';
import type * as PicturesModule from '../src/pictures.ts';
import { testLocals, testSettings } from './support/locals.ts';

// Every page reads the drawn pictures for its preview (docs/slices/P1-21.md); these tests draw it without any.
vi.mock('../src/pictures.ts', async (importOriginal) => {
  const original = await importOriginal<typeof PicturesModule>();
  return { ...original, picturesFor: () => Promise.resolve([]) };
});

const ORIGIN = 'https://www.example.org';
const PATH = '/terms';
const ROBOTS = /<meta name="robots" content="noindex, nofollow"\s*\/?>/;

/** The locals of the page at PATH, in English, on an indexed deployment with no database. */
function locals(): App.Locals {
  const settings = testSettings({ WEB_ORIGIN: ORIGIN, WEB_ROBOTS: 'index' });
  // No season is featured: the frame reads none from a database.
  return { ...testLocals('en', { path: PATH, settings }), featured: Promise.resolve(null) };
}

/** The frame of the page at PATH with `props`. */
async function drawn(props: Record<string, unknown>): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(Site, {
    props: { title: 'Terms', ...props },
    locals: locals(),
    slots: { default: '<p>The page.</p>' },
  });
}

/** The `hreflang` and address of each alternate the head declares, in order. */
function alternatesOf(markup: string): string[][] {
  return [...markup.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)].map(
    (match) => [match[1] ?? '', match[2] ?? ''],
  );
}

describe('the frame on a deployment that is indexed', () => {
  test('the settings of the test let the pages be indexed', () => {
    expect(testSettings({ WEB_ROBOTS: 'index' }).indexed).toBe(true);
  });

  test('asks not to be indexed with indexed false, and keeps its address and its alternates', async () => {
    const markup = await drawn({ indexed: false });

    expect(markup).toMatch(ROBOTS);
    expect(markup).toContain(`<link rel="canonical" href="${ORIGIN}${PATH}">`);
    expect(alternatesOf(markup)).toEqual([
      ['en', `${ORIGIN}${PATH}?lang=en`],
      ['ro', `${ORIGIN}${PATH}?lang=ro`],
      ['es', `${ORIGIN}${PATH}?lang=es`],
      ['x-default', `${ORIGIN}${PATH}`],
    ]);
  });

  test('asks nothing of a search engine with the default', async () => {
    const markup = await drawn({});

    expect(markup).not.toContain('name="robots"');
    expect(markup).toContain(`<link rel="canonical" href="${ORIGIN}${PATH}">`);
  });

  test('the head drawn on its own asks nothing of a search engine without the prop, and noindex with false', async () => {
    const container = await AstroContainer.create();
    const head = (props: Record<string, unknown>): Promise<string> =>
      container.renderToString(Head, {
        props: { title: 'Terms', ...props },
        locals: locals(),
        partial: true,
      });

    const unset = await head({});
    expect(unset).not.toContain('name="robots"');
    expect(unset).toContain(`<link rel="canonical" href="${ORIGIN}${PATH}">`);

    const hidden = await head({ indexed: false });
    expect(hidden).toMatch(ROBOTS);
    expect(hidden).toContain(`<link rel="canonical" href="${ORIGIN}${PATH}">`);
  });

  test('asks not to be indexed in the empty state of a content page, and keeps its address', async () => {
    const container = await AstroContainer.create();
    const markup = await container.renderToString(ContentPage, {
      props: { result: { state: 'empty', title: 'Terms', heading: 'Terms' }, name: 'nav.terms' },
      locals: locals(),
    });

    expect(markup).toMatch(ROBOTS);
    expect(markup).toContain(`<link rel="canonical" href="${ORIGIN}${PATH}">`);
    expect(alternatesOf(markup)).toHaveLength(4);
  });
});
