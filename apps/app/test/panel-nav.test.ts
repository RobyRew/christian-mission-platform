// docs/slices/P1-18.md, decision 13: the manifest of the control panel's navigation (src/panel/nav.ts)
// against the routes of the service (src/routes.ts). Every page route under /admin has an entry and every
// entry a page route; every parent exists and no trail loops; every name, group, hint and tab is a key of
// the English messages.
import { describe, expect, test } from 'vitest';

import { MESSAGES, type MessageKey } from '@platform/i18n';

import {
  chainOf,
  GROUP_LABELS,
  PANEL_GROUPS,
  PANEL_HOME,
  PANEL_PAGES,
  PANEL_TAB_LABELS,
  PANEL_TABS,
} from '../src/panel/nav.ts';
import { ROUTES } from '../src/routes.ts';

/** The page routes under /admin: the patterns a person opens. */
const ADMIN_PAGES = Object.entries(ROUTES)
  .filter(
    ([pattern, entry]) =>
      entry.page === true && (pattern === '/admin' || pattern.startsWith('/admin/')),
  )
  .map(([pattern]) => pattern);

function isEnglishKey(key: string): key is MessageKey {
  return Object.hasOwn(MESSAGES.en, key);
}

describe('decision 13: the manifest of the panel and the routes', () => {
  test('every page route under /admin has an entry', () => {
    expect(ADMIN_PAGES.length).toBeGreaterThan(0);
    expect(ADMIN_PAGES.filter((pattern) => !Object.hasOwn(PANEL_PAGES, pattern))).toEqual([]);
  });

  test('every entry is a page route under /admin', () => {
    const pages = new Set(ADMIN_PAGES);
    expect(Object.keys(PANEL_PAGES).filter((pattern) => !pages.has(pattern))).toEqual([]);
  });

  test('every parent is an entry, and only the overview has none', () => {
    for (const [pattern, page] of Object.entries(PANEL_PAGES)) {
      if (pattern === PANEL_HOME) {
        expect(page.parent, pattern).toBeUndefined();
        continue;
      }
      expect(page.parent, pattern).toBeDefined();
      expect(
        Object.hasOwn(PANEL_PAGES, page.parent ?? ''),
        `${pattern} → ${String(page.parent)}`,
      ).toBe(true);
    }
  });

  test('no trail loops: every chain of parents reaches the overview', () => {
    for (const pattern of Object.keys(PANEL_PAGES)) {
      const chain = chainOf(pattern);
      expect(chain[0], pattern).toBe(PANEL_HOME);
      expect(chain.at(-1), pattern).toBe(pattern);
      expect(new Set(chain).size, pattern).toBe(chain.length);
    }
  });

  test('every name, hint, group and tab is a key of the English messages', () => {
    const keys: string[] = [
      ...Object.values(GROUP_LABELS),
      ...Object.values(PANEL_TAB_LABELS),
      ...Object.values(PANEL_PAGES).flatMap((page) =>
        page.hint === undefined ? [page.label] : [page.label, page.hint],
      ),
    ];
    expect(keys.filter((key) => !isEnglishKey(key))).toEqual([]);
  });

  test('every group and tab of an entry is one of the lists, and each tab has one page', () => {
    for (const [pattern, page] of Object.entries(PANEL_PAGES)) {
      if (page.group !== undefined) expect(PANEL_GROUPS, pattern).toContain(page.group);
      if (page.tab !== undefined) expect(PANEL_TABS, pattern).toContain(page.tab);
    }
    for (const tab of PANEL_TABS) {
      const pages = Object.values(PANEL_PAGES).filter((page) => page.tab === tab);
      expect(pages, tab).toHaveLength(1);
    }
  });
});
