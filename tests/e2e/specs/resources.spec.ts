import type { Locator, Page } from '@playwright/test';

import { a11yViolations } from '../support/a11y.ts';
import { expect, test } from '../support/fixtures.ts';
import {
  CURRENT_SEASON,
  type FixtureResource,
  LESSON,
  LESSON_DESCRIPTION,
  linkOf,
  PAST_GAME,
  PAST_SEASON_SLUG,
  PLANNING,
  type RestoredResources,
  restoreResources,
  SONG,
  UNTAGGED_GAME,
  withNothingPublished,
  type Words,
} from '../support/resources-fixture.ts';
import { HOME_TAG, WEB_HOME_ORIGIN, WEB_ORIGIN } from '../support/servers.ts';

// docs/slices/P1-08.md, acceptance tests 24 to 26: the published resources in WebKit on a phone, which are the part
// "Materials" of Get ready (docs/slices/P1-22.md, 3.14; `/resources` leads there, redirects.spec.ts), against
// the fifth instance of the site and the resources the fixture writes (support/resources-fixture.ts). Test
// 25 is a rendering test of the project `web` (apps/web/test/resources.render.test.ts, after the review,
// ruling 13); the blocks marked "test 25" here read the same parts from the page the server draws on the
// seeded database, with the files it answers.

/** The page that holds them. */
const PATH = '/rules';

/** What the filter asks of the page; `kind` is `all` unless given, as every one of its links says. */
interface Asked {
  season?: string;
  kind?: string;
}

/** The address of the materials for `asked`: every one of the list and not its first few. */
function materials({ season, kind = 'all' }: Asked = {}): string {
  const query = new URLSearchParams({ ...(season === undefined ? {} : { season }), kind });
  return `${WEB_HOME_ORIGIN}${PATH}?${query.toString()}`;
}

/** The part of the page that holds them. */
const part = (page: Page): Locator => page.locator('#materials');

/** The fixture's state is one for the file: its tests run one after another. */
test.describe.configure({ mode: 'default' });

test.use({ viewport: { width: 375, height: 667 } });

/** The text a page shows of `words` in `locale`: that language's, or English (`textIn`). */
function textIn(words: Words, locale: 'en' | 'ro' | 'es'): string {
  const text = words[locale];
  return text === undefined || text.trim() === '' ? words.en : text;
}

/**
 * The link of the filter that leads to `to`: one of the seasons' list, or with a kind one of the chips. Each carries the
 * season, the kind and the anchor of the part, and nothing else. Read through attributes, which needs no script in
 * the page.
 */
async function filterLink(page: Page, to: Asked): Promise<Locator> {
  const control = to.kind === undefined ? seasons(page) : part(page).locator('[data-search-kinds]');
  for (const link of await control.locator('a[href]').all()) {
    const url = new URL((await link.getAttribute('href')) ?? '', page.url());
    if (url.origin !== new URL(page.url()).origin || url.pathname !== PATH) continue;
    if (url.hash !== '#materials') continue;
    if ([...url.searchParams.keys()].some((name) => name !== 'season' && name !== 'kind')) continue;
    if (url.searchParams.get('kind') !== (to.kind ?? 'all')) continue;
    if (url.searchParams.get('season') === (to.season ?? null)) return link;
  }
  throw new Error(`No filter link leads to ${JSON.stringify(to)} on ${page.url()}`);
}

/** The control of the season: it holds the links to every one, the one in use marked. */
function seasons(page: Page): Locator {
  return part(page).locator('details[data-season-menu]');
}

/** The sentence that names the season in use, beside its control. */
function seasonInUse(page: Page): Locator {
  return part(page).locator('p:has(+ details[data-season-menu])');
}

/** The one element an `aria-describedby` of `link` names: what the link does, with the language and the size. */
async function descriptionOf(page: Page, link: Locator): Promise<Locator> {
  return page.locator(`[id="${(await link.getAttribute('aria-describedby')) ?? 'none'}"]`);
}

/** The link of the filter that leads to `to`, in view: the seasons stand in a list that opens. */
async function shownLink(page: Page, to: Asked): Promise<Locator> {
  const link = await filterLink(page, to);
  // Read from the list itself: a page whose style sheet is on its way shows no link at all, and the list opened then
  // would lie over the kinds.
  if (to.kind === undefined && (await seasons(page).getAttribute('open')) === null) {
    await seasons(page).locator('summary').click();
  }
  return link;
}

/** Whether the filter offers a link to `to`. */
async function offers(page: Page, to: Asked): Promise<boolean> {
  try {
    await filterLink(page, to);
    return true;
  } catch {
    return false;
  }
}

/** Every link of the filter, in the order of the page: the seasons', then the kinds'. */
function filterLinks(page: Page): Promise<Locator[]> {
  return part(page).locator('[data-season-menu] a[href], [data-search-kinds] a[href]').all();
}

/** A resource's row: the article named by the resource's title in `locale`. */
function card(page: Page, resource: FixtureResource, locale: 'en' | 'ro' | 'es' = 'en'): Locator {
  return part(page).getByRole('article', { name: textIn(resource.title, locale), exact: true });
}

async function top(locator: Locator): Promise<number> {
  const found = await locator.boundingBox();
  if (found === null) throw new Error('The element is not laid out.');
  return found.y;
}

/** Whether the page is no wider than the screen. */
function fitsTheScreen(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}

// ---------------------------------------------------------------------------------------------------------
// Test 24: the method a route does not name
// ---------------------------------------------------------------------------------------------------------

// The instance without a database: the list of routes answers before the page reads anything.
test.describe('test 24: a post to /resources', () => {
  test('is answered 405 with Allow: GET, HEAD and no body', async ({ request }) => {
    const response = await request.post(`${WEB_ORIGIN}/resources`, { data: 'x' });

    expect(response.status()).toBe(405);
    expect(response.headers()['allow']).toBe('GET, HEAD');
    expect(await response.text()).toBe('');
  });
});

// ---------------------------------------------------------------------------------------------------------
// Tests 25 and 26: the page on the seeded database
// ---------------------------------------------------------------------------------------------------------

test.describe('the materials of Get ready', { tag: HOME_TAG }, () => {
  test.skip(
    ({ browserName }) => browserName !== 'webkit',
    'The test 26 of the resources runs in WebKit (docs/slices/P1-08.md, "Browser")',
  );

  let restored: RestoredResources;

  test.beforeAll(async () => {
    restored = await restoreResources();
  });

  test.describe('test 26: the filter, where scripts do not run', () => {
    test.use({ javaScriptEnabled: false });

    test('leads from the featured season to all, to the past season and through the kinds', async ({
      page,
    }) => {
      await page.goto(materials());
      const main = part(page);

      // The featured season, read from no parameter: its lesson and song, not its unpublished planning
      // document, nor the game of 2025 or the untagged one.
      await expect(main).toContainText(LESSON.title.en);
      await expect(main).toContainText(SONG.title.en);
      await expect(main).not.toContainText(PLANNING.title.en);
      await expect(main).not.toContainText(PAST_GAME.title.en);
      await expect(main).not.toContainText(UNTAGGED_GAME.title.en);
      await expect(await filterLink(page, { season: CURRENT_SEASON.slug })).toHaveAttribute(
        'aria-current',
        'true',
      );
      // A kind with nothing listed is not offered: the planning document is not published.
      expect(await offers(page, { kind: 'planning', season: CURRENT_SEASON.slug })).toBe(false);
      // Every step is a link: the filter holds no form and no list to choose from.
      await expect(main.locator('form')).toHaveCount(0);
      await expect(main.locator('select')).toHaveCount(0);

      // All seasons: the untagged game appears, with the game of 2025.
      await (await shownLink(page, { season: 'all' })).click();
      await expect(page).toHaveURL(/[?&]season=all(&|$)/);
      await expect(main).toContainText(UNTAGGED_GAME.title.en);
      await expect(main).toContainText(PAST_GAME.title.en);
      await expect(main).toContainText(LESSON.title.en);
      await expect(main).not.toContainText(PLANNING.title.en);
      await expect(await filterLink(page, { season: 'all' })).toHaveAttribute(
        'aria-current',
        'true',
      );

      // The past season: its game, under the season's own name; nothing of 2027 and nothing untagged.
      await (await shownLink(page, { season: PAST_SEASON_SLUG })).click();
      await expect(page).toHaveURL(new RegExp(`[?&]season=${PAST_SEASON_SLUG}(&|$)`));
      await expect(main).toContainText(PAST_GAME.title.en);
      await expect(main).not.toContainText(LESSON.title.en);
      await expect(main).not.toContainText(UNTAGGED_GAME.title.en);
      await expect(seasonInUse(page)).toContainText(textIn(restored.pastSeasonName, 'en'));

      // Back to the featured season, then the kind row narrows the list to its songs.
      await (await shownLink(page, { season: CURRENT_SEASON.slug })).click();
      await expect(main).toContainText(LESSON.title.en);
      await (await shownLink(page, { season: CURRENT_SEASON.slug, kind: 'song' })).click();
      await expect(page).toHaveURL(/[?&]kind=song(?:[&#]|$)/);
      await expect(main).toContainText(SONG.title.en);
      await expect(main).not.toContainText(LESSON.title.en);
      await expect(
        await filterLink(page, { season: CURRENT_SEASON.slug, kind: 'song' }),
      ).toHaveAttribute('aria-current', 'true');

      // And to the lessons.
      await (await shownLink(page, { season: CURRENT_SEASON.slug, kind: 'lesson' })).click();
      await expect(main).toContainText(LESSON.title.en);
      await expect(main).not.toContainText(SONG.title.en);
    });

    test('reads a filter it does not know as absent, never as a missing page', async ({ page }) => {
      for (const query of ['?season=no-such-season', '?season=NOT%20A%20SLUG', '?kind=sermon']) {
        const response = await page.goto(`${WEB_HOME_ORIGIN}${PATH}${query}`);
        expect(response?.status(), query).toBe(200);
        // As without the parameter: the featured season's resources.
        await expect(part(page), query).toContainText(LESSON.title.en);
        await expect(part(page), query).not.toContainText(UNTAGGED_GAME.title.en);
      }
    });
  });

  test.describe('test 26: by keyboard and at 375 pixels', () => {
    test('moves through every link of the filter in order by key presses, the focus shown', async ({
      page,
      browserName,
    }) => {
      await page.goto(materials());
      // The control of the season opens by a key press, and its list comes next in the order.
      await seasons(page).locator('summary').focus();
      await page.keyboard.press('Enter');
      await expect(seasons(page)).toHaveAttribute('open', '');
      const links = await filterLinks(page);
      expect(links.length).toBeGreaterThan(1);
      const [first, ...rest] = links;
      if (first === undefined) throw new Error('The filter has no link.');
      // WebKit on macOS moves to links with Option and Tab, as Safari does by default, and to text
      // fields alone with Tab.
      const next = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
      // From the top of the page through the frame and the introduction to the first link of the filter.
      for (let step = 0; step < 60; step += 1) {
        await page.keyboard.press(next);
        if (await first.evaluate((link) => link === document.activeElement)) break;
      }
      /** The link holds the focus, drawn with the theme's ring (packages/ui): solid, two pixels. */
      const focusedWithRing = async (link: Locator): Promise<void> => {
        await expect(link).toBeFocused();
        await expect(link).toHaveCSS('outline-style', 'solid');
        await expect(link).toHaveCSS('outline-width', '2px');
      };
      await focusedWithRing(first);
      // Then one key press for each next link, in the order of the page.
      for (const link of rest) {
        await page.keyboard.press(next);
        await focusedWithRing(link);
      }
    });

    test('scrolls no view sideways', async ({ page }) => {
      for (const asked of [
        {},
        { season: 'all' },
        { season: PAST_SEASON_SLUG },
        { season: CURRENT_SEASON.slug, kind: 'song' },
      ]) {
        await page.goto(materials(asked));
        expect(await fitsTheScreen(page), JSON.stringify(asked)).toBe(true);
      }
    });

    test('breaks no rule of WCAG 2.2 AA in the featured and the past season', async ({ page }) => {
      for (const asked of [{}, { season: PAST_SEASON_SLUG }]) {
        await page.goto(materials(asked));
        expect(await a11yViolations(page), JSON.stringify(asked)).toEqual([]);
      }
    });
  });

  test.describe('test 25: what a card shows, in English', () => {
    test('one list of rows, in the order lesson, song, planning, game', async ({ page }) => {
      await page.goto(materials({ season: 'all' }));
      const lesson = card(page, LESSON);
      const song = card(page, SONG);

      for (const row of [lesson, song]) {
        await expect(row.getByRole('heading').first()).toBeVisible();
      }
      expect(await top(lesson)).toBeLessThan(await top(song));
      for (const game of [PAST_GAME, UNTAGGED_GAME]) {
        expect(await top(song)).toBeLessThan(await top(card(page, game)));
      }
    });

    test('a PDF is a link to its public file with a download name and its size', async ({
      page,
      request,
    }) => {
      await page.goto(materials());
      const song = card(page, SONG);

      const english = song.locator(`a[href="/files/${restored.songPdf.en}"]`);
      await expect(english).toHaveCount(1);
      await expect(english).toHaveAttribute('download', `${SONG.title.en} (EN).pdf`);
      await expect(await descriptionOf(page, english)).toContainText(/\b2\s?kB\b/);

      const romanian = song.locator(`a[href="/files/${restored.songPdf.ro}"]`);
      await expect(romanian).toHaveCount(1);
      // The title in the item's language.
      await expect(romanian).toHaveAttribute('download', `${textIn(SONG.title, 'ro')} (RO).pdf`);
      await expect(romanian).toContainText(/1\.5\s?MB/);

      // The visitor's language first, then English, Romanian, Spanish.
      const hrefs = await song
        .locator('a[href^="/files/"]')
        .evaluateAll((links) => links.map((link) => link.getAttribute('href')));
      expect(hrefs).toEqual([`/files/${restored.songPdf.en}`, `/files/${restored.songPdf.ro}`]);

      const file = await request.get(`${WEB_HOME_ORIGIN}/files/${restored.songPdf.en}`);
      expect(file.status()).toBe(200);
      expect(file.headers()['content-type']).toBe('application/pdf');
    });

    test('a link keeps its address as stored and opens in the same window', async ({ page }) => {
      await page.goto(materials());
      const lesson = card(page, LESSON);
      for (const locale of ['en', 'ro'] as const) {
        const link = lesson.locator(`a[href="${linkOf(LESSON, locale)}"]`);
        await expect(link, locale).toHaveCount(1);
        await expect(link, locale).not.toHaveAttribute('target');
        await expect(link, locale).not.toHaveAttribute('download');
      }
    });

    test('the season in use is named once, above the list, and by no resource', async ({
      page,
    }) => {
      await page.goto(materials());
      await expect(seasonInUse(page)).toContainText(CURRENT_SEASON.name.en);
      await expect(card(page, LESSON)).not.toContainText(CURRENT_SEASON.name.en);
    });

    test('a description as typed: a {…} kept, a line break, a blank line between paragraphs', async ({
      page,
    }) => {
      await page.goto(materials());
      const lesson = card(page, LESSON);
      const first = lesson.locator('p').filter({ hasText: LESSON_DESCRIPTION.firstLine });

      await expect(first).toHaveCount(1);
      await expect(first).toContainText(LESSON_DESCRIPTION.secondLine);
      await expect(first.locator('br')).toHaveCount(1);
      await expect(first).not.toContainText(LESSON_DESCRIPTION.secondParagraph);
      await expect(
        lesson.locator('p').filter({ hasText: LESSON_DESCRIPTION.secondParagraph }),
      ).toHaveCount(1);
      // Written through the escaping: no element came out of the text.
      await expect(first.locator('span > *:not(br)')).toHaveCount(0);
    });

    test('with nothing published: the page without the part, and no error', async ({ page }) => {
      await withNothingPublished(async () => {
        const response = await page.goto(materials());
        expect(response?.status()).toBe(200);
        const main = page.locator('main');
        await expect(part(page)).toHaveCount(0);
        await expect(main.locator('a[href$="#materials"]')).toHaveCount(0);
        await expect(main).not.toContainText(LESSON.title.en);
        await expect(main).not.toContainText(UNTAGGED_GAME.title.en);
        await expect(main.locator('a[href^="/files/"]')).toHaveCount(0);
      });
    });
  });

  test.describe('test 25: what a card shows, in Romanian', () => {
    test.use({ locale: 'ro-RO' });

    test('the title, the season name and the items in the visitor language first', async ({
      page,
    }) => {
      await page.goto(materials());
      await expect(page.locator('html')).toHaveAttribute('lang', 'ro');

      const lesson = card(page, LESSON, 'ro');
      await expect(seasonInUse(page)).toContainText(textIn(CURRENT_SEASON.name, 'ro'));
      const links = await lesson
        .locator('a[href^="https://example.org/"]')
        .evaluateAll((found) => found.map((link) => link.getAttribute('href')));
      expect(links).toEqual([linkOf(LESSON, 'ro'), linkOf(LESSON, 'en')]);

      const song = card(page, SONG, 'ro');
      const hrefs = await song
        .locator('a[href^="/files/"]')
        .evaluateAll((found) => found.map((link) => link.getAttribute('href')));
      expect(hrefs).toEqual([`/files/${restored.songPdf.ro}`, `/files/${restored.songPdf.en}`]);
      // The size in the visitor's format.
      const file = song.locator(`a[href="/files/${restored.songPdf.ro}"]`);
      await expect(await descriptionOf(page, file)).toContainText(/1,5\s?MB/);
    });

    test('the past season by its name in Romanian', async ({ page }) => {
      await page.goto(materials({ season: PAST_SEASON_SLUG }));
      await expect(seasonInUse(page)).toContainText(textIn(restored.pastSeasonName, 'ro'));
    });
  });

  test.describe('test 25: in Spanish', () => {
    test.use({ locale: 'es-ES' });

    test('a season name is written in Spanish, or in English where it has none', async ({
      page,
    }) => {
      await page.goto(materials({ season: PAST_SEASON_SLUG }));
      await expect(page.locator('html')).toHaveAttribute('lang', 'es');
      const past = card(page, PAST_GAME, 'es');
      await expect(seasonInUse(page)).toContainText(textIn(restored.pastSeasonName, 'es'));
      // The title has no Spanish either: the English one is shown.
      await expect(past).toContainText(PAST_GAME.title.en);
    });
  });
});
