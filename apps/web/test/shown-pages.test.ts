/**
 * The pages with something to show (src/shown-pages.ts), which the bar, the menu, the footer and the sitemap
 * list. The readers are stand-ins; no database is opened.
 */
import { describe, expect, test } from 'vitest';

import { PAGE_PATHS } from '../src/routes.ts';
import { pagesWithContent, type ShownReaders } from '../src/shown-pages.ts';

const NOTHING: ShownReaders = {
  published: () => Promise.resolve(false),
  dates: () => Promise.resolve(false),
  resources: () => Promise.resolve(false),
  gallery: () => Promise.resolve(false),
};

const shown = async (
  readers: Partial<ShownReaders>,
  { donates = false, writes = false } = {},
): Promise<(string | undefined)[]> =>
  [...(await pagesWithContent(PAGE_PATHS, { donates, writes }, { ...NOTHING, ...readers }))].sort();

describe('the pages with something to show', () => {
  test('a site with nothing published keeps its home page and its newsletter', async () => {
    expect(await shown({})).toEqual(['/', '/newsletter']);
  });

  test('a page joins with its own content, and with no other’s', async () => {
    const without = await shown({});
    for (const [readers, path] of [
      [{ published: (key: string) => Promise.resolve(key === 'about') }, '/about'],
      [{ published: (key: string) => Promise.resolve(key === 'contact') }, '/about'],
      [{ published: (key: string) => Promise.resolve(key === 'rules') }, '/rules'],
      [{ published: (key: string) => Promise.resolve(key === 'privacy') }, '/privacy'],
      // Get ready draws the dates and the materials by itself (docs/slices/P1-22.md, 3.14).
      [{ dates: () => Promise.resolve(true) }, '/rules'],
      [{ resources: () => Promise.resolve(true) }, '/rules'],
      [{ gallery: () => Promise.resolve(true) }, '/gallery'],
    ] as const) {
      expect(
        (await shown(readers)).filter((each) => !without.includes(each)),
        path,
      ).toEqual([path]);
    }
  });

  test('an address that leads on is no page, whatever is published under its old name', async () => {
    const all = await shown({
      published: () => Promise.resolve(true),
      dates: () => Promise.resolve(true),
      resources: () => Promise.resolve(true),
      gallery: () => Promise.resolve(true),
    });
    expect(all).toEqual([
      '/',
      '/about',
      '/gallery',
      '/get-involved',
      '/newsletter',
      '/privacy',
      '/rules',
      '/terms',
    ]);
  });

  test('Donate is there for a donate action alone, since its page takes the gift', async () => {
    expect(await shown({}, { donates: true })).toContain('/get-involved');
  });

  // The form stands on About us since the page of its own leads there (docs/slices/P1-22.md, 3.14).
  test('About us is there for its form alone', async () => {
    expect(await shown({}, { writes: true })).toEqual(['/', '/about', '/newsletter']);
  });

  test('a reading that fails keeps its page, and only its page', async () => {
    const failing = await shown({ resources: () => Promise.reject(new Error('down')) });
    expect(failing).toContain('/rules');
    expect(failing).not.toContain('/about');
  });
});
