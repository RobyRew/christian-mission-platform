import { describe, expect, test } from 'vitest';

import { pagePaths } from '../src/navigation.ts';
import { PAGE_FILES, PAGE_PATHS } from '../src/routes.ts';

describe('the page files of the public site', () => {
  test('are found where the pages are kept', () => {
    expect(PAGE_FILES).toEqual(
      expect.arrayContaining([
        './pages/404.astro',
        './pages/500.astro',
        './pages/preview/shell.astro',
      ]),
    );
    expect(PAGE_FILES.every((file) => /^\.\/pages\/.+\.astro$/.test(file))).toBe(true);
  });

  test('give the addresses of the site, without the error pages and the preview pages', () => {
    expect(PAGE_PATHS).toEqual(pagePaths(PAGE_FILES));
    expect(PAGE_PATHS).not.toContain('/404');
    expect(PAGE_PATHS.some((path) => path.startsWith('/preview'))).toBe(false);
  });
});
