import type { Page } from '@playwright/test';

import { a11yViolations } from '../support/a11y.ts';
import { expect, test } from '../support/fixtures.ts';
import { WEB_ORIGIN } from '../support/servers.ts';

/** Serves a document from a local address, so the helper is tried on a page loaded like any other. */
async function open(page: Page, main: string): Promise<void> {
  const url = `${WEB_ORIGIN}/fixture/a11y`;
  await page.route(url, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fixture</title></head><body><main>${main}</main></body></html>`,
    }),
  );
  await page.goto(url);
}

const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

test.describe('the accessibility helper', () => {
  test('reports an image without alternative text', async ({ page }) => {
    await open(page, `<h1>Fixture</h1><img id="unlabelled" src="${PIXEL}">`);

    expect(await a11yViolations(page)).toEqual([
      { rule: 'image-alt', impact: 'critical', targets: ['#unlabelled'] },
    ]);
  });

  test('reports text below the AA contrast ratio', async ({ page }) => {
    await open(
      page,
      '<h1>Fixture</h1><p id="faint" style="color:#bbb;background:#fff">Faint text</p>',
    );

    expect(await a11yViolations(page)).toMatchObject([
      { rule: 'color-contrast', targets: ['#faint'] },
    ]);
  });

  test('returns an empty list for a document without violations', async ({ page }) => {
    await open(page, `<h1>Fixture</h1><p>Readable text.</p><img alt="A grey dot" src="${PIXEL}">`);

    expect(await a11yViolations(page)).toEqual([]);
  });
});
