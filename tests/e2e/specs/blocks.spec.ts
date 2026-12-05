import type { Page } from '@playwright/test';

import { a11yViolations } from '../support/a11y.ts';
import { expect, test } from '../support/fixtures.ts';
import { watchRefusals } from '../support/policy.ts';
import { WEB_ORIGIN } from '../support/servers.ts';

// docs/slices/P1-04.md, acceptance test 31: the preview of every block type, filled to its limits.

const LONG = `${WEB_ORIGIN}/preview/blocks?long`;
const SHORT = `${WEB_ORIGIN}/preview/blocks`;

const VIEWPORTS = [
  { name: 'a phone', width: 375, height: 667 },
  { name: 'a desktop', width: 1280, height: 800 },
] as const;

/**
 * The keys of the blocks of the preview, in order: one section each (apps/web/src/pages/preview/blocks.astro).
 * The `rule_cards` block is P1-07's (docs/slices/P1-07.md, "src/pages/preview/blocks.astro").
 */
const LONG_SECTIONS = [
  'bhero000000',
  'bfacts00000',
  'bstory00000',
  'bnumbers000',
  'bsteps00000',
  'bdonate0000',
  'bquestions0',
  'brichtext00',
  'bpeople0000',
  'brulecards0',
  'bcall000000',
  'bcalllink00',
];
const SHORT_SECTIONS = [...LONG_SECTIONS.slice(0, -1), 'bcalldonate'];

/** The ids of the sections of blocks in the page's main element, in order. */
async function sectionIds(page: Page): Promise<string[]> {
  return page.locator('main section[id]').evaluateAll((sections) => sections.map(({ id }) => id));
}

/**
 * Each element inside a block that reaches past the content box of its closest `section[id]`: the box the
 * section's padding leaves, which is the block's column (the review's ruling 7, docs/slices/P1-04.md). A
 * width of the page alone lets a block spill into its gutter unseen.
 */
async function outsideColumn(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const outside: string[] = [];
    for (const element of document.querySelectorAll('main section[id] *')) {
      const section = element.closest('section[id]');
      if (section === null) continue;
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const box = section.getBoundingClientRect();
      const style = getComputedStyle(section);
      const left =
        box.left + Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.paddingLeft);
      const right =
        box.right -
        Number.parseFloat(style.borderRightWidth) -
        Number.parseFloat(style.paddingRight);
      if (rect.left < left - 1 || rect.right > right + 1) {
        outside.push(`${section.id} ${element.tagName.toLowerCase()}.${element.className}`);
      }
    }
    return outside;
  });
}

/** How far the page scrolls sideways, and the elements that reach past the width of the page. */
async function overflow(page: Page): Promise<{ scroll: number; client: number; wide: string[] }> {
  return page.evaluate(() => {
    const root = document.documentElement;
    const wide: string[] = [];
    for (const element of document.body.querySelectorAll('*')) {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.right > root.clientWidth + 1 || rect.left < -1) {
        wide.push(`${element.tagName.toLowerCase()}.${element.className}`);
      }
    }
    return { scroll: root.scrollWidth, client: root.clientWidth, wide };
  });
}

test.describe('the preview of the block library', () => {
  for (const viewport of VIEWPORTS) {
    test.describe(`on ${viewport.name}`, () => {
      test.use({ viewport: { width: viewport.width, height: viewport.height } });

      test('does not scroll the page sideways with every field at its limit', async ({ page }) => {
        await page.goto(LONG);
        await page.waitForLoadState('networkidle');
        const measured = await overflow(page);
        expect(measured.scroll).toBeLessThanOrEqual(measured.client);
      });

      test('holds no element wider than its column with every field at its limit', async ({
        page,
      }) => {
        await page.goto(LONG);
        await page.waitForLoadState('networkidle');
        const measured = await overflow(page);
        expect(measured.wide).toEqual([]);
      });

      test('holds every element inside the column of its own block with every field at its limit', async ({
        page,
      }) => {
        await page.goto(LONG);
        await page.waitForLoadState('networkidle');
        expect(await sectionIds(page)).toEqual(LONG_SECTIONS);
        expect(await outsideColumn(page)).toEqual([]);
      });

      test('holds every element inside the column of its own block in the short form', async ({
        page,
      }) => {
        await page.goto(SHORT);
        await page.waitForLoadState('networkidle');
        expect(await sectionIds(page)).toEqual(SHORT_SECTIONS);
        expect(await outsideColumn(page)).toEqual([]);
      });

      test('is refused nothing by the content policy of the page', async ({
        page,
        blockedRequests,
      }) => {
        const refusals = await watchRefusals(page);
        await page.goto(LONG);
        await page.waitForLoadState('networkidle');
        expect(refusals).toEqual([]);
        expect(blockedRequests).toEqual([]);
      });
    });
  }

  test('does not scroll the page sideways in its short form at the width of a phone', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto(SHORT);
    const measured = await overflow(page);
    expect(measured.scroll).toBeLessThanOrEqual(measured.client);
  });

  test('opens a question with the keyboard', async ({ page }) => {
    await page.goto(LONG);
    // The questions are in the page's main element; the header holds a details element of its own, the
    // language menu, which is not a question.
    const summary = page.locator('main details > summary').first();
    await summary.scrollIntoViewIfNeeded();
    await summary.focus();
    const details = page.locator('main details').first();
    await expect(details).not.toHaveAttribute('open', '');
    await page.keyboard.press('Enter');
    await expect(details).toHaveAttribute('open', '');
    await page.keyboard.press('Enter');
    await expect(details).not.toHaveAttribute('open', '');
    await page.keyboard.press('Space');
    await expect(details).toHaveAttribute('open', '');
  });

  test('passes the accessibility check at the width of a phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto(LONG);
    await page.waitForLoadState('networkidle');
    expect(await a11yViolations(page)).toEqual([]);
  });

  test('passes the accessibility check at the width of a desktop', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(LONG);
    await page.waitForLoadState('networkidle');
    expect(await a11yViolations(page)).toEqual([]);
  });
});
