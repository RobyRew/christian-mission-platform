import { devices, type Locator, type Page } from '@playwright/test';

import { a11yViolations } from '../support/a11y.ts';
import { expect, test } from '../support/fixtures.ts';
import { giveBandLook } from '../support/give-band.ts';
import {
  DONATE_SENTENCE,
  everySectionBlocks,
  fillToLimits,
  HOME_SEASON,
  homeBlocks,
  NUMBER_LABELS,
  NUMBERS_HEADING,
  OTHER_WAYS,
  type PublicState,
  publishHome,
  resetHome,
  setFeaturedState,
  setSeasonStart,
  setSeasonWords,
  unfeatureSeason,
} from '../support/home-fixture.ts';
import { watchRefusals } from '../support/policy.ts';
import { APP_ORIGIN, HOME_TAG, ORGANISATION, WEB_HOME_ORIGIN } from '../support/servers.ts';

// docs/slices/P1-06.md, acceptance tests 23 to 32 and 34, with the page in the order of docs/slices/P1-22.md, 3.14:
// the home page in WebKit on a phone, against the fifth instance of the site and the database the home fixture fills (support/home-fixture.ts).

const HOME = `${WEB_HOME_ORIGIN}/`;
/** Where the apply action of the seeded season leads (decision 6). */
const APPLY = `${APP_ORIGIN}/apply/${HOME_SEASON.slug}`;
const LOCALES = ['en', 'ro', 'es'] as const;
type Locale = (typeof LOCALES)[number];

const DAY = 86_400_000;

/** The words of the page this file reads, as packages/i18n and the seed give them. */
const QUALIFIER: Record<Locale, string> = { en: 'your time', ro: 'ora ta', es: 'en tu hora local' };
const START_LINE: Record<Locale, RegExp> = { en: /^Starts /, ro: /^Începe /, es: /^Empieza / };
const SEASON_NAME = 'Summer Camps 2027';
const SEASON_SENTENCE = 'Join a team of the summer camps.';
const DEFAULT_FINAL_LINE = 'Come with us';
const SEEDED_FINAL_LINE = 'Ready to come along?';

/** The fixture's page and the state is shared by every test of this file: they run one after another. */
test.describe.configure({ mode: 'default' });

// The acceptance tests name WebKit for these; the fixture's database is one for the run, and a second
// browser changing the featured season beside the first would change what the first reads.
test.skip(
  ({ browserName }) => browserName !== 'webkit',
  'The home page tests 23 to 34 run in WebKit (docs/slices/P1-06.md, "Browser")',
);

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function box(locator: Locator): Promise<Box> {
  const found = await locator.boundingBox();
  if (found === null) throw new Error('The element is not laid out.');
  return found;
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** The hero: the section (or header) that holds the page's one `h1` (decision 5). */
function hero(page: Page): Locator {
  return page.locator('main h1').locator('xpath=ancestor::*[self::section or self::header][1]');
}

/** The countdown, which carries the start instant for its script (packages/home, "src/client/countdown.ts"). */
function countdown(page: Page): Locator {
  return page.locator('[data-starts-at]');
}

/** The row of the hero's action, with what the days of registration say beside it. */
function actionRow(page: Page): Locator {
  return hero(page).locator('.hero-act');
}

/** Whether the page is no wider than the screen. */
function fitsTheScreen(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}

/**
 * The text of each section of the page's main element that comes after the hero, in order: the sections
 * that are not inside another, laid out, from the one after the section holding the `h1`.
 */
function sectionsAfterHero(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const main = document.querySelector('main');
    if (main === null) throw new Error('The page has no main element.');
    const top = [...main.querySelectorAll('section')].filter(
      (section) =>
        (section.parentElement?.closest('section') ?? null) === null &&
        section.getClientRects().length > 0,
    );
    const heroIndex = top.findIndex((section) => section.querySelector('h1') !== null);
    return top
      .slice(heroIndex + 1)
      .map((section) => section.textContent.replace(/\s+/g, ' ').trim());
  });
}

/**
 * Waits until no animation or transition runs: the hero's entrance has played and the bar's pill has
 * finished fading. The countdown's digits roll each second and are left out.
 */
async function entranceDone(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => {
      const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null;
      return (
        animation.playState !== 'running' ||
        (target !== null && target.closest('[data-starts-at]') !== null)
      );
    }),
  );
}

/** Scrolls the page to its end in steps of one viewport, so that everything that waits for sight runs. */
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

// ---------------------------------------------------------------------------------------------------------
// 23. The apply action in the first viewport, and the bar's pill
// ---------------------------------------------------------------------------------------------------------

async function expectApplyInFirstViewport(page: Page): Promise<void> {
  await entranceDone(page);
  const anchor = page.locator('[data-apply-anchor]');
  await expect(anchor).toHaveCount(1);
  const measured = await box(anchor);
  expect(measured.y).toBeGreaterThanOrEqual(0);
  expect(measured.y + measured.height).toBeLessThanOrEqual(667);
}

test.describe('the apply action at 375 by 667', { tag: HOME_TAG }, () => {
  test.use({ viewport: { width: 375, height: 667 } });

  for (const locale of LOCALES) {
    test(`is inside the first viewport (${locale})`, async ({ page }) => {
      await page.goto(`${HOME}?lang=${locale}`);
      await expectApplyInFirstViewport(page);
      await expect(page.locator('[data-apply-anchor]')).toHaveAttribute('href', APPLY);
    });
  }

  // The bar has the pill from 40 rem of itself; on a phone the sign-in stands there (docs/slices/P1-23.md, section 2).
  test("keeps the bar's pill hidden until the hero's apply action leaves the screen", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto(HOME);
    await expect(page.locator('[data-site-bar]')).toHaveAttribute('data-pill-ready', '');
    const pill = page.locator('[data-bar-apply]');
    await expect(pill).toBeHidden();

    const bottom = await page
      .locator('[data-apply-anchor]')
      .evaluate((element) => element.getBoundingClientRect().bottom + window.scrollY);
    await page.evaluate((y) => {
      window.scrollTo(0, y);
    }, bottom + 8);

    await expect(pill).toBeVisible();
    await expect(pill).toHaveAttribute('href', APPLY);

    // The call at the end of the page is the same action: while it is in sight the bar does not say it twice.
    const last = page.locator('main [data-apply-end]');
    await expect(last).toHaveCount(1);
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await expect(pill).toBeHidden();

    await page.evaluate(() => {
      window.scrollTo(0, 0);
    });
    await expect(pill).toBeHidden();
  });

  test.describe('with every field of the hero, the words and the facts at their limits', () => {
    test.beforeAll(async () => {
      await fillToLimits();
    });
    test.afterAll(async () => {
      await resetHome();
    });

    test('is inside the first viewport in Romanian', async ({ page }) => {
      await page.goto(`${HOME}?lang=ro`);
      await expectApplyInFirstViewport(page);
      expect(await fitsTheScreen(page)).toBe(true);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------
// The length of the page (docs/slices/P1-22.md, 3.14)
// ---------------------------------------------------------------------------------------------------------

test.describe('the length of the page on a phone', { tag: HOME_TAG }, () => {
  const PHONE = { width: 390, height: 844 };
  test.use({ viewport: PHONE });
  test.beforeAll(resetHome);

  for (const locale of LOCALES) {
    test(`is at most five screens, with at most five questions (${locale})`, async ({ page }) => {
      await page.goto(`${HOME}?lang=${locale}`);
      await entranceDone(page);
      await scrollToTheEnd(page);

      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(
        5 * PHONE.height,
      );
      expect(await page.locator('main details').count()).toBeLessThanOrEqual(5);
    });

    test(`ends with the action and Share on one line at 320 px (${locale})`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await page.goto(`${HOME}?lang=${locale}`);
      const action = await box(page.locator('main [data-apply-end]'));
      const share = await box(page.locator('main [data-share-open]'));
      expect(Math.abs(share.y - action.y)).toBeLessThanOrEqual(1);
      expect(share.x).toBeGreaterThanOrEqual(action.x + action.width);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------
// 24. Each state
// ---------------------------------------------------------------------------------------------------------

/**
 * The in-mission words. In `in_mission` the default headline says them and the countdown's place is empty,
 * so the hero says them once (the lead's ruling 20, which reads ruling 10's cell so); a counting state draws
 * them in the countdown's place only past the start instant.
 */
const IN_MISSION_LINE = 'We are there now';

type Action = 'apply' | 'notify' | 'donate' | 'look';

interface StateView {
  headline: string;
  seasonName: boolean;
  action: Action;
  countdown: boolean;
  /** Whether the hero says the in-mission words, once (ruling 20). */
  inMissionLine: boolean;
  /** What the days of registration say beside the action. */
  open?: string;
  /** The season's facts, by label. */
  facts: { when: boolean; who: boolean; cost: boolean };
  /** The text of each kind of section, and whether the state shows it. */
  shown: {
    factsItems: boolean;
    day: boolean;
    dates: boolean;
    questions: boolean;
    numbers: boolean;
    donate: boolean;
    seededFinal: boolean;
  };
  /** The section that comes right after the hero, when the state moves one there. */
  first?: string;
}

const SECTION_TEXT: Record<keyof StateView['shown'], string> = {
  factsItems: 'Five villages',
  day: 'Games in the yard',
  dates: 'Add the dates to my calendar',
  questions: 'Do I need to speak Romanian?',
  numbers: NUMBERS_HEADING,
  donate: DONATE_SENTENCE,
  seededFinal: SEEDED_FINAL_LINE,
};

const ALL_SHOWN = {
  factsItems: true,
  day: true,
  dates: true,
  questions: true,
  numbers: true,
  donate: true,
  seededFinal: false,
};

// The announced season opens its registration in some days, whatever day the tests run on: a first day that has
// passed is not said.
const OPENS_IN = 20;
function opensInWords(): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(Date.now() + OPENS_IN * 86_400_000);
}

// The states of docs/slices/P1-22.md, 3.14, with the seed's words: the season has its own for `registration_open`
// and a headline for `thanks`. Without words of its own the season's name is the headline while people may still
// come, and the state's default line in the others.
const STATES: Record<PublicState | 'none', StateView> = {
  announced: {
    headline: SEASON_NAME,
    seasonName: true,
    action: 'notify',
    countdown: true,
    inMissionLine: false,
    open: `Applications open on ${opensInWords()}`,
    facts: { when: true, who: true, cost: true },
    shown: ALL_SHOWN,
  },
  registration_open: {
    headline: 'Applications are open',
    seasonName: true,
    action: 'apply',
    countdown: true,
    inMissionLine: false,
    open: 'Open until 31 May',
    facts: { when: true, who: true, cost: true },
    shown: { ...ALL_SHOWN, seededFinal: true },
  },
  preparation: {
    headline: 'The team is getting ready',
    seasonName: true,
    action: 'notify',
    countdown: true,
    inMissionLine: false,
    open: 'Applications are closed',
    facts: { when: true, who: false, cost: true },
    shown: ALL_SHOWN,
  },
  in_mission: {
    headline: IN_MISSION_LINE,
    seasonName: true,
    action: 'donate',
    countdown: false,
    inMissionLine: true,
    facts: { when: true, who: false, cost: false },
    shown: ALL_SHOWN,
  },
  thanks: {
    headline: 'Thank you for this summer',
    seasonName: true,
    action: 'look',
    countdown: false,
    inMissionLine: false,
    facts: { when: false, who: false, cost: false },
    shown: {
      factsItems: false,
      day: false,
      dates: false,
      questions: false,
      numbers: true,
      donate: false,
      seededFinal: false,
    },
    first: 'Voices from the camps',
  },
  none: {
    headline: 'A summer that stays with you.',
    seasonName: false,
    action: 'notify',
    countdown: false,
    inMissionLine: false,
    facts: { when: false, who: false, cost: false },
    shown: { ...ALL_SHOWN, dates: false },
  },
};

/** Puts the featured season into `state`, or features none. */
async function setState(state: PublicState | 'none'): Promise<void> {
  if (state === 'none') await unfeatureSeason();
  else await setFeaturedState(state);
}

async function expectMainAction(page: Page, action: Action): Promise<void> {
  const top = hero(page);
  const anchors = page.locator('[data-apply-anchor]');
  const notify = top.getByRole('link', { name: 'Get notified', exact: true });
  const look = top.getByRole('link', { name: 'See how it went', exact: true });
  const donate = top.getByRole('link', { name: 'Donate' });
  const toApp = top.locator(`a[href^="${APP_ORIGIN}"]`);

  // The main action of every state is marked: the season's button of the bar steps aside while it is on screen.
  await expect(anchors).toHaveCount(1);
  if (action === 'apply') {
    // The hero's apply action names the season's year (concept C, D-44): the seeded season starts in 2027.
    const apply = top.getByRole('link', { name: 'Apply for 2027', exact: true });
    await expect(apply).toHaveAttribute('href', APPLY);
    await expect(apply).toHaveAttribute('data-apply-anchor');
  }

  if (action === 'notify') await expect(notify).toHaveAttribute('href', '/newsletter');
  else await expect(notify).toHaveCount(0);

  // What the season left: the gallery while it is shown, else the voices of this page.
  if (action === 'look') await expect(look).toHaveAttribute('href', /^(?:\/gallery|#voices)$/);
  else await expect(look).toHaveCount(0);

  if (action === 'donate') {
    await expect(donate).toBeVisible();
    // On this page to its give band, which says what a gift pays for; the hero posts nothing.
    await expect(donate).toHaveAttribute('href', '#bfixdonate1');
    await expect(page.locator('#bfixdonate1')).toContainText(DONATE_SENTENCE);
    await expect(top.locator('form')).toHaveCount(0);
    // The secondary form: no fill (05 §2; the lead's reading 3).
    await expect(donate).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  } else {
    await expect(donate).toHaveCount(0);
  }

  // The hero leads to the application service for the apply action alone.
  await expect(toApp).toHaveCount(action === 'apply' ? 1 : 0);
}

test.describe('the page in each state of the featured season', { tag: HOME_TAG }, () => {
  test.beforeAll(async () => {
    await publishHome(await everySectionBlocks());
  });
  test.afterAll(async () => {
    await setSeasonStart(null);
    await resetHome();
  });

  for (const [state, view] of Object.entries(STATES) as [PublicState | 'none', StateView][]) {
    test(`shows the parts of ${state} in their order`, async ({ page }) => {
      await setSeasonStart(state === 'announced' ? 200 : null, OPENS_IN);
      await setState(state);
      await page.goto(HOME);

      await expect(page.locator('h1')).toHaveCount(1);
      await expect(page.locator('h1')).toHaveText(view.headline);
      await expect(hero(page).getByText(SEASON_NAME, { exact: true })).toHaveCount(
        view.seasonName ? 1 : 0,
      );
      if (state === 'registration_open') {
        await expect(hero(page).getByText(SEASON_SENTENCE, { exact: true })).toBeVisible();
      }
      await expectMainAction(page, view.action);
      if (view.open !== undefined) await expect(actionRow(page)).toContainText(view.open);
      await expect(hero(page).locator('[data-starts-at]')).toHaveCount(view.countdown ? 1 : 0);
      await expect(hero(page).getByText(IN_MISSION_LINE, { exact: true })).toHaveCount(
        view.inMissionLine ? 1 : 0,
      );

      const main = page.locator('main');
      for (const [label, shown] of [
        ['When', view.facts.when],
        ['Who can come', view.facts.who],
        ['What it costs', view.facts.cost],
      ] as const) {
        await expect(main.locator('dt').filter({ hasText: new RegExp(`^${label}$`) })).toHaveCount(
          shown ? 1 : 0,
        );
      }

      // At most four facts, and one place for each part, whatever order the editor wrote the blocks in.
      expect(await main.locator('[data-home-facts] dt').count()).toBeLessThanOrEqual(4);
      const after = await sectionsAfterHero(page);
      const order = [
        SECTION_TEXT.factsItems,
        SECTION_TEXT.day,
        SECTION_TEXT.dates,
        SECTION_TEXT.questions,
      ]
        .map((text) => after.findIndex((section) => section.includes(text)))
        .filter((index) => index >= 0);
      expect(order).toEqual([...order].sort((a, b) => a - b));
      for (const [kind, text] of Object.entries(SECTION_TEXT) as [
        keyof StateView['shown'],
        string,
      ][]) {
        expect(
          after.some((section) => section.includes(text)),
          `${kind} ${view.shown[kind] ? 'shown' : 'hidden'}`,
        ).toBe(view.shown[kind]);
      }
      // The band carries the editor's link to the other ways to give wherever it is shown.
      const otherWays = page
        .locator('main section', { hasText: DONATE_SENTENCE })
        .getByRole('link', { name: OTHER_WAYS.label, exact: true });
      if (view.shown.donate) await expect(otherWays).toHaveAttribute('href', OTHER_WAYS.href);
      else await expect(otherWays).toHaveCount(0);
      // The steps, the resources and the coming events are parts of Get ready (docs/slices/P1-22.md, 3.14).
      for (const elsewhere of ['How it works', 'Coming events', 'Prepare with us']) {
        await expect(main.getByRole('heading', { name: elsewhere })).toHaveCount(0);
      }
      // Every state ends with one call: the page's own while registration is open, else the site's action.
      expect(after.at(-1) ?? '').toContain(
        {
          apply: SEEDED_FINAL_LINE,
          notify: 'Do not miss the next mission',
          donate: 'Stand with the team',
          look: 'Come with us next time',
        }[view.action],
      );
      if (view.first !== undefined) {
        expect(after[0] ?? '').toContain(view.first);
      }
    });
  }

  // The design pass of 2026-12-09: the give band's sentence is body text, one step below the heading
  // size, so that it does not read as a heading; the band stands out by its panel, here as on Get involved
  // (pages.spec.ts). On a wide screen the sentence and the actions share one row.
  for (const size of [
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
  ]) {
    test(`draws the donate band's sentence at the body size on a panel of its own, at ${String(size.width)}`, async ({
      page,
    }) => {
      await setState('registration_open');
      await page.setViewportSize(size);
      await page.goto(HOME);
      const band = page.locator('main section', { has: page.locator('[data-donate-panel]') });
      await expect(band).toHaveCount(1);
      await expect(band).toContainText(DONATE_SENTENCE);

      const look = await giveBandLook(band);
      expect(look.tag).toBe('p');
      expect(look.sentenceSize).toBe(look.bodySize);
      expect(look.sentenceSize).toBeLessThan(look.headingSize);
      expect(look.panelGround).not.toBe(look.pageGround);
      await expect(band.getByRole('heading')).toHaveCount(0);

      const sentence = await band.getByText(DONATE_SENTENCE, { exact: true }).boundingBox();
      const donate = await band.getByRole('button', { name: 'Donate' }).boundingBox();
      if (sentence === null || donate === null) throw new Error('The band is not drawn');
      if (size.width >= 1024) {
        // One row: the button beside the sentence, not under it.
        expect(donate.y).toBeLessThan(sentence.y + sentence.height);
        expect(donate.x).toBeGreaterThan(sentence.x + sentence.width);
      } else {
        expect(donate.y).toBeGreaterThanOrEqual(sentence.y + sentence.height);
      }
    });
  }

  test('shows the evergreen hero, the organisation’s name, with no featured season and no hero block', async ({
    page,
  }) => {
    await unfeatureSeason();
    await publishHome((await everySectionBlocks()).filter((block) => block.type !== 'hero'));
    await page.goto(HOME);

    await expect(page.locator('h1')).toHaveText(ORGANISATION);
    await expect(page.locator('[data-starts-at]')).toHaveCount(0);
    await expect(hero(page).getByRole('link', { name: /^Apply/ })).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 25. The final apply call
// ---------------------------------------------------------------------------------------------------------

test.describe('the final apply call in registration_open', { tag: HOME_TAG }, () => {
  test.afterAll(async () => {
    await resetHome();
  });

  test("is the seeded page's own block, last, with nothing appended", async ({ page }) => {
    await page.goto(HOME);

    const after = await sectionsAfterHero(page);
    expect(after.at(-1) ?? '').toContain(SEEDED_FINAL_LINE);
    expect(after.some((section) => section.includes(DEFAULT_FINAL_LINE))).toBe(false);
    await expect(page.locator('#bseedcall01').getByRole('link', { name: 'Apply' })).toHaveAttribute(
      'href',
      APPLY,
    );
  });

  test('is the default call, last, on a page whose call to action was removed', async ({
    page,
  }) => {
    await publishHome((await homeBlocks()).filter((block) => block.type !== 'call_to_action'));
    await page.goto(HOME);

    const after = await sectionsAfterHero(page);
    expect(after.at(-1) ?? '').toContain(DEFAULT_FINAL_LINE);
    const last = page.locator('main [data-closing-action]');
    await expect(last.locator('[data-apply-end]')).toHaveCount(1);
    await expect(last.getByRole('link', { name: 'Apply', exact: true })).toHaveAttribute(
      'href',
      APPLY,
    );
    // Share stands beside it, at the end of the page.
    await expect(last.locator('[data-share-open]')).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------------------------
// 26. The countdown
// ---------------------------------------------------------------------------------------------------------

/** What the countdown shows: the text of its first hidden part that holds a digit, and its sentence. */
interface CountdownReading {
  digits: string;
  sentence: string;
}

function readCountdown(page: Page): Promise<CountdownReading> {
  return page.evaluate(() => {
    const root = document.querySelector('[data-starts-at]');
    if (root === null) throw new Error('The page has no countdown.');
    const hidden = [...root.querySelectorAll('[aria-hidden="true"]')].filter(
      (element) => element.parentElement?.closest('[aria-hidden="true"]') === null,
    );
    const digits = hidden.map((element) => element.textContent).join(' ');
    const sentence = [...document.querySelectorAll('main *')].find(
      (element) =>
        element.children.length === 0 &&
        element.textContent.includes('until the mission') &&
        element.closest('[aria-hidden="true"]') === null,
    );
    return { digits, sentence: (sentence?.textContent ?? '').trim() };
  });
}

/** Records the countdown as the server drew it, before any script of the page has run. */
async function recordDrawnCountdown(page: Page): Promise<void> {
  await page.addInitScript(() => {
    document.addEventListener('readystatechange', () => {
      if (document.readyState !== 'interactive') return;
      const root = document.querySelector('[data-starts-at]');
      if (root === null) return;
      const hidden = [...root.querySelectorAll('[aria-hidden="true"]')].filter(
        (element) => element.parentElement?.closest('[aria-hidden="true"]') === null,
      );
      const sentence = [...document.querySelectorAll('main *')].find(
        (element) =>
          element.children.length === 0 &&
          element.textContent.includes('until the mission') &&
          element.closest('[aria-hidden="true"]') === null,
      );
      const record = window as unknown as Record<string, unknown>;
      record['drawnCountdown'] = {
        digits: hidden.map((element) => element.textContent).join(' '),
        sentence: (sentence?.textContent ?? '').trim(),
      };
    });
  });
}

function drawnCountdown(page: Page): Promise<CountdownReading | undefined> {
  return page.evaluate(
    () => (window as unknown as Record<string, CountdownReading | undefined>)['drawnCountdown'],
  );
}

/** The day figure of a reading: the first number its hidden digits hold. */
function dayFigure(reading: CountdownReading): string {
  return /\d+/.exec(reading.digits)?.[0] ?? '';
}

/** The start instant the server wrote into the countdown of the home page. */
async function startInstant(page: Page): Promise<number> {
  const response = await page.request.get(HOME);
  const found = /data-starts-at="([^"]+)"/.exec(await response.text());
  if (found?.[1] === undefined) throw new Error('The home page has no countdown.');
  return Date.parse(found[1]);
}

test.describe('the countdown', { tag: HOME_TAG }, () => {
  test('starts from the day figure the server drew, and keeps its sentence across ten ticks', async ({
    page,
  }) => {
    await recordDrawnCountdown(page);
    await page.clock.install({ time: Date.now() });
    await page.goto(HOME);
    await expect(countdown(page)).toHaveCount(1);
    const drawn = await drawnCountdown(page);
    if (drawn === undefined) throw new Error('The countdown was not drawn by the server.');
    expect(dayFigure(drawn)).toMatch(/^\d+$/);
    expect(drawn.sentence).toContain(dayFigure(drawn));

    await page.clock.runFor(1_100);
    await page.waitForTimeout(400);
    const first = await readCountdown(page);
    expect(dayFigure(first)).toBe(dayFigure(drawn));

    // The sentence is in an element no live region holds.
    const live = await page.evaluate(() => {
      const sentence = [...document.querySelectorAll('main *')].find(
        (element) =>
          element.children.length === 0 && element.textContent.includes('until the mission'),
      );
      return sentence === undefined ? 'none' : (sentence.closest('[aria-live]')?.tagName ?? null);
    });
    expect(live).toBeNull();

    const sentences = new Set<string>();
    for (let tick = 0; tick < 10; tick += 1) {
      await page.clock.runFor(1_000);
      sentences.add((await readCountdown(page)).sentence);
    }
    expect([...sentences]).toEqual([first.sentence]);
  });

  test('changes its sentence at a day boundary', async ({ page }) => {
    const startsAt = await startInstant(page);
    // The installed clock runs while the page loads, which took longer than the two seconds first left to the
    // boundary: the page loads five minutes before it, then the clock is stopped one second short.
    await page.clock.install({ time: startsAt - 5 * DAY - 300_000 });
    await page.goto(HOME);
    await page.clock.pauseAt(startsAt - 5 * DAY - 1_000);
    await expect
      .poll(async () => (await readCountdown(page)).sentence)
      .toBe('5 days until the mission');

    await page.clock.runFor(3_000);

    await expect
      .poll(async () => (await readCountdown(page)).sentence)
      .toBe('4 days until the mission');
  });

  test('gives way to the in-mission line at the instant', async ({ page }) => {
    const startsAt = await startInstant(page);
    await page.clock.install({ time: startsAt - 3_000 });
    await page.goto(HOME);
    await page.clock.runFor(1_000);

    await page.clock.runFor(4_000);

    await expect(hero(page).getByText('We are there now')).toBeVisible();
    await expect(hero(page).getByText(/until the mission/)).toBeHidden();
  });

  test('draws the days alone while more than a week is left: nothing ticks and nothing asks to be paused', async ({
    page,
  }) => {
    await page.clock.install({ time: Date.now() });
    await page.goto(HOME);
    await page.clock.runFor(3_000);

    await expect(countdown(page).locator('[data-unit]')).toHaveCount(1);
    await expect(page.getByRole('button', { name: /^(Pause|Play)$/ })).toHaveCount(0);
  });
});

test.describe('the countdown in its last week', { tag: HOME_TAG }, () => {
  test.beforeAll(async () => {
    await setSeasonStart(5);
  });
  test.afterAll(async () => {
    await setSeasonStart(null);
  });

  test('stops ticking with the pause control, and ticks again with it', async ({ page }) => {
    await page.clock.install({ time: Date.now() });
    await page.goto(HOME);
    await page.clock.runFor(1_500);
    const control = page.getByRole('button', { name: /^(Pause|Play)$/ });
    expect((await box(control)).height).toBeGreaterThanOrEqual(44);

    await control.click();
    await page.waitForTimeout(400);
    const paused = (await readCountdown(page)).digits;
    await page.clock.runFor(3_000);
    await page.waitForTimeout(400);
    expect((await readCountdown(page)).digits).toBe(paused);

    await control.click();
    await page.clock.runFor(2_000);
    await page.waitForTimeout(400);
    expect((await readCountdown(page)).digits).not.toBe(paused);
  });

  /** Records each movement by `transform` (or `translate`) that starts inside the countdown. */
  async function recordDigitMoves(page: Page): Promise<void> {
    await page.addInitScript(() => {
      const moves: string[] = [];
      (window as unknown as Record<string, unknown>)['digitMoves'] = moves;
      const inCountdown = (node: unknown): boolean =>
        node instanceof Element && node.closest('[data-starts-at]') !== null;
      const moving = /transform|translate/;
      // Read through the descriptor: the original is called below with the element it was called on.
      const animate = Object.getOwnPropertyDescriptor(Element.prototype, 'animate')?.value as (
        this: Element,
        keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
        options?: number | KeyframeAnimationOptions,
      ) => Animation;
      Element.prototype.animate = function (
        this: Element,
        keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
        options?: number | KeyframeAnimationOptions,
      ): Animation {
        if (inCountdown(this) && moving.test(JSON.stringify(keyframes ?? null))) {
          moves.push('animate');
        }
        return animate.call(this, keyframes, options);
      };
      document.addEventListener(
        'transitionrun',
        (event) => {
          if (inCountdown(event.target) && moving.test(event.propertyName)) {
            moves.push(`transition ${event.propertyName}`);
          }
        },
        true,
      );
      document.addEventListener(
        'animationstart',
        (event) => {
          if (inCountdown(event.target)) moves.push(`animation ${event.animationName}`);
        },
        true,
      );
    });
  }

  function digitMoves(page: Page): Promise<string[]> {
    return page.evaluate(
      () => (window as unknown as Record<string, string[] | undefined>)['digitMoves'] ?? [],
    );
  }

  test('rolls its digits by transform where motion is allowed', async ({ page }) => {
    // The control for the test below: the record sees the rolls when they happen.
    await recordDigitMoves(page);
    await page.clock.install({ time: Date.now() });
    await page.goto(HOME);
    for (let tick = 0; tick < 4; tick += 1) await page.clock.runFor(1_000);
    await page.waitForTimeout(500);

    expect((await digitMoves(page)).length).toBeGreaterThan(0);
  });

  test('moves no digit by transform with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await recordDigitMoves(page);
    await page.clock.install({ time: Date.now() });
    await page.goto(HOME);
    const before = (await readCountdown(page)).digits;
    for (let tick = 0; tick < 4; tick += 1) await page.clock.runFor(1_000);
    await page.waitForTimeout(500);

    expect((await readCountdown(page)).digits).not.toBe(before);
    expect(await digitMoves(page)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 27. The hero's actions in the served font
// ---------------------------------------------------------------------------------------------------------

/** A style that names only the served face, so the page is set in it whatever the system offers. */
const SERVED_FONT = "*, *::before, *::after { font-family: 'Inter Variable' !important; }";

async function forceServedFont(page: Page): Promise<void> {
  await page.addStyleTag({ content: SERVED_FONT });
  await page.evaluate(async () => {
    await document.fonts.load("16px 'Inter Variable'");
    await document.fonts.ready;
  });
  expect(await page.evaluate(() => document.fonts.check("16px 'Inter Variable'"))).toBe(true);
}

test.describe("the hero's row of actions in the served font", { tag: HOME_TAG }, () => {
  // The style the test adds is not one the page's policy lists.
  test.use({ bypassCSP: true });

  /** What stands beside the action: until which day it is open. */
  const OPEN_LINE: Record<Locale, RegExp> = {
    en: /^Open until/,
    ro: /^Deschise până/,
    es: /^Abierta hasta/,
  };

  for (const width of [320, 375, 430]) {
    for (const locale of LOCALES) {
      test(`wraps without overlapping at ${String(width)} (${locale})`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`${HOME}?lang=${locale}`);
        await forceServedFont(page);
        await entranceDone(page);

        const apply = page.locator('[data-apply-anchor]');
        const open = actionRow(page).getByText(OPEN_LINE[locale]);
        const applyBox = await box(apply);
        const openBox = await box(open);
        expect(overlaps(applyBox, openBox)).toBe(false);
        for (const measured of [applyBox, openBox]) {
          expect(measured.x).toBeGreaterThanOrEqual(0);
          expect(measured.x + measured.width).toBeLessThanOrEqual(width);
        }
        for (const part of [apply, open]) {
          expect(
            await part.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
          ).toBe(true);
        }
        expect(await fitsTheScreen(page)).toBe(true);
      });
    }
  }
});

test.describe('the headline and the number of days', { tag: HOME_TAG }, () => {
  // The style the test adds is not one the page's policy lists.
  test.use({ bypassCSP: true });

  test.afterAll(async () => {
    await resetHome();
  });

  /** The tops of the lines of the headline, and the height of one. */
  function linesOf(page: Page): Promise<{ tops: number[]; line: number }> {
    return page.locator('h1').evaluate((heading) => {
      const range = document.createRange();
      range.selectNodeContents(heading);
      const tops = [...range.getClientRects()].map((rect) => Math.round(rect.top));
      return {
        tops: [...new Set(tops)].sort((a, b) => a - b),
        line: Number.parseFloat(getComputedStyle(heading).lineHeight),
      };
    });
  }

  for (const width of [320, 390]) {
    for (const locale of LOCALES) {
      test(`leave no hole in the headline of a season that prepares at ${String(width)} (${locale})`, async ({
        page,
      }) => {
        await setFeaturedState('preparation');
        await setSeasonWords('preparation', null);
        await page.setViewportSize({ width, height: 844 });
        await page.goto(`${HOME}?lang=${locale}`);
        await entranceDone(page);
        // "preparando" is too wide for what the number leaves: at the full size it fell under it. In the device's own
        // font, then in the served one, which is wider than Apple's.
        for (const font of ['own', 'served']) {
          if (font === 'served') await forceServedFont(page);
          const { tops, line } = await linesOf(page);
          for (const [index, top] of tops.slice(1).entries()) {
            expect(top - (tops[index] ?? 0), font).toBeLessThan(1.5 * line);
          }
          expect(await fitsTheScreen(page), font).toBe(true);
        }
      });
    }
  }

  for (const width of [1024, 1440]) {
    test(`keep the number under the picture beside a headline of one line at ${String(width)}`, async ({
      page,
    }) => {
      await setFeaturedState('registration_open');
      await setSeasonWords('registration_open', { headline: { en: 'Camps' } });
      await page.setViewportSize({ width, height: 900 });
      await page.goto(HOME);
      await entranceDone(page);
      const frame = await box(hero(page).locator('.hero-frame'));
      const number = await box(hero(page).locator('[data-unit="days"]'));
      expect(number.y).toBeGreaterThanOrEqual(frame.y + frame.height);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------
// 28. The facts and the visitor's region
// ---------------------------------------------------------------------------------------------------------

/** The description list of the facts, in any language. */
function facts(page: Page): Locator {
  return page.locator('[data-home-facts] dl');
}

/** The amounts of the contribution in sight: one, or none while no region is chosen. */
const amountsShown = (page: Page): Locator => page.locator('#contribution-amounts li:visible');

/**
 * The parameters of the page's links to the site itself, but for those of its Settings, `lang` and `appearance`
 * (docs/slices/P1-23.md, section 5), and `in` of the Share button, which names the language of what is shared
 * (docs/slices/P1-21.md). None of the others may tell of the visitor's region.
 */
function foreignParameters(page: Page): Promise<string[]> {
  return page.evaluate((origin) => {
    const found: string[] = [];
    for (const link of document.querySelectorAll('a[href]')) {
      const target = new URL(link.getAttribute('href') ?? '', document.baseURI);
      if (target.origin !== origin) continue;
      for (const name of target.searchParams.keys()) {
        const setting = name === 'lang' || name === 'appearance';
        const shared = name === 'in' && target.pathname === '/share';
        if (!setting && !shared) found.push(`${target.pathname}?${name}`);
      }
    }
    return found;
  }, WEB_HOME_ORIGIN);
}

test.describe('the facts for a visitor whose browser names Spain', { tag: HOME_TAG }, () => {
  test.use({ extraHTTPHeaders: { 'Accept-Language': 'en-ES' } });

  test("shows the Spanish region's contribution, and another region's when its chip is chosen", async ({
    page,
    context,
  }) => {
    await page.goto(HOME);
    await expect(facts(page)).toHaveCount(1);

    await expect(facts(page).getByRole('radio', { name: 'West' })).toBeChecked();
    await expect(amountsShown(page)).toHaveCount(1);
    await expect(amountsShown(page)).toContainText('€100');

    // A choice of the page alone: an arrow key moves it, and nothing is sent or kept.
    await facts(page).getByRole('radio', { name: 'West' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(facts(page).getByRole('radio', { name: 'Americas' })).toBeChecked();
    await expect(amountsShown(page)).toHaveCount(1);
    await expect(amountsShown(page)).toContainText('$300');

    expect(
      (await context.cookies()).map(({ name }) => name).filter((name) => name !== 'lang'),
    ).toEqual([]);
    expect(new URL(page.url()).search).toBe('');
    expect(await foreignParameters(page)).toEqual([]);
  });
});

test.describe('the facts for a visitor whose browser names no country', { tag: HOME_TAG }, () => {
  test.use({ extraHTTPHeaders: { 'Accept-Language': 'en' } });

  test('chooses no region and asks for the choice, the regions in their order', async ({
    page,
    context,
  }) => {
    await page.goto(HOME);

    const regions = facts(page).getByRole('radio');
    expect(
      await regions.evaluateAll((inputs) =>
        inputs.map((input) => input.closest('label')?.textContent.trim()),
      ),
    ).toEqual(['East', 'West', 'Americas']);
    await expect(facts(page).locator('input:checked')).toHaveCount(0);
    await expect(amountsShown(page)).toHaveCount(0);
    await expect(facts(page)).toContainText('Choose where you live');

    await facts(page).locator('label').filter({ hasText: 'East' }).click();
    await expect(amountsShown(page)).toHaveCount(1);
    await expect(amountsShown(page)).toContainText('A voluntary contribution');
    expect(
      (await context.cookies()).map(({ name }) => name).filter((name) => name !== 'lang'),
    ).toEqual([]);
  });

  // The tick of the chip chosen had made it wider: on a phone the last region fell onto a second line, and
  // everything under the facts moved by the height of a chip.
  test('moves nothing of the page when a region is chosen, at 390 px', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(HOME);
    await entranceDone(page);
    const before = (await box(facts(page))).height;
    for (const region of ['East', 'West', 'Americas']) {
      await facts(page).locator('label').filter({ hasText: region }).click();
      await expect(facts(page).getByRole('radio', { name: region })).toBeChecked();
      expect((await box(facts(page))).height, region).toBe(before);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// Who looks after you (docs/slices/P1-22.md, 3.14)
// ---------------------------------------------------------------------------------------------------------

test.describe('the people who look after you, on a phone', { tag: HOME_TAG }, () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test.afterAll(async () => {
    await resetHome();
  });

  // The way to write to somebody took all the room its words asked for: beside a long first name what stands at the
  // person's name had a letter to a line, and a page with twelve such people was fifty-eight screens high.
  test('puts the way to write to somebody under a long name, and keeps the name in lines', async ({
    page,
  }) => {
    await publishHome([
      ...(await homeBlocks()),
      {
        key: 'bfixcare001',
        type: 'rule_cards',
        cards: [
          {
            tone: 'do',
            title: { en: 'Nobody goes alone' },
            items: [{ key: 'ifixcare001', text: { en: 'There are always two of you' } }],
          },
        ],
      },
      {
        key: 'bfixpeople1',
        type: 'people',
        people: [
          { name: 'Dan Example', role: { en: 'Director' }, contact: 'general' },
          {
            name: 'Maximiliana-Alexandrina Example of the Lowlands',
            role: { en: 'Children’s programme' },
            contact: 'general',
          },
        ],
      },
    ]);
    await page.goto(HOME);
    const people = page.locator('[data-home-care] li').filter({ has: page.getByRole('link') });
    await expect(people).toHaveCount(2);

    const short = people.first();
    const name = await box(short.getByText('Dan Example'));
    const beside = await box(short.getByRole('link', { name: 'Write to Dan' }));
    expect(beside.x).toBeGreaterThan(name.x + name.width);

    const long = people.last();
    const words = await box(long.getByText('Maximiliana-Alexandrina Example'));
    const under = await box(long.getByRole('link', { name: 'Write to Maximiliana-Alexandrina' }));
    expect(words.width).toBeGreaterThan(200);
    expect(under.y).toBeGreaterThanOrEqual(words.y + words.height);
    expect(await fitsTheScreen(page)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 29. The start line in the visitor's zone, and boxes that stay still
// ---------------------------------------------------------------------------------------------------------

/** The hour of `instant` on a clock of `timeZone`, "3:00" in New York for the 10:00 of Bucharest. */
function hourIn(instant: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en', {
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).formatToParts(instant);
  const part = (type: string): string => parts.find((found) => found.type === type)?.value ?? '';
  return `${String(Number(part('hour')))}:${part('minute')}`;
}

// The line stands beside the countdown in its last week alone, when the hour counts.
test.describe("the start line in the visitor's zone", { tag: HOME_TAG }, () => {
  test.use({ timezoneId: 'America/New_York' });

  test.beforeAll(async () => {
    await setSeasonStart(5);
  });
  test.afterAll(async () => {
    await setSeasonStart(null);
  });

  for (const locale of LOCALES) {
    test(`is rewritten with the "your time" qualifier (${locale})`, async ({ page }) => {
      await page.goto(`${HOME}?lang=${locale}`);
      const line = hero(page).getByText(START_LINE[locale]);

      await expect(line).toContainText(QUALIFIER[locale]);
      await expect(line).toContainText(hourIn(await startInstant(page), 'America/New_York'));
    });
  }

  test.describe('where scripts do not run', () => {
    test.use({ javaScriptEnabled: false });

    test("names the season's zone at its hour", async ({ page }) => {
      await page.goto(HOME);
      const line = hero(page).getByText(START_LINE.en);

      await expect(line).toContainText('10:00');
      await expect(line).toContainText(/GMT\+[23]/);
      await expect(line).not.toContainText(QUALIFIER.en);
    });
  });
});

/** The boxes of the hero's parts and of the facts. */
async function stillBoxes(page: Page): Promise<Record<string, Box>> {
  const top = hero(page);
  const parts: Record<string, Locator> = {
    headline: page.locator('main h1'),
    sentence: top.locator('.hero-said p').last(),
    // The row of actions is the part (decision 5): a button inside it follows its label's width, which the
    // served font changes, while the row keeps its box.
    actions: actionRow(page),
    countdown: countdown(page),
    startLine: top.getByText(START_LINE.en),
    facts: facts(page),
  };
  const boxes: Record<string, Box> = {};
  for (const [name, locator] of Object.entries(parts)) boxes[name] = await box(locator);
  return boxes;
}

function expectSameBoxes(after: Record<string, Box>, before: Record<string, Box>): void {
  for (const [name, measured] of Object.entries(before)) {
    const other = after[name];
    expect(other, name).toBeDefined();
    if (other === undefined) continue;
    for (const side of ['x', 'y', 'width', 'height'] as const) {
      expect(Math.abs(other[side] - measured[side]), `${name} ${side}`).toBeLessThanOrEqual(0.5);
    }
  }
}

test.describe("the boxes of the hero's parts and of the facts", { tag: HOME_TAG }, () => {
  test.use({
    viewport: { width: 375, height: 667 },
    timezoneId: 'America/New_York',
    bypassCSP: true,
  });

  // In the last week, when the script draws the most: the hours, the start line in the visitor's zone.
  test.beforeAll(async () => {
    await setSeasonStart(5);
  });
  test.afterAll(async () => {
    await setSeasonStart(null);
  });

  test('are equal before and after the script runs and after the served font loads', async ({
    browser,
    page,
  }) => {
    const phone = devices['iPhone 14'];
    // Movement is left out on both sides: an entrance in flight would move a box it does not lay out.
    const still = await browser.newContext({
      viewport: { width: 375, height: 667 },
      userAgent: phone.userAgent,
      deviceScaleFactor: phone.deviceScaleFactor,
      isMobile: phone.isMobile,
      hasTouch: phone.hasTouch,
      timezoneId: 'America/New_York',
      reducedMotion: 'reduce',
      javaScriptEnabled: false,
    });
    const drawn = await still.newPage();
    await drawn.goto(HOME);
    await drawn.waitForLoadState('networkidle');
    const before = await stillBoxes(drawn);
    await still.close();

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(HOME);
    await expect(hero(page).getByText(START_LINE.en)).toContainText(QUALIFIER.en);
    await page.waitForTimeout(1_200);
    expectSameBoxes(await stillBoxes(page), before);

    // A device draws its own font or the served one, and Inter is wider than Apple's: a line under a fact may take one
    // more line in it. The parts of the hero keep their boxes in either.
    await forceServedFont(page);
    const held = Object.entries(before).filter(([name]) => name !== 'facts');
    expectSameBoxes(await stillBoxes(page), Object.fromEntries(held));
  });
});

// ---------------------------------------------------------------------------------------------------------
// 30. A day at camp
// ---------------------------------------------------------------------------------------------------------

const SCENE_WORDS = ['Games in the yard', 'Songs after lunch', 'Stories at dusk'] as const;

/** The scenes of the day: a choice of one, which the style sheet draws (packages/home, HomeDay.astro). */
function day(page: Page): Locator {
  return page.getByRole('group', { name: 'A day at camp' });
}

/** The scenes whose photograph is drawn, by their place. */
function picturesShown(page: Page): Promise<number[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-home-day] .day-picture')].flatMap((picture, index) =>
      getComputedStyle(picture).opacity === '1' && picture.getClientRects().length > 0
        ? [index]
        : [],
    ),
  );
}

/**
 * Sets the root font size before any script of the page runs. The script added runs on a document that has
 * no root element yet, so the size is set on each change of the document's tree until it is parsed.
 */
async function rootFontAt(page: Page, size: string): Promise<void> {
  await page.addInitScript((value) => {
    const apply = (): void => {
      // The document has no root element yet when the script added first runs.
      const root = document.documentElement as HTMLElement | null;
      root?.style.setProperty('font-size', value);
    };
    apply();
    const watcher = new MutationObserver(apply);
    watcher.observe(document, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', () => {
      apply();
      watcher.disconnect();
    });
  }, size);
}

/** The root font size the page is drawn with, in pixels. */
function rootFontSize(page: Page): Promise<number> {
  return page.evaluate(() =>
    Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
  );
}

/**
 * Elements inside main that clip what they hold and leave a piece of it out of sight: a line of text or a
 * picture of theirs that passes the edge of the box they clip to. The boxes drawn are compared, not the
 * scroll sizes, since WebKit counts the path of a finished transform animation in an element's scroll size
 * though nothing is drawn there. Text inside a copy for screen readers (a box of a pixel that clips) is meant
 * to be out of sight and is passed over, as is anything not visible. A line of text is measured by its line
 * height, not by its font's whole height.
 */
function cutElements(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const clips = (style: CSSStyleDeclaration, axis: 'x' | 'y'): boolean => {
      const value = axis === 'x' ? style.overflowX : style.overflowY;
      return value === 'hidden' || value === 'clip';
    };
    const visuallyHidden = (element: Element): boolean => {
      const style = getComputedStyle(element);
      return (
        style.visibility !== 'visible' ||
        style.display === 'none' ||
        // A pixel of the page's own unit: two at a text of 200%.
        ((element.clientWidth <= 2 || element.clientHeight <= 2) &&
          (clips(style, 'x') || clips(style, 'y')))
      );
    };
    const cut: string[] = [];
    for (const element of document.querySelectorAll('main *')) {
      const style = getComputedStyle(element);
      const clipsX = clips(style, 'x');
      const clipsY = clips(style, 'y');
      if (!clipsX && !clipsY) continue;
      if (visuallyHidden(element)) continue;
      const outer = element.getBoundingClientRect();
      const left = outer.left + element.clientLeft;
      const top = outer.top + element.clientTop;
      const right = left + element.clientWidth;
      const bottom = top + element.clientHeight;

      const drawn: DOMRect[] = [];
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if ((node.textContent ?? '').trim() === '') continue;
        let hidden = false;
        for (
          let parent = node.parentElement;
          parent !== null && parent !== element;
          parent = parent.parentElement
        ) {
          if (visuallyHidden(parent)) {
            hidden = true;
            break;
          }
        }
        if (hidden) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        // A text's rectangle is its font's whole height, taller than the line where the line height is
        // below it (a figure set solid); the line is what is drawn, so the rectangle is cut to it.
        const lineHeight = Number.parseFloat(
          node.parentElement === null ? '' : getComputedStyle(node.parentElement).lineHeight,
        );
        for (const rect of range.getClientRects()) {
          if (Number.isNaN(lineHeight) || lineHeight >= rect.height) {
            drawn.push(rect);
          } else {
            const middle = rect.top + rect.height / 2;
            drawn.push(new DOMRect(rect.left, middle - lineHeight / 2, rect.width, lineHeight));
          }
        }
      }
      for (const media of element.querySelectorAll('img, video')) {
        if (!visuallyHidden(media)) drawn.push(media.getBoundingClientRect());
      }

      const passes = drawn.some(
        (rect) =>
          rect.width > 0 &&
          rect.height > 0 &&
          ((clipsX && (rect.left < left - 1 || rect.right > right + 1)) ||
            (clipsY && (rect.top < top - 1 || rect.bottom > bottom + 1))),
      );
      if (passes) cut.push(`${element.tagName.toLowerCase()}.${element.className}`);
    }
    return cut;
  });
}

test.describe('the day at 375', { tag: HOME_TAG }, () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('is a row of snap cards that arrow keys bring into view', async ({ page }) => {
    await page.goto(HOME);
    const row = day(page);
    await row.scrollIntoViewIfNeeded();

    expect(await row.evaluate((element) => getComputedStyle(element).scrollSnapType)).toMatch(
      /x mandatory/,
    );
    // The next card is in sight at the edge, and every card has its photograph.
    const second = await box(row.locator('.day-scene').nth(1));
    expect(second.x).toBeLessThan(375);
    expect(await picturesShown(page)).toEqual([0, 1, 2]);
    // The first snap position is where the row rests, which its own padding may set a few pixels in.
    const resting = await row.evaluate((element) => element.scrollLeft);

    await row.getByRole('radio', { name: SCENE_WORDS[0] }).focus();
    await page.keyboard.press('ArrowRight');

    await expect(row.getByRole('radio', { name: SCENE_WORDS[1] })).toBeFocused();
    await expect
      .poll(() => row.evaluate((element) => element.scrollLeft))
      .toBeGreaterThan(resting + 50);
  });

  test('scrolls nothing sideways and cuts nothing with the text at 200%', async ({ page }) => {
    await rootFontAt(page, '200%');
    await page.goto(HOME);
    expect(await rootFontSize(page)).toBe(32);
    await scrollToTheEnd(page);
    await entranceDone(page);

    expect(await fitsTheScreen(page)).toBe(true);
    expect(await cutElements(page)).toEqual([]);
  });
});

test.describe('the day at 1280', { tag: HOME_TAG }, () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  /** Chooses each scene in turn by the keyboard: its photograph and its size are the only ones drawn large. */
  async function expectEachSceneAlone(page: Page): Promise<void> {
    const row = day(page);
    const scenes = row.getByRole('radio');
    await expect(scenes).toHaveCount(SCENE_WORDS.length);
    await expect(scenes.nth(0)).toBeChecked();
    await scenes.nth(0).focus();
    for (const [index, words] of SCENE_WORDS.entries()) {
      if (index > 0) await page.keyboard.press('ArrowDown');
      await expect(row.getByRole('radio', { name: words })).toBeChecked();
      await expect.poll(() => picturesShown(page)).toEqual([index]);
      const sizes = await row
        .locator('.day-words')
        .evaluateAll((all) => all.map((one) => Number.parseFloat(getComputedStyle(one).fontSize)));
      expect(sizes.indexOf(Math.max(...sizes))).toBe(index);
    }
  }

  test('draws the scene that is chosen large with its photograph, the others by their names, and the page stays still', async ({
    page,
  }) => {
    await page.goto(HOME);
    await day(page).scrollIntoViewIfNeeded();
    await expectEachSceneAlone(page);
    await expect(page.locator('.pin-spacer')).toHaveCount(0);

    // Pressed as well as chosen by the keyboard.
    await day(page).getByRole('radio', { name: SCENE_WORDS[1] }).click();
    await expect.poll(() => picturesShown(page)).toEqual([1]);
  });

  test('does the same with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(HOME);
    await day(page).scrollIntoViewIfNeeded();
    await expectEachSceneAlone(page);
  });

  test.describe('where scripts do not run', () => {
    test.use({ javaScriptEnabled: false });

    test('changes the scene all the same', async ({ page }) => {
      await page.goto(HOME);
      await day(page).getByRole('radio', { name: SCENE_WORDS[2] }).click();
      await expect(day(page).getByRole('radio', { name: SCENE_WORDS[2] })).toBeChecked();
    });
  });
});

// ---------------------------------------------------------------------------------------------------------
// 31. The numbers
// ---------------------------------------------------------------------------------------------------------

/** The figures the numbers section shows on screen, in order; the copies for screen readers left out. */
function shownFigures(page: Page): Promise<number[]> {
  return page.evaluate((heading) => {
    const title = [...document.querySelectorAll('main h2, main h3')].find(
      (element) => element.textContent.trim() === heading,
    );
    const section = title?.closest('section');
    if (section === null || section === undefined) return [];
    return [...section.querySelectorAll('*')]
      .filter((element) => element.children.length === 0)
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        // A copy kept only to hold the figure's width is laid out but not visible.
        return (
          rect.width > 1 && rect.height > 1 && getComputedStyle(element).visibility === 'visible'
        );
      })
      .map((element) => element.textContent.trim())
      .filter((text) => /^\d[\d,.\s]*$/.test(text))
      .map((text) => Number(text.replace(/\D/g, '')));
  }, NUMBERS_HEADING);
}

/** Samples the shown figures for `ms`, every 40 ms. */
async function sampleFigures(page: Page, ms: number): Promise<number[][]> {
  const samples: number[][] = [];
  const until = Date.now() + ms;
  while (Date.now() < until) {
    samples.push(await shownFigures(page));
    await page.waitForTimeout(40);
  }
  return samples;
}

async function scrollToNumbers(page: Page): Promise<void> {
  await page
    .locator('main')
    .getByRole('heading', { name: NUMBERS_HEADING })
    .evaluate((element) => {
      element.scrollIntoView({ block: 'center' });
    });
}

const FINAL = [120, 15, 640];

test.describe('the numbers', { tag: HOME_TAG }, () => {
  test.beforeAll(async () => {
    await publishHome(await everySectionBlocks(FINAL));
  });
  test.afterAll(async () => {
    await resetHome();
  });

  test('count up once on entry', async ({ page }) => {
    await page.goto(HOME);
    await page.waitForLoadState('load');

    await scrollToNumbers(page);
    const counting = await sampleFigures(page, 2_500);
    expect(counting.at(-1)).toEqual(FINAL);
    expect(counting.some((figures) => JSON.stringify(figures) !== JSON.stringify(FINAL))).toBe(
      true,
    );

    await page.evaluate(() => {
      window.scrollTo(0, 0);
    });
    await page.waitForTimeout(300);
    await scrollToNumbers(page);
    for (const figures of await sampleFigures(page, 1_500)) expect(figures).toEqual(FINAL);
  });

  test('show their final figures with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(HOME);
    await page.waitForLoadState('load');

    await scrollToNumbers(page);
    for (const figures of await sampleFigures(page, 1_500)) expect(figures).toEqual(FINAL);
  });

  test.describe('where scripts do not run', () => {
    test.use({ javaScriptEnabled: false });

    test('show their final figures', async ({ page }) => {
      await page.goto(HOME);
      const section = page
        .locator('main section')
        .filter({ has: page.getByRole('heading', { name: NUMBERS_HEADING }) });

      for (const figure of FINAL) await expect(section).toContainText(String(figure));
    });
  });

  test('leave a figure of zero out, and hide with fewer than three', async ({ page }) => {
    await publishHome(await everySectionBlocks([120, 0, 640, 15]));
    await page.goto(HOME);
    await page.waitForLoadState('load');
    await scrollToNumbers(page);
    await expect.poll(() => shownFigures(page), { timeout: 5_000 }).toEqual([120, 640, 15]);
    await expect(page.locator('main').getByText(NUMBER_LABELS[1], { exact: true })).toHaveCount(0);

    await publishHome(await everySectionBlocks([120, 0, 640]));
    await page.goto(HOME);
    await expect(page.locator('main').getByRole('heading', { name: NUMBERS_HEADING })).toHaveCount(
      0,
    );
  });
});

// ---------------------------------------------------------------------------------------------------------
// 32. Nothing leaves the site, and the policy refuses nothing
// ---------------------------------------------------------------------------------------------------------

for (const viewport of [
  { width: 375, height: 667, wide: false },
  { width: 1280, height: 800, wide: true },
]) {
  test.describe(
    `a visit that scrolls to the end at ${String(viewport.width)}`,
    { tag: HOME_TAG },
    () => {
      test.use({
        viewport: { width: viewport.width, height: viewport.height },
        ...(viewport.wide ? { isMobile: false, hasTouch: false } : {}),
      });

      test('requests nothing from another host and is refused nothing by the policy', async ({
        page,
        blockedRequests,
      }) => {
        const refusals = await watchRefusals(page);
        await page.goto(HOME);
        await page.waitForLoadState('load');
        await scrollToTheEnd(page);
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(1_000);

        expect(refusals).toEqual([]);
        expect(blockedRequests).toEqual([]);
      });
    },
  );
}

// ---------------------------------------------------------------------------------------------------------
// 34. Accessibility
// ---------------------------------------------------------------------------------------------------------

test.describe('accessibility of the home page', { tag: HOME_TAG }, () => {
  // A browser that names Spain, so that the facts have a region disclosure to open.
  test.use({ extraHTTPHeaders: { 'Accept-Language': 'en-ES' } });

  test.afterAll(async () => {
    await resetHome();
  });

  for (const state of Object.keys(STATES) as (PublicState | 'none')[]) {
    test(`passes in ${state}, in the three languages, with the menu and the disclosure`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      await setState(state);

      for (const locale of LOCALES) {
        await page.goto(`${HOME}?lang=${locale}`);
        await page.waitForLoadState('networkidle');
        expect(await a11yViolations(page), `${locale}, menu closed`).toEqual([]);

        await page.locator('[data-menu-button]').click();
        await expect(page.getByRole('dialog')).toBeVisible();
        expect(await a11yViolations(page), `${locale}, menu open`).toEqual([]);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toBeHidden();
        await entranceDone(page);

        const region = page.locator('main dl label').first();
        if ((await region.count()) > 0) {
          await region.click();
          await expect(amountsShown(page)).toHaveCount(1);
          // Choosing one may scroll the hero's apply action away, and the bar's pill then fades in: the
          // contrast is read once it has. The region stands under the bar first: where the page stopped by itself, the
          // bar could cover half of that action, and a half covered button counts as one too small to press.
          await region.evaluate((element) => {
            element.scrollIntoView({ block: 'start', behavior: 'instant' });
          });
          await entranceDone(page);
          expect(await a11yViolations(page), `${locale}, region chosen`).toEqual([]);
        }
      }
    });
  }

  test('lets the keyboard reach the skip link, the actions, the regions, the day and the final call in order, each with the focus ring', async ({
    page,
  }) => {
    // The tests of each state leave the last one set.
    await resetHome();
    await page.goto(HOME);
    const targets: Locator[] = [
      page.getByRole('link', { name: 'Skip to content' }),
      page.locator('[data-apply-anchor]'),
      facts(page).getByRole('radio', { name: 'East' }),
      day(page).getByRole('radio', { name: SCENE_WORDS[0] }),
      page.getByRole('link', { name: 'Add the dates to my calendar' }),
      page.locator('#bseedcall01').getByRole('link', { name: 'Apply' }),
    ];
    for (const [index, target] of targets.entries()) {
      await expect(target).toHaveCount(1);
      await target.evaluate((element, position) => {
        element.setAttribute('data-keyboard-target', String(position));
      }, index);
    }

    // The order the Tab key follows: no positive tabindex, so the order of the document among what is
    // focusable. In WebKit which key reaches a link is the browser's setting, so each target is focused
    // directly and the order is read from the document.
    const order = await page.evaluate(() => {
      const focusable = [
        ...document.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), summary, input:not([type="hidden"]), select, textarea, [tabindex]',
        ),
      ].filter(
        (element) =>
          element.tabIndex >= 0 &&
          element.getClientRects().length > 0 &&
          element.closest('[inert]') === null,
      );
      return {
        positive: [...document.querySelectorAll<HTMLElement>('[tabindex]')].filter(
          (element) => element.tabIndex > 0,
        ).length,
        // In the order the test lists them, not the document's.
        targets: [...document.querySelectorAll<HTMLElement>('[data-keyboard-target]')]
          .sort(
            (a, b) =>
              Number(a.getAttribute('data-keyboard-target')) -
              Number(b.getAttribute('data-keyboard-target')),
          )
          .map((element) => focusable.indexOf(element)),
      };
    });
    expect(order.positive).toBe(0);
    expect(order.targets.every((position) => position >= 0)).toBe(true);
    expect([...order.targets].sort((a, b) => a - b)).toEqual(order.targets);

    for (const target of targets) {
      await target.focus();
      await expect(target).toBeFocused();
      // A chip's radio button, and a scene's, lies over its words, not drawn: the label carries the ring.
      const ringed =
        (await target.getAttribute('type')) === 'radio' ? target.locator('xpath=..') : target;
      await expect(ringed).toHaveCSS('outline-style', 'solid');
      await expect(ringed).toHaveCSS('outline-width', '2px');
    }
  });
});
