import { AxeBuilder } from '@axe-core/playwright';
import type { Page } from '@playwright/test';

/** WCAG 2.2 level AA (docs/plan/05-design.md §11), as axe-core rule tags. */
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

export interface A11yViolation {
  /** The axe-core rule, for example `image-alt`. */
  rule: string;
  impact: string | null;
  /** A selector for each element that breaks the rule. */
  targets: string[];
}

/** What a page says of a question it was asked as the answer to a form took its place. */
const REPLACED = /Execution context was destroyed|navigation/;

/**
 * Waits until the short fade of what came is over, before its colours are read: two seconds at the most, since
 * WebKit never ends an animation of a part that is not drawn. When another page takes the place of the one that
 * was asked, the new one is asked.
 */
export async function settled(page: Page): Promise<void> {
  const over = (): Promise<void> =>
    page.evaluate(() =>
      Promise.race([
        Promise.all(
          document.getAnimations().map((animation) => animation.finished.catch(() => null)),
        ),
        new Promise((resolve) => setTimeout(resolve, 2_000)),
      ]).then(() => undefined),
    );
  try {
    await over();
  } catch (error) {
    if (!(error instanceof Error) || !REPLACED.test(error.message)) throw error;
    await page.waitForLoadState();
    await over();
  }
}

/**
 * Runs axe-core on the page, its fades over, and returns what breaks WCAG 2.2 AA. An empty list means none.
 * A colour read in the middle of a fade is one that nobody is left with.
 */
export async function a11yViolations(page: Page): Promise<A11yViolation[]> {
  await settled(page);
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  return results.violations.map((violation) => ({
    rule: violation.id,
    impact: violation.impact ?? null,
    targets: violation.nodes.map((node) => node.target.join(' ')),
  }));
}
