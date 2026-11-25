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

/** Runs axe-core on the page as it is now and returns what breaks WCAG 2.2 AA. An empty list means none. */
export async function a11yViolations(page: Page): Promise<A11yViolation[]> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  return results.violations.map((violation) => ({
    rule: violation.id,
    impact: violation.impact ?? null,
    targets: violation.nodes.map((node) => node.target.join(' ')),
  }));
}
