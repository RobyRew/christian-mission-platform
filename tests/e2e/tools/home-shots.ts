/**
 * Takes the home page's screenshots for the design review (docs/slices/P1-06.md, decision 24 and rulings 6
 * and 26), in WebKit, from the build of `apps/web` against the home fixture's database.
 *
 *   npm run build
 *   npm run home-shots --workspace @platform/e2e -- --out <directory outside the repository>
 *
 * The command builds nothing: it starts the build `npm run build` left in `apps/web`. It prepares the
 * fixture's database and files (support/home-fixture.ts, the same setup the browser tests run), starts the
 * fifth instance of `web` with the settings the test runner gives it (playwright.config.ts), publishes the
 * page that holds every section (`everySectionBlocks`: a numbers block, a donate band with its link and the
 * final call among them), and writes the captures of `HOME_CAPTURES`:
 *
 * - every state in English, and the page with no featured season, at the six review widths: the first
 *   viewport at each, and the whole page at 375 and 1280;
 * - `registration_open` with reduced motion at 375 and 1280, the first viewport and the whole page;
 * - `registration_open` in Spanish at 375 and 390, the first viewport and the whole page;
 * - the story at 1280 at each scene's pin, at a scroll position read from the page: the place, within the
 *   pinned scroll, where that scene alone is drawn;
 * - `registration_open` in Romanian with every field at its limit (`fillToLimits`) at 375, 390 and 1280,
 *   the first viewport and the whole page, and at 320x568 the first viewport.
 *
 * Before each shot the countdown is paused with its own pause control, so that no digit is caught part way
 * through its roll. Before each whole-page shot the page is scrolled from top to bottom one viewport at a
 * time, and the story's row of cards on a phone from its first card to its last, so that pictures that load
 * as they come near the viewport and scenes that fade in as they enter are drawn; the command waits for
 * every drawn picture to decode, scrolls back to the top and waits for the page to settle.
 *
 * It stops the server and drops the database at the end, also when a step fails. The pictures are the
 * fixture's generated ones; no photograph enters a capture.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type Browser, type Page, webkit } from '@playwright/test';
import { withDatabase } from '@platform/db/address';
import { withClient } from '@platform/db/client';

import config from '../playwright.config.ts';
import prepareHome, {
  everySectionBlocks,
  fillToLimits,
  homeDatabaseUrls,
  type PublicState,
  publishHome,
  setFeaturedState,
  unfeatureSeason,
} from '../support/home-fixture.ts';
import { HOME_DATABASE, WEB_HOME_ORIGIN } from '../support/servers.ts';
import { REVIEW_SIZES, type ReviewSize, reviewContext, SETTLE } from './screenshots.ts';

/** The repository's root: the directory the screenshots must be written outside of. */
const REPOSITORY = fileURLToPath(new URL('../../../', import.meta.url));

/** The page with no featured season, then every public state in the order a season passes through them. */
export const HOME_STATES: readonly (PublicState | 'none')[] = [
  'none',
  'announced',
  'registration_open',
  'preparation',
  'in_mission',
  'thanks',
];

type Language = 'en' | 'ro' | 'es';

/** One review size by its width. */
function sized(width: number): ReviewSize {
  const size = REVIEW_SIZES.find((candidate) => candidate.width === width);
  if (size === undefined) throw new Error(`No review size is ${String(width)} wide`);
  return size;
}

/**
 * Reads `--out <directory>`. Returns null without a directory, with another argument, or when the directory
 * is inside the repository.
 */
export function parseHomeArguments(argv: readonly string[]): { out: string } | null {
  const [flag, value, ...rest] = argv;
  if (flag !== '--out' || value === undefined || value.startsWith('--') || rest.length > 0) {
    return null;
  }
  const out = resolve(value);
  const inside = relative(REPOSITORY, out);
  if (inside === '' || (!inside.startsWith('..') && !isAbsolute(inside))) return null;
  return { out };
}

// ---------------------------------------------------------------------------------------------------------
// The server and the database
// ---------------------------------------------------------------------------------------------------------

interface ServerEntry {
  command: string;
  cwd: string;
  env: Record<string, string>;
  url: string;
}

/** The fifth instance of `web` as the test runner starts it: found in its configuration by its port. */
function homeServerEntry(): ServerEntry {
  const servers = config.webServer === undefined ? [] : [config.webServer].flat();
  const port = new URL(WEB_HOME_ORIGIN).port;
  for (const server of servers) {
    if (server.env?.['PORT'] === port && server.cwd !== undefined && server.url !== undefined) {
      return { command: server.command, cwd: server.cwd, env: server.env, url: server.url };
    }
  }
  throw new Error(`playwright.config.ts starts no server on port ${port}`);
}

/** Whether something answers at `url` now. */
async function answers(url: string): Promise<boolean> {
  try {
    const response = await fetch(url);
    return response.ok;
  } catch {
    return false;
  }
}

/** How long the server may take to answer its probe after it is started, in milliseconds. */
const START_LIMIT = 30_000;

/** How long the server may take to stop after it is asked, before it is killed, in milliseconds. */
const STOP_LIMIT = 5_000;

function wait(ms: number): Promise<void> {
  return new Promise((done) => {
    setTimeout(done, ms);
  });
}

/**
 * Starts the fifth instance from the build in its directory, in a process group of its own so that the
 * stop reaches the shell and the server it runs. Refuses when the build is missing or another server
 * answers on the port, since its answers would be taken for this build's.
 */
async function startServer(entry: ServerEntry): Promise<ChildProcess> {
  const manifest = JSON.parse(readFileSync(join(entry.cwd, 'package.json'), 'utf8')) as {
    main?: string;
  };
  if (manifest.main === undefined || !existsSync(join(entry.cwd, manifest.main))) {
    throw new Error(`No build in ${entry.cwd}: run npm run build first`);
  }
  if (await answers(entry.url)) {
    throw new Error(`A server answers at ${entry.url} already: stop it first`);
  }
  const child = spawn(entry.command, {
    cwd: entry.cwd,
    env: { ...process.env, ...entry.env },
    shell: true,
    detached: true,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', (chunk: Buffer) => {
    errors = `${errors}${chunk.toString('utf8')}`.slice(-4_000);
  });
  const deadline = Date.now() + START_LIMIT;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`The server stopped as it started (${String(child.exitCode)}):\n${errors}`);
    }
    if (await answers(entry.url)) return child;
    await wait(250);
  }
  await stopServer(child);
  throw new Error(`The server did not answer at ${entry.url} within ${String(START_LIMIT)} ms`);
}

/** Stops the server's process group, and kills it when it has not stopped within `STOP_LIMIT`. */
async function stopServer(child: ChildProcess): Promise<void> {
  const group = child.pid;
  if (group === undefined || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((done) => {
    child.once('exit', () => {
      done();
    });
  });
  const signal = (name: NodeJS.Signals): void => {
    try {
      process.kill(-group, name);
    } catch {
      // The group is gone already.
    }
  };
  signal('SIGTERM');
  const stopped = await Promise.race([exited.then(() => true), wait(STOP_LIMIT).then(() => false)]);
  if (!stopped) {
    signal('SIGKILL');
    await exited;
  }
}

/**
 * Drops the home database, closing what is still connected to it. It connects to the cluster's `postgres`
 * database, which every cluster holds, so that it drops a database the fixture left half made as well.
 */
async function dropHome(): Promise<void> {
  await withClient(withDatabase(homeDatabaseUrls().admin, 'postgres'), async (client) => {
    await client.query(
      `drop database if exists ${client.escapeIdentifier(HOME_DATABASE)} with (force)`,
    );
  });
}

// ---------------------------------------------------------------------------------------------------------
// The captures
// ---------------------------------------------------------------------------------------------------------

/** The address of the home page in `language`; English is the default, at the root without a parameter. */
function homeAddress(language: Language): string {
  return language === 'en' ? `${WEB_HOME_ORIGIN}/` : `${WEB_HOME_ORIGIN}/?lang=${language}`;
}

/** The smallest phone the page is held to: Romanian at its limits is captured there too (ruling 26). */
const SMALLEST_PHONE: ReviewSize = { width: 320, height: 568 };

export interface Capture {
  /** The start of each file name, which names the language, the state and the form. */
  name: string;
  /** The state the fixture is put into before the capture. */
  state: PublicState | 'none';
  language: Language;
  sizes: readonly ReviewSize[];
  /** The widths at which the whole page is captured besides the first viewport. */
  whole: ReadonlySet<number>;
  reducedMotion: boolean;
  /** Whether the page has every field at its limit in Romanian (`fillToLimits`), which is not undone. */
  limits: boolean;
}

/**
 * Every capture of the review, in the order they are taken. The ones at the limits come last, since
 * `fillToLimits` rewrites the season's and the page's Romanian and nothing puts it back.
 */
export const HOME_CAPTURES: readonly Capture[] = [
  ...HOME_STATES.map((state): Capture => ({
    name: `en-${state}`,
    state,
    language: 'en',
    sizes: REVIEW_SIZES,
    whole: new Set([375, 1280]),
    reducedMotion: false,
    limits: false,
  })),
  {
    name: 'en-registration_open-reduced',
    state: 'registration_open',
    language: 'en',
    sizes: [sized(375), sized(1280)],
    whole: new Set([375, 1280]),
    reducedMotion: true,
    limits: false,
  },
  {
    name: 'es-registration_open',
    state: 'registration_open',
    language: 'es',
    sizes: [sized(375), sized(390)],
    whole: new Set([375, 390]),
    reducedMotion: false,
    limits: false,
  },
  {
    name: 'ro-registration_open-limits',
    state: 'registration_open',
    language: 'ro',
    sizes: [SMALLEST_PHONE, sized(375), sized(390), sized(1280)],
    whole: new Set([375, 390, 1280]),
    reducedMotion: false,
    limits: true,
  },
];

/**
 * The next place of a scroll that moves `step` at a time from `current` to `end`: `end` itself when a step
 * would pass it, and null once `end` is reached. Throws for a step that does not move, which would scroll
 * for ever.
 */
export function nextScrollStop(current: number, step: number, end: number): number | null {
  if (!(step > 0)) throw new RangeError(`A scroll step of ${String(step)} does not move`);
  if (current >= end) return null;
  return Math.min(current + step, end);
}

/** The most steps one scroll through a page or a row takes before the command gives up on it. */
const MAX_SCROLL_STEPS = 200;

/** How long the command waits at each step of a scroll for what the step starts to load, in ms. */
const STEP_WAIT = 250;

/** How long the drawn pictures may take to load and decode after a scroll through the page, in ms. */
const DECODE_LIMIT = 20_000;

/** How long the command waits after pausing the countdown for a digit's roll (300 ms, 05 §3) to end. */
const ROLL_WAIT = 600;

/** Waits two frames, by which ScrollTrigger has drawn the scroll position just set. */
async function scrollTo(page: Page, top: number): Promise<void> {
  await page.evaluate(async (y) => {
    window.scrollTo({ top: y, behavior: 'instant' });
    await new Promise<void>((done) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          done();
        });
      });
    });
  }, top);
  await page.waitForTimeout(60);
}

/**
 * Pauses the countdown with its own control, when the page draws one (its script shows it; a state with no
 * countdown has none), takes the focus off the control so that no focus ring is captured, and scrolls back
 * to the top, which the click leaves when it scrolled the control into view. Throws when the control does
 * not turn to its play form, since the shots would then catch the digits rolling.
 */
async function pauseCountdown(page: Page): Promise<void> {
  const control = page.locator('[data-countdown-pause]');
  if ((await control.count()) === 0 || !(await control.first().isVisible())) return;
  await control.first().click();
  await control.first().locator('[data-icon="play"]').waitFor({ state: 'visible' });
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await scrollTo(page, 0);
  await page.waitForTimeout(ROLL_WAIT);
}

/**
 * Scrolls each row of cards the page lays out sideways (the story on a phone) from its first card to its
 * last one width at a time, with the row in the viewport, then back to its first card.
 */
async function scrollRows(page: Page): Promise<void> {
  const rows = page.locator('[data-story-track]');
  for (let index = 0; index < (await rows.count()); index += 1) {
    const row = rows.nth(index);
    const size = await row.evaluate((element) => ({
      width: element.clientWidth,
      end: element.scrollWidth - element.clientWidth,
    }));
    if (size.end <= 1 || size.width <= 0) continue;
    await row.scrollIntoViewIfNeeded();
    let left: number | null = 0;
    for (let steps = 0; left !== null; steps += 1) {
      if (steps > MAX_SCROLL_STEPS) throw new Error('The story row did not reach its end');
      await row.evaluate((element, x) => {
        element.scrollTo({ left: x, behavior: 'instant' });
      }, left);
      await page.waitForTimeout(STEP_WAIT);
      left = nextScrollStop(left, size.width, size.end);
    }
    await row.evaluate((element) => {
      element.scrollTo({ left: 0, behavior: 'instant' });
    });
  }
}

/**
 * Waits for every picture the page draws (one with a box: a copy hidden at this width has none) to load
 * and decode. Throws with the pictures that have not within `DECODE_LIMIT`, or that failed to load.
 */
async function picturesDecoded(page: Page): Promise<void> {
  const missing = await page.evaluate(async (limit) => {
    const drawn = [...document.images].filter((image) => image.getClientRects().length > 0);
    const decoded = new Set<HTMLImageElement>();
    const pending = drawn.map(async (image) => {
      if (!image.complete) {
        await new Promise<void>((done) => {
          const settle = (): void => {
            done();
          };
          image.addEventListener('load', settle, { once: true });
          image.addEventListener('error', settle, { once: true });
        });
      }
      await image.decode().catch(() => undefined);
      if (image.naturalWidth > 0) decoded.add(image);
    });
    await Promise.race([
      Promise.all(pending),
      new Promise<void>((done) => {
        setTimeout(done, limit);
      }),
    ]);
    return drawn
      .filter((image) => !decoded.has(image))
      .map((image) => image.currentSrc || image.src || image.alt);
  }, DECODE_LIMIT);
  if (missing.length > 0) {
    throw new Error(
      `Pictures not decoded within ${String(DECODE_LIMIT)} ms: ${missing.join(', ')}`,
    );
  }
}

/**
 * Scrolls the story's row of cards through, then the page from top to bottom one viewport at a time (the
 * end read at each step, since a pinned scene lengthens the page as it is reached), waits for every drawn
 * picture to decode, scrolls back to the top and waits for the page to settle (ruling 26).
 */
async function scrollThrough(page: Page): Promise<void> {
  await scrollRows(page);
  let top: number | null = 0;
  for (let steps = 0; top !== null; steps += 1) {
    if (steps > MAX_SCROLL_STEPS) throw new Error('The page did not reach its end');
    await scrollTo(page, top);
    await page.waitForTimeout(STEP_WAIT);
    const view = await page.evaluate(() => ({
      height: window.innerHeight,
      end: document.documentElement.scrollHeight - window.innerHeight,
    }));
    top = nextScrollStop(top, view.height, view.end);
  }
  await picturesDecoded(page);
  await scrollTo(page, 0);
  await page.waitForTimeout(SETTLE);
}

/** Loads the page, waits for the entrance to end and pauses the countdown. */
async function load(page: Page, language: Language): Promise<void> {
  await page.goto(homeAddress(language), { waitUntil: 'load' });
  await page.waitForTimeout(SETTLE);
  await pauseCountdown(page);
}

/**
 * Captures the first viewport at each size, and the whole page at the sizes `whole` names after a scroll
 * through it.
 */
async function captureAt(browser: Browser, out: string, capture: Capture): Promise<string[]> {
  const files: string[] = [];
  for (const size of capture.sizes) {
    const context = await reviewContext(browser, size, capture.reducedMotion);
    try {
      const page = await context.newPage();
      await load(page, capture.language);
      const stem = join(out, `${capture.name}-${String(size.width)}x${String(size.height)}`);
      await page.screenshot({ path: `${stem}-top.png` });
      files.push(`${stem}-top.png`);
      if (capture.whole.has(size.width)) {
        await scrollThrough(page);
        await page.screenshot({ path: `${stem}-full.png`, fullPage: true });
        files.push(`${stem}-full.png`);
      }
    } finally {
      await context.close();
    }
  }
  return files;
}

/** How long the story's script may take to pin it after the page loads, in milliseconds. */
const PIN_LIMIT = 15_000;

/** How many places of the pinned scroll are read to find where each scene is drawn alone. */
const PIN_SAMPLES = 60;

/** The scroll range of the pinned story, read from the spacer ScrollTrigger wraps the track in. */
function pinnedRange(page: Page): Promise<{ start: number; end: number; scenes: number } | null> {
  return page.evaluate(() => {
    const story = document.querySelector('[data-story-pinned]');
    const track = story?.querySelector<HTMLElement>('[data-story-track]');
    const spacer = track?.parentElement;
    if (track === undefined || track === null || spacer === null || spacer === undefined)
      return null;
    if (!spacer.classList.contains('pin-spacer')) return null;
    const bar = document.querySelector('[data-site-bar]')?.getBoundingClientRect().height ?? 0;
    const start = spacer.getBoundingClientRect().top + window.scrollY - bar;
    const distance = spacer.offsetHeight - track.offsetHeight;
    const scenes = track.querySelectorAll('[data-story-scene]').length;
    return { start: Math.round(start), end: Math.round(start + distance), scenes };
  });
}

/** The opacity of each scene of the story, as drawn now. */
function sceneOpacities(page: Page): Promise<number[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-story-scene]')].map((scene) =>
      Number.parseFloat(getComputedStyle(scene).opacity),
    ),
  );
}

/**
 * For each scene, the middle of the longest run of sampled positions at which it alone is drawn: its
 * opacity is 1 and every other scene's is 0.
 */
export function pinPositions(samples: readonly { top: number; opacities: number[] }[]): number[] {
  const scenes = samples[0]?.opacities.length ?? 0;
  const positions: number[] = [];
  for (let scene = 0; scene < scenes; scene += 1) {
    let best: number[] = [];
    let run: number[] = [];
    for (const sample of samples) {
      const alone = sample.opacities.every((opacity, index) =>
        index === scene ? opacity >= 0.99 : opacity <= 0.01,
      );
      if (alone) {
        run.push(sample.top);
        if (run.length > best.length) best = [...run];
      } else {
        run = [];
      }
    }
    const middle = best[Math.floor(best.length / 2)];
    if (middle === undefined)
      throw new Error(`No scroll position draws scene ${String(scene + 1)}`);
    positions.push(middle);
  }
  return positions;
}

/**
 * The story at 1280 at each scene's pin, in `registration_open`. The page is loaded with motion, scrolled
 * to the story so that the script loads GSAP and pins it, and the pinned scroll is read at `PIN_SAMPLES`
 * places; each scene is then captured where it alone is drawn, after its picture has decoded.
 */
async function capturePins(
  browser: Browser,
  out: string,
): Promise<{ files: string[]; positions: number[] }> {
  await enter('registration_open');
  const size = sized(1280);
  const context = await reviewContext(browser, size);
  try {
    const page = await context.newPage();
    await load(page, 'en');
    await page.locator('[data-story]').scrollIntoViewIfNeeded();
    await page.waitForSelector('[data-story-pinned] .pin-spacer [data-story-track]', {
      state: 'attached',
      timeout: PIN_LIMIT,
    });
    await page.waitForTimeout(SETTLE);
    const range = await pinnedRange(page);
    if (range === null) throw new Error('The story is marked pinned but has no pin spacer');
    const samples: { top: number; opacities: number[] }[] = [];
    for (let index = 0; index <= PIN_SAMPLES; index += 1) {
      const top = Math.round(range.start + ((range.end - range.start) * index) / PIN_SAMPLES);
      await scrollTo(page, top);
      samples.push({ top, opacities: await sceneOpacities(page) });
    }
    const positions = pinPositions(samples);
    const files: string[] = [];
    for (const [index, top] of positions.entries()) {
      await scrollTo(page, top);
      await picturesDecoded(page);
      await page.waitForTimeout(SETTLE);
      const file = join(
        out,
        `en-registration_open-story-pin-${String(index + 1)}-${String(size.width)}x${String(size.height)}.png`,
      );
      await page.screenshot({ path: file });
      files.push(file);
    }
    return { files, positions };
  } finally {
    await context.close();
  }
}

/** Puts the fixture into `state`: the seeded season featured in it, or no season featured. */
async function enter(state: PublicState | 'none'): Promise<void> {
  if (state === 'none') await unfeatureSeason();
  else await setFeaturedState(state);
}

/**
 * Publishes the page that holds every section, then runs every capture of `HOME_CAPTURES` into `out`,
 * with the story's pins before the first capture at the limits, and returns the files written, in order.
 */
export async function captureHome(browser: Browser, out: string): Promise<string[]> {
  mkdirSync(out, { recursive: true });
  const blocks = await everySectionBlocks();
  await publishHome(blocks);
  const files: string[] = [];
  const pins = async (): Promise<void> => {
    const taken = await capturePins(browser, out);
    process.stdout.write(`story pins at 1280, scroll positions: ${taken.positions.join(', ')}\n`);
    files.push(...taken.files);
  };
  const firstLimits = HOME_CAPTURES.findIndex((capture) => capture.limits);
  for (const [index, capture] of HOME_CAPTURES.entries()) {
    if (index === firstLimits) await pins();
    await enter(capture.state);
    // Fills the fields of the state just entered, on the page with every section.
    if (index === firstLimits) await fillToLimits(blocks);
    files.push(...(await captureAt(browser, out, capture)));
  }
  if (firstLimits === -1) await pins();
  return files;
}

/**
 * Prepares the fixture, starts the fifth instance and hands its origin to `work`; then stops the server
 * and drops the database, whether `work` ended or threw.
 */
export async function withHomeSite<T>(work: (origin: string) => Promise<T>): Promise<T> {
  const entry = homeServerEntry();
  let server: ChildProcess | undefined;
  try {
    await prepareHome();
    server = await startServer(entry);
    return await work(WEB_HOME_ORIGIN);
  } finally {
    if (server !== undefined) await stopServer(server);
    await dropHome();
  }
}

if (import.meta.main) {
  const parsed = parseHomeArguments(process.argv.slice(2));
  if (parsed === null) {
    process.stderr.write(
      'Usage: npm run build, then home-shots --out <directory outside the repository>\n',
    );
    process.exitCode = 2;
  } else {
    const { out } = parsed;
    await withHomeSite(async () => {
      const browser = await webkit.launch();
      try {
        const files = await captureHome(browser, out);
        process.stdout.write(files.map((file) => `${file}\n`).join(''));
      } finally {
        await browser.close();
      }
    });
  }
}
