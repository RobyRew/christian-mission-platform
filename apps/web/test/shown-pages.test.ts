/**
 * The pages with something to show (src/shown-pages.ts), which the bar, the menu, the footer and the sitemap
 * list. The readers are stand-ins; no database is opened.
 */
import { describe, expect, test } from 'vitest';

import { LAUNCH_PAGES, menuOf, navigation } from '../src/navigation.ts';
import { PAGE_PATHS } from '../src/routes.ts';
import { pagesWithContent, type ShownReaders } from '../src/shown-pages.ts';

const NOTHING: ShownReaders = {
  published: () => Promise.resolve(false),
  season: () => Promise.resolve(false),
  dates: () => Promise.resolve(false),
  resources: () => Promise.resolve(false),
  testimonials: () => Promise.resolve(false),
  gallery: () => Promise.resolve(false),
};

const shown = async (
  readers: Partial<ShownReaders>,
  donates = false,
): Promise<(string | undefined)[]> =>
  [...(await pagesWithContent(PAGE_PATHS, { donates }, { ...NOTHING, ...readers }))].sort();

describe('the pages with something to show', () => {
  test('a site with nothing published keeps its home page and its forms', async () => {
    expect(await shown({})).toEqual(['/', '/contact', '/contact/location', '/newsletter']);
  });

  test('a page joins with its own content, and with no other’s', async () => {
    const without = await shown({});
    for (const [readers, path] of [
      [{ published: (key: string) => Promise.resolve(key === 'about') }, '/about'],
      [{ published: (key: string) => Promise.resolve(key === 'rules') }, '/rules'],
      [{ published: (key: string) => Promise.resolve(key === 'privacy') }, '/privacy'],
      [{ season: () => Promise.resolve(true) }, '/mission'],
      [{ dates: () => Promise.resolve(true) }, '/calendar'],
      [{ resources: () => Promise.resolve(true) }, '/resources'],
      [{ testimonials: () => Promise.resolve(true) }, '/testimonials'],
      [{ gallery: () => Promise.resolve(true) }, '/gallery'],
    ] as const) {
      expect(
        (await shown(readers)).filter((each) => !without.includes(each)),
        path,
      ).toEqual([path]);
    }
  });

  test('Get involved is there for a donate action alone, since "Donate" leads to it', async () => {
    expect(await shown({}, true)).toContain('/get-involved');
  });

  test('a reading that fails keeps its page, and only its page', async () => {
    const failing = await shown({ resources: () => Promise.reject(new Error('down')) });
    expect(failing).toContain('/resources');
    expect(failing).not.toContain('/about');
  });
});

describe('the groups of the menu', () => {
  test('four pages stand large in their order, every other one small, and none twice', () => {
    const { site } = navigation(new Set(LAUNCH_PAGES.map(({ path }) => path)));
    const { main, rest } = menuOf(site);
    expect(main.map(({ path }) => path)).toEqual([
      '/mission',
      '/about',
      '/get-involved',
      '/calendar',
    ]);
    expect([...main, ...rest].map(({ path }) => path).sort()).toEqual(
      site.map(({ path }) => path).sort(),
    );
  });

  test('a page that is left out leaves both groups', () => {
    const { site } = navigation(new Set(['/mission', '/contact']));
    expect(menuOf(site).main.map(({ path }) => path)).toEqual(['/mission']);
    expect(menuOf(site).rest.map(({ path }) => path)).toEqual(['/contact']);
  });
});
