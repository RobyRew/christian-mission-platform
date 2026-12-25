import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import type { Browser, BrowserContextOptions, Locator, Page } from '@playwright/test';
import type { PublicPicture } from '@platform/season/pictures/public';

import { a11yViolations } from '../support/a11y.ts';
import { expect, test } from '../support/fixtures.ts';
import { HOME_SEASON, homeRecord, resetHome, unfeatureSeason } from '../support/home-fixture.ts';
import { clearPictures, drawPictures } from '../support/pictures-fixture.ts';
import { APP_ORIGIN, HOME_TAG, ORGANISATION, WEB_HOME_ORIGIN } from '../support/servers.ts';
import { REVIEW_SIZES } from '../tools/screenshots.ts';

// docs/slices/P1-21.md, "The popup" and "Without a script, and /share": Share on the home page and on Mission, on the
// fifth instance of the site, with the fixture's pictures (support/pictures-fixture.ts). The browser's own share
// sheet and clipboard are replaced by stand-ins that write down what they were given.

const HOME = `${WEB_HOME_ORIGIN}/`;
const SEASON_NAME = 'Summer Camps 2027';
const FORMATS = ['link', 'story', 'post', 'square'] as const;
const FILE = /\/files\/[0-9a-f]{32}\.jpg$/;

/** The tests share one database and its pictures: they run one after another. */
test.describe.configure({ mode: 'default' });

let pictures: PublicPicture[] = [];
const picture = (format: string, style: string, language: string): string => {
  const found = pictures.find(
    (one) =>
      one.season !== null &&
      one.format === format &&
      one.style === style &&
      one.language === language,
  );
  if (found === undefined) throw new Error(`No picture ${format}/${style}/${language}`);
  return `/files/${found.name}`;
};

test.beforeAll(async () => {
  const { hero } = await homeRecord();
  pictures = await drawPictures({ season: HOME_SEASON.id, photos: [hero.id] });
});
test.afterAll(async () => {
  await clearPictures();
  await resetHome();
});

// ---------------------------------------------------------------------------------------------------------
// Stand-ins
// ---------------------------------------------------------------------------------------------------------

interface Given {
  shared: { title?: string; url?: string; text?: string; files?: string[] }[];
  copied: string[];
}
interface Abilities {
  /** `none`: the browser has no share sheet; `link`: it takes no file; `all`: it takes both. */
  share?: 'none' | 'link' | 'all';
  /** How the share sheet ends: the person sends, closes it, or the browser refuses. */
  ends?: 'sent' | 'cancelled' | 'refused';
  clipboard?: 'takes' | 'refuses' | 'missing';
}

/** Gives every page of the context a share sheet and a clipboard of the test's own, before its scripts run. */
async function standIns(page: Page, abilities: Abilities = {}): Promise<void> {
  await page.addInitScript(({ share = 'all', ends = 'sent', clipboard = 'takes' }) => {
    const given: Given = { shared: [], copied: [] };
    Object.assign(window, { shareGiven: given });
    const put = (name: string, value: unknown): void => {
      Object.defineProperty(navigator, name, { configurable: true, value });
    };
    if (share === 'none') {
      Reflect.deleteProperty(Navigator.prototype, 'share');
      Reflect.deleteProperty(Navigator.prototype, 'canShare');
    } else {
      put('share', (data: ShareData) => {
        given.shared.push({
          ...(data.title === undefined ? {} : { title: data.title }),
          ...(data.url === undefined ? {} : { url: data.url }),
          ...(data.text === undefined ? {} : { text: data.text }),
          ...(data.files === undefined
            ? {}
            : {
                files: data.files.map(
                  (file) => `${file.name} ${file.type} ${String(file.size > 100)}`,
                ),
              }),
        });
        if (ends === 'cancelled') return Promise.reject(new DOMException('closed', 'AbortError'));
        if (ends === 'refused') {
          return Promise.reject(new DOMException('refused', 'NotAllowedError'));
        }
        return Promise.resolve();
      });
      put('canShare', (data: ShareData) => share === 'all' || data.files === undefined);
    }
    put(
      'clipboard',
      clipboard === 'missing'
        ? undefined
        : {
            writeText: (text: string) => {
              if (clipboard === 'refuses') return Promise.reject(new Error('refused'));
              given.copied.push(text);
              return Promise.resolve();
            },
          },
    );
  }, abilities);
}
const given = (page: Page): Promise<Given> =>
  page.evaluate(() => (window as unknown as { shareGiven: Given }).shareGiven);

/** A computer: a window of its size, pointed at with a mouse. */
const COMPUTER: BrowserContextOptions = {
  viewport: { width: 1280, height: 800 },
  isMobile: false,
  hasTouch: false,
};

/** Runs `work` on a page in a context of its own, closed after it. */
async function inContext(
  browser: Browser,
  options: BrowserContextOptions,
  work: (page: Page) => Promise<void>,
): Promise<void> {
  const context = await browser.newContext(options);
  try {
    await work(await context.newPage());
  } finally {
    await context.close();
  }
}

// ---------------------------------------------------------------------------------------------------------
// The popup
// ---------------------------------------------------------------------------------------------------------

const opener = (page: Page): Locator => page.locator('main [data-share-open]');
const popup = (page: Page): Locator => page.locator('#share-sheet');
const option = (page: Page, value: string): Locator =>
  popup(page)
    .locator('label')
    .filter({ has: page.locator(`input[value="${value}"]`) });
/** The one filled button, whichever it is. */
const main = (page: Page): Locator => popup(page).locator('[data-share-main]:not([hidden])');
const file = (page: Page): Locator => popup(page).locator('[data-share-file]');

async function open(page: Page, address = HOME): Promise<void> {
  await page.goto(address);
  await opener(page).click();
  await expect(popup(page)).toBeVisible();
}

/** Chooses `value` and waits until what the choice needs is there. */
async function choose(page: Page, ...values: string[]): Promise<void> {
  for (const value of values) await option(page, value).click();
  await expect(main(page)).not.toHaveAttribute('aria-disabled', 'true');
}

test.describe('Share', { tag: HOME_TAG }, () => {
  test('opens from the home page, follows each choice, and gives the focus back', async ({
    page,
    blockedRequests,
  }) => {
    await standIns(page);
    const loaded: string[] = [];
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (FILE.test(pathname)) loaded.push(pathname);
    });
    await page.goto(HOME, { waitUntil: 'networkidle' });
    await opener(page).scrollIntoViewIfNeeded();
    expect(loaded, 'a picture loaded before the popup opened').toEqual([]);

    await opener(page).click();
    await expect(popup(page)).toBeVisible();
    await expect(popup(page)).toHaveAccessibleName('Share');
    const card = popup(page).locator('[data-share-card="en"]');
    await expect(card).toContainText(`${SEASON_NAME} · ${ORGANISATION}`);
    await expect(card.locator('img')).toHaveAttribute('src', picture('link', 'photo-1', 'en'));
    await expect(file(page)).toBeHidden();
    // Two presses for the common case: Share, then Share.
    await expect(main(page)).toHaveText('Share');

    await choose(page, 'story');
    await expect(card).toBeHidden();
    await expect(file(page)).toHaveAttribute('href', picture('story', 'photo-1', 'en'));
    await choose(page, 'night');
    await expect(file(page).locator('img')).toHaveAttribute('src', picture('story', 'night', 'en'));
    await choose(page, 'ro');
    await expect(file(page)).toHaveAttribute('href', picture('story', 'night', 'ro'));
    await expect(file(page)).toHaveAttribute('lang', 'ro');
    await choose(page, 'square');
    await expect(file(page)).toHaveAttribute('href', picture('square', 'night', 'ro'));
    const drawn = file(page).locator('img');
    await expect(drawn).toHaveAttribute('alt', new RegExp(`^${ORGANISATION}, `));
    expect(
      await drawn.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight]),
    ).toEqual([1080, 1080]);
    await choose(page, 'link');
    await expect(popup(page).locator('[data-share-card="ro"]')).toBeVisible();

    await popup(page).getByRole('button', { name: 'Close' }).click();
    await expect(popup(page)).toBeHidden();
    await expect(opener(page)).toBeFocused();
    await opener(page).press('Enter');
    await expect(popup(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(popup(page)).toBeHidden();
    await expect(opener(page)).toBeFocused();
    expect(blockedRequests).toEqual([]);
  });

  test('asks for its panel when the button is near, once, and leads to the page when it does not come', async ({
    page,
  }) => {
    await standIns(page);
    const asked: string[] = [];
    page.on('request', (request) => {
      const { pathname, search } = new URL(request.url());
      if (pathname === '/share/panel' || /\/share[^/]*\.css$/.test(pathname)) {
        asked.push(pathname === '/share/panel' ? pathname + search : 'the style sheet');
      }
    });
    await page.goto(`${HOME}?lang=ro`, { waitUntil: 'networkidle' });
    expect(asked, 'with the page').toEqual([]);
    await opener(page).scrollIntoViewIfNeeded();
    await expect.poll(() => asked).toEqual(['/share/panel?in=ro', 'the style sheet']);
    await opener(page).click();
    await expect(popup(page)).toBeVisible();
    await popup(page).getByRole('button', { name: 'Închide' }).click();
    await opener(page).click();
    await expect(popup(page)).toBeVisible();
    expect(asked).toHaveLength(2);

    await page.route('**/share/panel?*', (route) => route.fulfill({ status: 503, body: '' }));
    await page.goto(`${HOME}?lang=en`);
    await opener(page).click();
    await expect(page).toHaveURL(`${WEB_HOME_ORIGIN}/share?in=en`);
  });

  test('stands on the home page alone, and nowhere without a season', async ({ page }) => {
    await standIns(page);
    // The address of the page that ended with it before leads to the home page (docs/slices/P1-22.md).
    await open(page, `${WEB_HOME_ORIGIN}/mission`);
    await popup(page).getByRole('button', { name: 'Close' }).click();
    for (const path of ['/about', '/rules']) {
      await page.goto(`${WEB_HOME_ORIGIN}${path}`);
      await expect(opener(page)).toHaveCount(0);
    }
    try {
      await unfeatureSeason();
      await page.goto(HOME);
      await expect(opener(page)).toHaveCount(0);
      await page.goto(`${WEB_HOME_ORIGIN}/share`);
      await expect(page.locator('[data-share-card]')).toContainText(ORGANISATION);
      await expect(page.locator('main')).not.toContainText(SEASON_NAME);
    } finally {
      await resetHome();
    }
  });

  test('stands on the row of the last action of the home page, and under it where both do not fit', async ({
    browser,
  }) => {
    const phone = { isMobile: true, hasTouch: true };
    const cases = [
      { ...COMPUTER, language: 'en', text: undefined, line: true },
      {
        ...phone,
        viewport: { width: 390, height: 664 },
        language: 'en',
        text: undefined,
        line: true,
      },
      {
        ...phone,
        viewport: { width: 390, height: 664 },
        language: 'ro',
        text: undefined,
        line: true,
      },
      {
        ...phone,
        viewport: { width: 390, height: 664 },
        language: 'es',
        text: undefined,
        line: true,
      },
      {
        ...phone,
        viewport: { width: 320, height: 568 },
        language: 'es',
        text: undefined,
        line: false,
      },
      {
        ...phone,
        viewport: { width: 390, height: 664 },
        language: 'en',
        text: '200%',
        line: false,
      },
    ];
    for (const { language, text, line, ...options } of cases) {
      await inContext(browser, options, async (page) => {
        const what = `${String(options.viewport?.width)} ${language} ${text ?? ''}`;
        await page.goto(`${HOME}?lang=${language}`);
        if (text !== undefined) {
          await page.evaluate((size) => {
            document.documentElement.style.fontSize = size;
          }, text);
        }
        const action = opener(page).locator('xpath=preceding-sibling::a');
        await expect(action, what).toHaveCount(1);
        const [first, second] = [await action.boundingBox(), await opener(page).boundingBox()];
        if (first === null || second === null) throw new Error(`No boxes: ${what}`);
        expect(second.height, what).toBeCloseTo(first.height, 0);
        if (line) {
          expect(second.y, what).toBeCloseTo(first.y, 0);
          expect(second.x, what).toBeGreaterThan(first.x + first.width);
        } else {
          expect(second.y, what).toBeGreaterThanOrEqual(first.y + first.height);
          expect(second.x, what).toBeCloseTo(first.x, 0);
        }
        expect(second.x + second.width, what).toBeLessThanOrEqual(options.viewport?.width ?? 0);
      });
    }
  });

  test('moves nothing between two choices', async ({ page }) => {
    await standIns(page);
    for (const language of ['en', 'ro', 'es']) {
      await open(page, `${HOME}?lang=${language}`);
      /** Where each thing a person may press stands, the box of the preview and the foot. */
      const places = (): Promise<Record<string, string>> =>
        popup(page).evaluate((sheet) => {
          const found: Record<string, string> = {};
          const at = (name: string, element: Element | null): void => {
            const box = element?.getBoundingClientRect();
            if (box) found[name] = [box.x, box.y, box.width, box.height].map(Math.round).join(' ');
          };
          at('sheet', sheet);
          at('stage', sheet.querySelector('[data-share-stage]'));
          at('foot', sheet.querySelector('[data-share-main]:not([hidden])')?.parentElement ?? null);
          for (const input of sheet.querySelectorAll('input[type="radio"]')) {
            at((input as HTMLInputElement).value, input.closest('label'));
          }
          return found;
        });
      // The sheet rises into its place first.
      await expect
        .poll(async () => {
          const before = await places();
          await page.waitForTimeout(100);
          return JSON.stringify(before) === JSON.stringify(await places());
        })
        .toBe(true);
      const first = await places();
      expect(Object.keys(first)).toHaveLength(14);
      for (const value of ['story', 'night', 'ro', 'post', 'es', 'square', 'plain', 'link', 'en']) {
        await choose(page, value);
        expect(await places(), `${value} on the page in ${language}`).toEqual(first);
      }
    }
  });
});

test.describe('what the button does', { tag: HOME_TAG }, () => {
  test('gives the phone the link alone, and the picture alone', async ({ page }) => {
    await standIns(page);
    await open(page);
    await expect(popup(page).locator('[data-share-networks]')).toBeHidden();
    await main(page).click();
    await choose(page, 'ro');
    await main(page).click();
    await choose(page, 'story', 'waves');
    await main(page).click();
    await expect.poll(async () => (await given(page)).shared.length).toBe(3);
    const { shared } = await given(page);
    expect(shared[0]).toEqual({ title: SEASON_NAME, url: `${HOME}?lang=en` });
    expect(shared[1]).toEqual({ title: shared[1]?.title, url: `${HOME}?lang=ro` });
    expect(shared[1]?.title).toMatch(/\S/);
    expect(shared[1]?.title).not.toBe(SEASON_NAME);
    // No text and no address with a picture: an iPhone would leave the picture out.
    expect(shared[2]).toEqual({
      title: '',
      files: [`${HOME_SEASON.slug}-story-ro.jpg image/jpeg true`],
    });
  });

  test('copies the link beside Share, and says it', async ({ page }) => {
    await standIns(page);
    await open(page);
    await choose(page, 'es');
    await popup(page).getByRole('button', { name: 'Copy link' }).click();
    await expect(popup(page).getByRole('status')).toHaveText('Copied');
    expect((await given(page)).copied).toEqual([`${HOME}?lang=es`]);
    await expect(popup(page).getByRole('status')).toHaveText('', { timeout: 5_000 });
  });

  test('does nothing when the share is closed', async ({ page }) => {
    await standIns(page, { ends: 'cancelled' });
    let downloads = 0;
    page.on('download', () => (downloads += 1));
    await open(page);
    await main(page).click();
    await choose(page, 'post');
    await main(page).click();
    await expect.poll(async () => (await given(page)).shared.length).toBe(2);
    await page.waitForTimeout(300);
    expect((await given(page)).copied).toEqual([]);
    expect(downloads).toBe(0);
    await expect(popup(page)).toBeVisible();
    await expect(popup(page).locator('[data-share-field]')).toBeHidden();
  });

  test('copies the link or downloads the picture when the browser refuses to share', async ({
    page,
  }) => {
    await standIns(page, { ends: 'refused' });
    await open(page);
    await main(page).click();
    await expect.poll(async () => (await given(page)).copied).toEqual([`${HOME}?lang=en`]);
    await choose(page, 'square');
    const download = page.waitForEvent('download');
    await main(page).click();
    expect((await download).suggestedFilename()).toBe(`${HOME_SEASON.slug}-square-en.jpg`);
  });

  test('on a phone that shares no file is Download, with the picture in a link to its file', async ({
    page,
  }) => {
    await standIns(page, { share: 'link' });
    await open(page);
    await expect(main(page)).toHaveText('Share');
    await choose(page, 'story');
    await expect(main(page)).toHaveText('Download');
    await expect(popup(page).locator('[data-share-hold]')).toBeVisible();
    await expect(file(page)).toHaveAttribute('href', picture('story', 'photo-1', 'en'));
    await expect(popup(page).locator('[data-share-round="download"]')).toBeHidden();
    const download = page.waitForEvent('download');
    await main(page).click();
    expect((await download).suggestedFilename()).toBe(`${HOME_SEASON.slug}-story-en.jpg`);
  });

  test('on a computer copies and downloads though it has a share sheet, with the networks beside', async ({
    browser,
  }) => {
    await inContext(browser, COMPUTER, async (page) => {
      await standIns(page, { share: 'all' });
      await open(page);
      await expect(main(page)).toHaveText(/^\s*Copy link/);
      const networks = popup(page).getByRole('navigation', { name: 'Share on' }).getByRole('link');
      await expect(networks).toHaveText(['WhatsApp', 'Telegram', 'X', 'Reddit', 'Facebook']);
      await choose(page, 'ro');
      const facebook = await networks.last().getAttribute('href');
      expect(new URL(facebook ?? '').searchParams.get('u')).toBe(`${HOME}?lang=ro`);
      for (const link of await networks.all()) {
        await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
        await expect(link).toHaveAttribute('target', '_blank');
      }
      await main(page).click();
      await expect.poll(async () => (await given(page)).copied).toEqual([`${HOME}?lang=ro`]);

      await choose(page, 'post');
      await expect(main(page)).toHaveText('Download');
      await expect(popup(page).locator('[data-share-networks]')).toBeHidden();
      await expect(popup(page).locator('[data-share-hold]')).toBeHidden();
      const download = page.waitForEvent('download');
      await main(page).click();
      expect((await download).suggestedFilename()).toBe(`${HOME_SEASON.slug}-post-ro.jpg`);
      expect((await given(page)).shared).toEqual([]);
    });
  });

  for (const clipboard of ['refuses', 'missing'] as const) {
    test(`shows the address, selected, when the clipboard ${clipboard === 'missing' ? 'is missing' : 'refuses'}`, async ({
      page,
    }) => {
      await standIns(page, { clipboard });
      await open(page);
      await popup(page).getByRole('button', { name: 'Copy link' }).click();
      const field = popup(page).getByRole('textbox', { name: 'Link' });
      await expect(field).toBeVisible();
      await expect(field).toHaveValue(`${HOME}?lang=en`);
      await expect(field).toBeFocused();
      expect(
        await field.evaluate((input: HTMLInputElement) =>
          input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0),
        ),
      ).toBe(`${HOME}?lang=en`);
    });
  }
});

test.describe('a picture that is slow or gone', { tag: HOME_TAG }, () => {
  test('keeps the button waiting with its words, and the picture before it in place', async ({
    page,
  }) => {
    await standIns(page);
    await open(page);
    await choose(page, 'story');
    const before = picture('story', 'photo-1', 'en');
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**${picture('story', 'night', 'en')}`, async (route) => {
      await held;
      await route.continue();
    });
    await option(page, 'night').click();
    await expect(main(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(main(page)).toHaveText('Share');
    await expect(file(page)).toHaveAttribute('href', before);
    await main(page).click({ force: true });
    expect((await given(page)).shared).toEqual([]);
    release();
    await expect(main(page)).not.toHaveAttribute('aria-disabled', 'true');
    await expect(file(page)).toHaveAttribute('href', picture('story', 'night', 'en'));
  });

  test('goes back to the link and says so when it is not there any more', async ({ page }) => {
    await standIns(page);
    await page.route(`**${picture('post', 'photo-1', 'en')}`, (route) =>
      route.fulfill({ status: 404, body: '' }),
    );
    await open(page);
    await option(page, 'post').click();
    await expect(popup(page).locator('input[value="link"]')).toBeChecked();
    await expect(popup(page).locator('[data-share-missed]')).toBeVisible();
    await expect(popup(page).locator('[data-share-card="en"]')).toBeVisible();
    await expect(main(page)).toHaveText('Share');
    await expect(main(page)).not.toHaveAttribute('aria-disabled', 'true');
    // The next choice takes the sentence away again.
    await choose(page, 'square');
    await expect(popup(page).locator('[data-share-missed]')).toBeHidden();
    await expect(file(page)).toBeVisible();
  });
});

test.describe('/share', { tag: HOME_TAG }, () => {
  test('makes the same choices without a script, each of them in sight at 320 px', async ({
    browser,
  }) => {
    const small = { viewport: { width: 320, height: 568 }, javaScriptEnabled: false };
    await inContext(browser, small, async (page) => {
      await page.goto(HOME);
      await opener(page).click();
      await expect(page).toHaveURL(`${WEB_HOME_ORIGIN}/share?in=en`);
      const choices = page.locator('main nav a[href^="/share"]');
      await expect(choices).toHaveCount(7);
      for (const choice of await choices.all()) {
        const box = await choice.boundingBox();
        expect(box?.x).toBeGreaterThanOrEqual(0);
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(320);
        expect(box?.height).toBeGreaterThanOrEqual(44);
      }
      await expect(page.getByRole('textbox', { name: 'Link' })).toHaveValue(`${HOME}?lang=en`);
      await expect(page.getByRole('navigation', { name: 'Share on' })).toBeVisible();
      await expect(page.locator('main button:visible')).toHaveCount(0);

      await page.getByRole('link', { name: 'Story' }).click();
      await page.getByRole('link', { name: 'Night' }).click();
      await page.locator('main nav a[lang], main nav a', { hasText: 'Română' }).first().click();
      const drawn = picture('story', 'night', 'ro');
      await expect(page.locator('main a[data-share-file]')).toHaveAttribute('href', drawn);
      await expect(page.locator('main a[data-share-file] img')).toHaveAttribute('src', drawn);
      const download = page.getByRole('link', { name: 'Download' });
      await expect(download).toHaveAttribute('href', drawn);
      await expect(download).toHaveAttribute('download', `${HOME_SEASON.slug}-story-ro.jpg`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        320,
      );
    });
  });

  test('with a script has the buttons, and the networks only where there is no Share', async ({
    page,
    browser,
  }) => {
    await standIns(page);
    await page.goto(`${WEB_HOME_ORIGIN}/share?in=ro`);
    const button = page.locator('main [data-share-main]:not([hidden])');
    await expect(button).toHaveText('Share');
    await expect(page.locator('main [data-share-networks]')).toBeHidden();
    await button.click();
    await expect.poll(async () => (await given(page)).shared[0]?.url).toBe(`${HOME}?lang=ro`);
    await inContext(browser, COMPUTER, async (computer) => {
      await standIns(computer, { share: 'none' });
      await computer.goto(`${WEB_HOME_ORIGIN}/share`);
      await expect(computer.locator('main [data-share-main]:not([hidden])')).toHaveText(
        /^\s*Copy link/,
      );
      await expect(computer.locator('main [data-share-networks]')).toBeVisible();
    });
  });

  test('at a desk has the preview at the left and all of it in sight', async ({ browser }) => {
    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 1440, height: 900 },
    ]) {
      await inContext(browser, { ...COMPUTER, viewport }, async (page) => {
        await standIns(page, { share: 'none' });
        for (const format of FORMATS) {
          await page.goto(`${WEB_HOME_ORIGIN}/share?format=${format}&in=es`);
          const what = `${format} at ${String(viewport.width)}`;
          const panel = page.locator('main [data-share]');
          await expect(panel).toBeInViewport({ ratio: 1 });
          const button = page.locator('main [data-share-main]:not([hidden])');
          await expect(button, what).toBeInViewport({ ratio: 1 });
          const stage = await page.locator('main [data-share-stage]').boundingBox();
          const box = await button.boundingBox();
          expect(box?.x, what).toBeGreaterThan((stage?.x ?? 0) + (stage?.width ?? 0));
        }
      });
    }
  });

  test('stands in no menu and not in the sitemap, and asks not to be indexed', async ({
    page,
    request,
  }) => {
    await page.goto(`${WEB_HOME_ORIGIN}/share`);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex, nofollow',
    );
    await expect(page.locator('header a[href*="/share"], footer a[href*="/share"]')).toHaveCount(0);
    const sitemap = await request.get(`${WEB_HOME_ORIGIN}/sitemap.xml`);
    expect(await sitemap.text()).not.toContain('/share');
  });
});

test.describe('reached by everyone', { tag: HOME_TAG }, () => {
  test('breaks no rule of WCAG 2.2 AA', async ({ page }) => {
    await standIns(page, { share: 'link' });
    await open(page);
    expect(await a11yViolations(page)).toEqual([]);
    await choose(page, 'story');
    expect(await a11yViolations(page)).toEqual([]);
    await page.goto(`${WEB_HOME_ORIGIN}/share?format=post`);
    expect(await a11yViolations(page)).toEqual([]);
  });

  test('is whole at every size, at 320 px, on its side and with the text at 200%', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const phone = { isMobile: true, hasTouch: true };
    const sizes = [
      ...REVIEW_SIZES.map((viewport) => ({
        ...(viewport.width <= 430 ? phone : COMPUTER),
        viewport,
        text: undefined,
      })),
      { ...phone, viewport: { width: 360, height: 640 }, text: undefined },
      { ...phone, viewport: { width: 320, height: 568 }, text: undefined },
      { ...phone, viewport: { width: 667, height: 375 }, text: undefined },
      { ...phone, viewport: { width: 390, height: 844 }, text: '200%' },
    ];
    for (const { text, ...options } of sizes) {
      await inContext(browser, options, async (page) => {
        const what = `${JSON.stringify(options.viewport)} ${text ?? ''}`;
        await standIns(page);
        await page.goto(`${HOME}?lang=es`);
        if (text !== undefined) {
          await page.evaluate((size) => {
            document.documentElement.style.fontSize = size;
          }, text);
        }
        await opener(page).click();
        await expect(popup(page)).toBeVisible();
        for (const format of FORMATS) {
          await choose(page, format);
          const body = popup(page).locator('.rw-sheet__body');
          expect(
            await body.evaluate((element) => element.scrollWidth - element.clientWidth),
            `${what} ${format}`,
          ).toBeLessThanOrEqual(0);
          // The foot stays in sight wherever the body is scrolled to.
          await expect(main(page), `${what} ${format}`).toBeInViewport({ ratio: 1 });
        }
        for (const choice of await popup(page).locator('label:has(input:enabled):visible').all()) {
          await choice.scrollIntoViewIfNeeded();
          await expect(choice, what).toBeInViewport();
        }
      });
    }
  });

  test('asks for a script below 4 KB', () => {
    const directory = fileURLToPath(
      new URL('../../../apps/web/dist/client/_astro/', import.meta.url),
    );
    // The one that opens the popup, with the page, and the one of the panel, with the panel.
    const scripts = readdirSync(directory).filter((name) => /^share.*\.js$/i.test(name));
    expect(scripts.length).toBeGreaterThanOrEqual(2);
    const sizes = scripts.map((name) => gzipSync(readFileSync(`${directory}${name}`)).length);
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBeLessThan(4096);
  });
});

test.describe('the previews of applying', { tag: HOME_TAG }, () => {
  test('say the season, its dates and its picture on the site’s host', async ({ request }) => {
    const answer = await request.get(`${APP_ORIGIN}/apply/${HOME_SEASON.slug}?lang=en`);
    const html = await answer.text();
    expect(html).toContain(
      `<meta property="og:title" content="Join ${SEASON_NAME} · ${ORGANISATION}">`,
    );
    expect(html).toMatch(/<meta property="og:description" content="[^"]*August 2027[^"]*">/);
    expect(html).toContain(
      `<meta property="og:image" content="${WEB_HOME_ORIGIN}${picture('link', 'photo-1', 'en')}">`,
    );
  });

  test('are on no page behind a sign-in or a token', async ({ request }) => {
    for (const path of [
      '/guardian/not-a-token',
      '/invite/not-a-token',
      '/applications',
      '/refused',
    ]) {
      const html = await (await request.get(`${APP_ORIGIN}${path}`)).text();
      expect(html, path).not.toContain('og:');
      expect(html, path).not.toContain('name="description"');
    }
  });
});
