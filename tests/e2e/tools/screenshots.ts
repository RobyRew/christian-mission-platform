/**
 * Takes the screenshots a design review needs: each address at each review width of
 * docs/plan/05-design.md §10, once for the first viewport and once for the whole page, in WebKit.
 *
 *   npm run screenshots --workspace @platform/e2e -- --out <directory> [--reduced-motion] [--scroll-steps <n>]
 *     <address> [<address> ...]
 *
 * With --reduced-motion the pages are loaded as for a visitor who asked the system for less motion, which is
 * the form a design review checks beside the moving one (docs/plan/05-design.md §3 and §9).
 *
 * With --scroll-steps <n> the viewport is also captured at n places spread evenly from the top of the page
 * to its end, after the motion each scroll starts has ended: what a pinned scene shows part way through its
 * scroll is in no other capture (docs/slices/P1-06.md, decision 24).
 *
 * An address must be on this machine. While a page is captured, requests to any other host are aborted,
 * as in the browser tests.
 */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { type Browser, type BrowserContext, webkit } from '@playwright/test';

export interface ReviewSize {
  width: number;
  height: number;
}

/** The review widths of docs/plan/05-design.md §10. */
export const REVIEW_SIZES: readonly ReviewSize[] = [
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
];

/** Up to this width a size stands for a phone: touch, a mobile viewport and two device pixels per point. */
const PHONE_MAX_WIDTH = 430;

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** True for an http or https address whose host is this machine. */
export function isOnThisMachine(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  return (
    (url.protocol === 'http:' || url.protocol === 'https:') && LOOPBACK_HOSTS.has(url.hostname)
  );
}

/**
 * A file name stem for an address: its port, its path and its parameters, with everything but letters and
 * digits as dashes. The parameters count, so that one page in two languages gives two sets of files.
 */
export function fileStem(address: string): string {
  const { port, pathname, search } = new URL(address);
  const dashed = (text: string): string =>
    text.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return [port, dashed(pathname), dashed(search)].filter((part) => part !== '').join('-') || 'page';
}

export interface Shot {
  address: string;
  size: ReviewSize;
  /** The first viewport. */
  top: string;
  /** The whole page. */
  full: string;
  /** The viewport at each scroll step, from the first step down; empty without steps. */
  steps: string[];
}

/** The most scroll steps the tool takes for one page. */
export const MAX_SCROLL_STEPS = 50;

/** How long a capture waits for the motion a load or a scroll starts to end, in milliseconds. */
export const SETTLE = 1200;

/**
 * A browser context at `size` as the review sees it: up to `PHONE_MAX_WIDTH` a phone (touch, a mobile
 * viewport, two device pixels per point), wider a screen at one pixel per point; with `reducedMotion` as for
 * a visitor who asked for less motion. Requests to any host but this machine are aborted.
 */
export async function reviewContext(
  browser: Browser,
  size: ReviewSize,
  reducedMotion = false,
): Promise<BrowserContext> {
  const phone = size.width <= PHONE_MAX_WIDTH;
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: phone ? 2 : 1,
    isMobile: phone,
    hasTouch: phone,
    reducedMotion: reducedMotion ? 'reduce' : 'no-preference',
  });
  await context.route('**/*', async (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || isOnThisMachine(url)) await route.continue();
    else await route.abort('blockedbyclient');
  });
  return context;
}

/**
 * Captures every address at every size into `out` and returns the files written.
 * Throws before opening anything when an address is not on this machine.
 */
export async function capture(
  browser: Browser,
  addresses: readonly string[],
  out: string,
  sizes: readonly ReviewSize[] = REVIEW_SIZES,
  options: { reducedMotion?: boolean; scrollSteps?: number } = {},
): Promise<Shot[]> {
  const foreign = addresses.filter((address) => !isOnThisMachine(address));
  if (foreign.length > 0) {
    throw new Error(`Not an address on this machine: ${foreign.join(', ')}`);
  }
  mkdirSync(out, { recursive: true });

  const shots: Shot[] = [];
  for (const size of sizes) {
    const context = await reviewContext(browser, size, options.reducedMotion === true);
    const page = await context.newPage();
    for (const address of addresses) {
      await page.goto(address, { waitUntil: 'load' });
      // Entrance motion lasts under a second (docs/plan/05-design.md §3); the capture waits for it to end.
      await page.waitForTimeout(SETTLE);
      const stem = join(out, `${fileStem(address)}-${size.width}x${size.height}`);
      const shot: Shot = {
        address,
        size,
        top: `${stem}-top.png`,
        full: `${stem}-full.png`,
        steps: [],
      };
      await page.screenshot({ path: shot.top });
      await page.screenshot({ path: shot.full, fullPage: true });
      const steps = options.scrollSteps ?? 0;
      for (let step = 1; step <= steps; step += 1) {
        // The end is read at each step: a pinned scene can lengthen the page as it is reached.
        await page.evaluate(
          ({ step, steps }) => {
            const end = document.documentElement.scrollHeight - window.innerHeight;
            window.scrollTo({ top: Math.round((end * step) / steps), behavior: 'instant' });
          },
          { step, steps },
        );
        await page.waitForTimeout(SETTLE);
        const path = `${stem}-step-${String(step).padStart(2, '0')}.png`;
        await page.screenshot({ path });
        shot.steps.push(path);
      }
      shots.push(shot);
    }
    await context.close();
  }
  return shots;
}

interface Arguments {
  out: string;
  addresses: string[];
  reducedMotion: boolean;
  /** Present only when `--scroll-steps` was given. */
  scrollSteps?: number;
}

/**
 * Reads `--out <directory> [--reduced-motion] [--scroll-steps <n>] <address>...`, the options in any
 * place. Returns null when the arguments cannot be used: no directory, a number of steps that is not a
 * whole number from 1 to `MAX_SCROLL_STEPS`, no address, or an address that is not on this machine.
 */
export function parseArguments(argv: readonly string[]): Arguments | null {
  let out: string | undefined;
  let scrollSteps: number | undefined;
  let reducedMotion = false;
  const addresses: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] ?? '';
    if (argument === '--reduced-motion') {
      reducedMotion = true;
    } else if (argument === '--out' || argument === '--scroll-steps') {
      const value = argv[index + 1];
      index += 1;
      if (value === undefined || value.startsWith('--')) return null;
      if (argument === '--out') {
        out = value;
      } else {
        if (!/^[0-9]+$/.test(value)) return null;
        scrollSteps = Number(value);
        if (scrollSteps < 1 || scrollSteps > MAX_SCROLL_STEPS) return null;
      }
    } else {
      addresses.push(argument);
    }
  }
  if (out === undefined) return null;
  if (addresses.length === 0 || addresses.some((address) => !isOnThisMachine(address))) return null;
  return {
    out: resolve(out),
    addresses,
    reducedMotion,
    ...(scrollSteps === undefined ? {} : { scrollSteps }),
  };
}

if (import.meta.main) {
  const parsed = parseArguments(process.argv.slice(2));
  if (parsed === null) {
    process.stderr.write(
      'Usage: screenshots --out <directory> [--reduced-motion] [--scroll-steps <n>] <address> [<address> ...]\n' +
        `Every address must be on this machine; n is a whole number from 1 to ${String(MAX_SCROLL_STEPS)}.\n`,
    );
    process.exitCode = 2;
  } else {
    const browser = await webkit.launch();
    try {
      const shots = await capture(browser, parsed.addresses, parsed.out, REVIEW_SIZES, {
        reducedMotion: parsed.reducedMotion,
        ...(parsed.scrollSteps === undefined ? {} : { scrollSteps: parsed.scrollSteps }),
      });
      for (const shot of shots) {
        process.stdout.write(
          [shot.top, shot.full, ...shot.steps].map((file) => `${file}\n`).join(''),
        );
      }
    } finally {
      await browser.close();
    }
  }
}
