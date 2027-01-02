import { expect, type Page } from '@playwright/test';

declare global {
  interface Window {
    /** Set by `watchRefusals`: tells the test what the policy of the page refused. */
    reportRefusal: (directive: string, blocked: string) => Promise<void>;
  }
}

/**
 * Collects what the policy of a page refuses, as the browser reports it to the page. To be called before
 * the page is opened.
 */
export async function watchRefusals(page: Page): Promise<string[]> {
  const refusals: string[] = [];
  await page.exposeFunction('reportRefusal', (directive: string, blocked: string) => {
    refusals.push(`${directive} ${blocked}`);
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      void window.reportRefusal(event.effectiveDirective, event.blockedURI);
    });
  });
  return refusals;
}

/**
 * For a test that provokes a refusal: waits until the console said it once, and takes the line out of the list whose
 * rest fails the test (`policyRefusals`, ./fixtures.ts).
 */
export async function takeRefusal(refusals: string[], said: RegExp): Promise<void> {
  await expect.poll(() => refusals).toEqual([expect.stringMatching(said)]);
  refusals.length = 0;
}
