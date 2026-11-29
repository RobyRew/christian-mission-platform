import type { Page } from '@playwright/test';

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
