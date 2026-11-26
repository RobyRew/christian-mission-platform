/**
 * Takes the screenshots a design review needs: each address at each review width of
 * docs/plan/05-design.md §10, once for the first viewport and once for the whole page, in WebKit.
 *
 *   npm run screenshots --workspace @platform/e2e -- --out <directory> [--reduced-motion] <address> [<address> ...]
 *
 * With --reduced-motion the pages are loaded as for a visitor who asked the system for less motion, which is
 * the form a design review checks beside the moving one (docs/plan/05-design.md §3 and §9).
 *
 * An address must be on this machine. While a page is captured, requests to any other host are aborted,
 * as in the browser tests.
 */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { type Browser, webkit } from '@playwright/test';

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
  options: { reducedMotion?: boolean } = {},
): Promise<Shot[]> {
  const foreign = addresses.filter((address) => !isOnThisMachine(address));
  if (foreign.length > 0) {
    throw new Error(`Not an address on this machine: ${foreign.join(', ')}`);
  }
  mkdirSync(out, { recursive: true });

  const shots: Shot[] = [];
  for (const size of sizes) {
    const phone = size.width <= PHONE_MAX_WIDTH;
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: phone ? 2 : 1,
      isMobile: phone,
      hasTouch: phone,
      reducedMotion: options.reducedMotion === true ? 'reduce' : 'no-preference',
    });
    await context.route('**/*', async (route) => {
      const url = route.request().url();
      if (/^(data|blob|about):/.test(url) || isOnThisMachine(url)) await route.continue();
      else await route.abort('blockedbyclient');
    });
    const page = await context.newPage();
    for (const address of addresses) {
      await page.goto(address, { waitUntil: 'load' });
      // Entrance motion lasts under a second (docs/plan/05-design.md §3); the capture waits for it to end.
      await page.waitForTimeout(1200);
      const stem = join(out, `${fileStem(address)}-${size.width}x${size.height}`);
      const shot = { address, size, top: `${stem}-top.png`, full: `${stem}-full.png` };
      await page.screenshot({ path: shot.top });
      await page.screenshot({ path: shot.full, fullPage: true });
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
}

/**
 * Reads `--out <directory> [--reduced-motion] <address>...`.
 * Returns null when the arguments cannot be used.
 */
export function parseArguments(argv: readonly string[]): Arguments | null {
  const position = argv.indexOf('--out');
  const out = position === -1 ? undefined : argv[position + 1];
  if (out === undefined || out.startsWith('--')) return null;
  const addresses = argv.filter(
    (argument, index) =>
      index !== position && index !== position + 1 && argument !== '--reduced-motion',
  );
  if (addresses.length === 0 || addresses.some((address) => !isOnThisMachine(address))) return null;
  return { out: resolve(out), addresses, reducedMotion: argv.includes('--reduced-motion') };
}

if (import.meta.main) {
  const parsed = parseArguments(process.argv.slice(2));
  if (parsed === null) {
    process.stderr.write(
      'Usage: screenshots --out <directory> [--reduced-motion] <address> [<address> ...]\nEvery address must be on this machine.\n',
    );
    process.exitCode = 2;
  } else {
    const browser = await webkit.launch();
    try {
      const shots = await capture(browser, parsed.addresses, parsed.out, REVIEW_SIZES, {
        reducedMotion: parsed.reducedMotion,
      });
      for (const shot of shots) process.stdout.write(`${shot.top}\n${shot.full}\n`);
    } finally {
      await browser.close();
    }
  }
}
