import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

import { type BrowserContext, type Page, type Response } from '@playwright/test';

import { expect, test } from '../support/fixtures.ts';
import { homeRecord } from '../support/home-fixture.ts';
import { HOME_TAG, WEB_HOME_ORIGIN } from '../support/servers.ts';

// docs/slices/P1-06.md, decision 22 and acceptance tests 33 and 35: the budgets of the home page. This file
// reads the page as the home fixture leaves it (the seeded season in `registration_open`, the fixture's
// page with its story) and changes nothing in the database.

const HOME = `${WEB_HOME_ORIGIN}/`;

/** Script in all, compressed, and GSAP with ScrollTrigger alone (05 §10). */
const SCRIPT_BUDGET = 120_000;
const GSAP_BUDGET = 45_000;
/** The hero picture a phone fetches (decision 15). */
const PHONE_POSTER_BUDGET = 120_000;
const LAYOUT_SHIFT_BUDGET = 0.05;
const LCP_BUDGET_MS = 2_000;
const INP_BUDGET_MS = 200;

/**
 * The release of GSAP the build bundles: every chunk of GSAP and of ScrollTrigger writes it as the value of
 * its `version`, which is how a chunk of the build is told to be GSAP's whatever its file is called.
 */
const GSAP_VERSION = (
  JSON.parse(
    readFileSync(new URL('../../../node_modules/gsap/package.json', import.meta.url), 'utf8'),
  ) as { version: string }
).version;

/** Scrolls the page to its end in steps, so that everything that waits for sight loads. */
async function scrollToTheEnd(page: Page): Promise<void> {
  const height = page.viewportSize()?.height ?? 667;
  for (let y = 0; ; y += Math.round(height * 0.8)) {
    const end = await page.evaluate((top) => {
      window.scrollTo(0, top);
      return top + window.innerHeight >= document.documentElement.scrollHeight;
    }, y);
    await page.waitForTimeout(150);
    if (end) break;
  }
}

interface Fetched {
  url: string;
  body: Buffer;
}

/** Collects the body of every response `pick` keeps, from now on. */
function collect(page: Page, pick: (response: Response) => boolean): () => Promise<Fetched[]> {
  const pending: Promise<Fetched>[] = [];
  page.on('response', (response) => {
    if (!pick(response)) return;
    pending.push(response.body().then((body) => ({ url: response.url(), body })));
  });
  return () => Promise.all(pending);
}

const isScript = (response: Response): boolean => response.request().resourceType() === 'script';

function isGsap(fetched: Fetched): boolean {
  return fetched.body.toString('utf8').includes(GSAP_VERSION);
}

function gzipped(fetched: Fetched): number {
  return gzipSync(fetched.body, { level: 9 }).length;
}

/** A visit of the home page that scrolls to the end, and the scripts it fetched. */
async function scriptsOfAVisit(page: Page, wide: boolean): Promise<Fetched[]> {
  const scripts = collect(page, isScript);
  await page.goto(HOME);
  await page.waitForLoadState('load');
  await scrollToTheEnd(page);
  // At 1280 the story pins once GSAP has loaded (decision 12): its chunks are then among the responses.
  if (wide) await expect(page.locator('.pin-spacer').first()).toBeAttached({ timeout: 15_000 });
  await page.waitForLoadState('networkidle');
  return scripts();
}

// ---------------------------------------------------------------------------------------------------------
// 33. What WebKit measures
// ---------------------------------------------------------------------------------------------------------

test.describe('the budgets WebKit measures', { tag: HOME_TAG }, () => {
  test.skip(
    ({ browserName }) => browserName !== 'webkit',
    'Decision 22 measures these budgets in WebKit, locally and in CI',
  );

  test.describe('at 375', () => {
    test.use({ viewport: { width: 375, height: 667 } });

    test('keeps the scripts within 120 KB compressed and fetches no GSAP', async ({ page }) => {
      const scripts = await scriptsOfAVisit(page, false);

      expect(scripts.length).toBeGreaterThan(0);
      expect(scripts.filter(isGsap).map(({ url }) => url)).toEqual([]);
      const total = scripts.reduce((sum, fetched) => sum + gzipped(fetched), 0);
      test.info().annotations.push({ type: 'scripts at 375 (gzip -9)', description: `${total} B` });
      expect(total).toBeLessThanOrEqual(SCRIPT_BUDGET);
    });
  });

  test.describe('at 1280', () => {
    test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

    test('keeps the scripts within 120 KB and GSAP within 45 KB, compressed', async ({ page }) => {
      const scripts = await scriptsOfAVisit(page, true);

      const gsap = scripts.filter(isGsap);
      expect(gsap.length).toBeGreaterThan(0);
      const total = scripts.reduce((sum, fetched) => sum + gzipped(fetched), 0);
      const gsapTotal = gsap.reduce((sum, fetched) => sum + gzipped(fetched), 0);
      test
        .info()
        .annotations.push(
          { type: 'scripts at 1280 (gzip -9)', description: `${total} B` },
          { type: 'GSAP at 1280 (gzip -9)', description: `${gsapTotal} B` },
        );
      expect(total).toBeLessThanOrEqual(SCRIPT_BUDGET);
      expect(gsapTotal).toBeLessThanOrEqual(GSAP_BUDGET);
    });
  });

  for (const viewport of [
    { width: 375, height: 667 },
    { width: 430, height: 932 },
  ]) {
    test.describe(`at ${String(viewport.width)} by ${String(viewport.height)}`, () => {
      test.use({ viewport });

      test('fetches a hero picture within 120 000 bytes', async ({ page }) => {
        const { hero } = await homeRecord();
        const names = new Map(hero.variants.map((variant) => [variant.name, variant]));
        // The record holds copies both within and above the budget, so the rule has a choice to make.
        expect(hero.variants.some(({ bytes }) => bytes > PHONE_POSTER_BUDGET)).toBe(true);
        expect(
          hero.variants.some(
            ({ bytes, format }) => format === 'avif' && bytes <= PHONE_POSTER_BUDGET,
          ),
        ).toBe(true);

        const pictures = collect(page, (response) => {
          const { pathname } = new URL(response.url());
          return pathname.startsWith('/files/') && names.has(pathname.slice('/files/'.length));
        });
        await page.goto(HOME);
        await page.waitForLoadState('networkidle');
        const fetched = await pictures();

        expect(fetched.length).toBeGreaterThan(0);
        for (const { url, body } of fetched) {
          const name = new URL(url).pathname.slice('/files/'.length);
          test
            .info()
            .annotations.push({ type: 'hero picture', description: `${name}: ${body.length} B` });
          expect(body.length, name).toBeLessThanOrEqual(PHONE_POSTER_BUDGET);
          expect(body.length, name).toBe(names.get(name)?.bytes);
        }
      });
    });
  }
});

// ---------------------------------------------------------------------------------------------------------
// 35. What CI's Chromium measures
// ---------------------------------------------------------------------------------------------------------

/** Writes a measured value to the job's log and to the report. */
function record(name: string, value: string): void {
  test.info().annotations.push({ type: name, description: value });
  process.stdout.write(`P1-06 budget ${name}: ${value}\n`);
}

/** A style that names only the served face, so the page is set in it whatever the system offers. */
const SERVED_FONT = "*, *::before, *::after { font-family: 'Inter Variable' !important; }";

/**
 * Starts the count of layout shift before the page's first byte: the largest session window of shifts
 * without recent input (a window ends after a second without a shift or five seconds in all), as the
 * Cumulative Layout Shift is defined.
 */
async function countLayoutShift(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const state = { largest: 0, window: 0, start: 0, last: -Infinity };
    (window as unknown as Record<string, unknown>)['layoutShift'] = state;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
        if (shift.hadRecentInput) continue;
        if (shift.startTime - state.last > 1_000 || shift.startTime - state.start > 5_000) {
          state.window = 0;
          state.start = shift.startTime;
        }
        state.window += shift.value;
        state.last = shift.startTime;
        state.largest = Math.max(state.largest, state.window);
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
}

function layoutShift(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (window as unknown as Record<string, { largest: number } | undefined>)['layoutShift']
        ?.largest ?? 0,
  );
}

test.describe('the budgets CI measures in Chromium', { tag: HOME_TAG }, () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'WebKit reports no layout-shift, largest-contentful-paint or event-timing entries; decision 22 measures these in CI with Chromium',
  );

  for (const viewport of [
    { width: 390, height: 844, mobile: true },
    { width: 1280, height: 800, mobile: false },
  ]) {
    test(`keeps the layout shift within 0.05 at ${String(viewport.width)}`, async ({ browser }) => {
      // The style that forces the served face is not one the page's policy lists.
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        isMobile: viewport.mobile,
        hasTouch: viewport.mobile,
        bypassCSP: true,
      });
      await countLayoutShift(context);
      const page = await context.newPage();

      await page.goto(HOME);
      await page.waitForLoadState('load');
      // The countdown's first tick.
      await page.waitForTimeout(1_500);
      await page.addStyleTag({ content: SERVED_FONT });
      await page.evaluate(async () => {
        await document.fonts.load("16px 'Inter Variable'");
        await document.fonts.ready;
      });
      await page.waitForTimeout(300);
      await scrollToTheEnd(page);
      await page.waitForTimeout(500);
      const shift = await layoutShift(page);
      await context.close();

      record(`layout shift at ${String(viewport.width)}`, shift.toFixed(4));
      expect(shift).toBeLessThanOrEqual(LAYOUT_SHIFT_BUDGET);
    });
  }

  test('keeps the largest contentful paint within 2.0 s at the 75th percentile of five throttled loads', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const paints: number[] = [];
    for (let load = 0; load < 5; load += 1) {
      // A context of its own for each load: nothing cached from the one before.
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      });
      const page = await context.newPage();
      const session = await context.newCDPSession(page);
      await session.send('Network.enable');
      // 1.6 Mb/s down, 750 kb/s up, 150 ms of latency, the processor four times slower (decision 22).
      await session.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 150,
        downloadThroughput: 200_000,
        uploadThroughput: 93_750,
      });
      await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });

      await page.goto(HOME, { waitUntil: 'load', timeout: 60_000 });
      const paint = await page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            new PerformanceObserver((list) => {
              const entries = list.getEntries();
              resolve(entries[entries.length - 1]?.startTime ?? 0);
            }).observe({ type: 'largest-contentful-paint', buffered: true });
          }),
      );
      paints.push(paint);
      await context.close();
    }

    const sorted = [...paints].sort((a, b) => a - b);
    const p75 = sorted[Math.ceil(sorted.length * 0.75) - 1] ?? Infinity;
    record(
      'largest contentful paint',
      `${paints.map((paint) => paint.toFixed(0)).join(', ')} ms; 75th percentile ${p75.toFixed(0)} ms`,
    );
    expect(p75).toBeLessThanOrEqual(LCP_BUDGET_MS);
  });

  test('keeps the interaction to next paint within 200 ms for the disclosure, the pause control and the menu', async ({
    browser,
  }) => {
    // A browser that names Spain, so that the facts have a region disclosure.
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      extraHTTPHeaders: { 'Accept-Language': 'en-ES' },
    });
    await context.addInitScript(() => {
      const longest: Record<string, number> = {};
      (window as unknown as Record<string, unknown>)['interactions'] = longest;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const timing = entry as PerformanceEntry & { interactionId?: number };
          const id = timing.interactionId ?? 0;
          if (id === 0) continue;
          longest[String(id)] = Math.max(longest[String(id)] ?? 0, timing.duration);
        }
      }).observe({
        type: 'event',
        buffered: true,
        durationThreshold: 16,
      } as PerformanceObserverInit);
    });
    const page = await context.newPage();
    await page.goto(HOME);
    await page.waitForLoadState('load');

    const measured: Record<string, number> = {};
    const interactions = (): Promise<Record<string, number>> =>
      page.evaluate(() => ({
        ...((window as unknown as Record<string, Record<string, number> | undefined>)[
          'interactions'
        ] ?? {}),
      }));
    async function measure(name: string, act: () => Promise<void>): Promise<void> {
      const before = new Set(Object.keys(await interactions()));
      await act();
      await page.waitForTimeout(500);
      const after = await interactions();
      measured[name] = Math.max(
        0,
        ...Object.entries(after)
          .filter(([id]) => !before.has(id))
          .map(([, duration]) => duration),
      );
    }

    await measure('disclosure', async () => {
      const summary = page.locator('main dl details summary').first();
      await summary.scrollIntoViewIfNeeded();
      await summary.click();
    });
    await measure('pause control', async () => {
      const control = page.getByRole('button', { name: /^(Pause|Play)$/ });
      await control.scrollIntoViewIfNeeded();
      await control.click();
    });
    await measure('menu', async () => {
      await page.evaluate(() => {
        window.scrollTo(0, 0);
      });
      await page.locator('[data-menu-button]').click();
      await expect(page.getByRole('dialog')).toBeVisible();
    });
    await context.close();

    record(
      'interaction to next paint',
      Object.entries(measured)
        .map(([name, duration]) => `${name} ${duration.toFixed(0)} ms`)
        .join(', '),
    );
    for (const [name, duration] of Object.entries(measured)) {
      expect(duration, name).toBeLessThanOrEqual(INP_BUDGET_MS);
    }
  });
});
