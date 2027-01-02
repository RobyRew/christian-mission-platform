import type { Locator, Page } from '@playwright/test';

import { pictureCount } from '@platform/season/pictures/formats';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { type A11yViolation, a11yViolations } from '../support/a11y.ts';
import { setFactorEntries } from '../support/fake-factors.ts';
import { expect, test } from '../support/fixtures.ts';
import { HOME_SEASON, homeRecord } from '../support/home-fixture.ts';
import { clearPictures, drawPictures } from '../support/pictures-fixture.ts';
import {
  APP_ORIGIN,
  clientHeaders,
  FACTORS_ORIGIN,
  type FakeAccount,
  FAKE_IDP,
  HOME_TAG,
} from '../support/servers.ts';
import { expectNoScript, follow, openRow, signIn, submit } from '../support/staff-browser.ts';

// docs/slices/P1-21.md, "The staff's part": the Coordinator of the season on the home page chooses its hero picture
// for the pictures to share, sees what is drawn and takes the photograph out again, with script turned off in the
// browser and every control reached with the keyboard. No worker runs in these tests: the drawn pictures are the
// fixture's gradients (support/pictures-fixture.ts), written as a finished round leaves them (P-205).
//
// Tagged `@home`: the test writes the two tables of the pictures in the home database, and empties them after itself.

/** The stand-in account of Sam, whom the seed makes the Coordinator of this season alone. */
const SAM: FakeAccount = (() => {
  const found = FAKE_IDP.users.find((user) => user.id === 'user-sam');
  if (found === undefined) throw new Error('No stand-in account for Sam');
  return found;
})();

/** The test's client for the sign-in's limit, and the next one for a retry (support/servers.ts). */
const CLIENT = 151;

/** The season's own address, which gives the files of its pictures. */
const SEASON_PATH = `/admin/seasons/${HOME_SEASON.id}`;
/** The section of the season's settings the part stands in (docs/slices/P1-23.md, section 5). */
const WEBSITE_PATH = '/season/website';

/** The narrowest screen the pages are held to, and a computer's. */
const SIZES = [
  { width: 320, height: 640 },
  { width: 1280, height: 800 },
] as const;

const part = (page: Page): Locator =>
  page.getByRole('region', { name: en['season.pictures.title'], exact: true });

const progress = (count: number, total: number): string =>
  en['season.pictures.progress']
    .replace('{count}', String(count))
    .replace('{total}', String(total));

/**
 * axe-core on a page of a browser that runs no script, where it cannot run itself: the page as it stands is given
 * to a page that does, at the same address and without its images, which the copy has no session for.
 */
async function violations(page: Page): Promise<A11yViolation[]> {
  const browser = page.context().browser();
  if (browser === null) throw new Error('The page has no browser');
  const url = page.url().split('#')[0] ?? '';
  const body = await page.content();
  const context = await browser.newContext({
    // The runner gives a new context the test's own options, this one among them.
    javaScriptEnabled: true,
    viewport: page.viewportSize(),
    reducedMotion: 'reduce',
  });
  try {
    const copy = await context.newPage();
    await copy.route(
      (asked) => asked.href === url,
      (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body }),
    );
    await copy.goto(url);
    return await a11yViolations(copy);
  } finally {
    await context.close();
  }
}

/** Holds the open part, as it stands, at both sizes: nothing at fault, and nothing wider than the page. */
async function review(page: Page, state: string): Promise<void> {
  const before = page.viewportSize();
  for (const size of SIZES) {
    await page.setViewportSize(size);
    const at = `${state} at ${String(size.width)}`;
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(over, at).toBeLessThanOrEqual(0);
    const heights = await part(page)
      .locator('button, summary')
      .evaluateAll((controls) =>
        controls
          .map((control) => control.getBoundingClientRect().height)
          .filter((height) => height > 0),
      );
    for (const height of heights) {
      expect(height, `a control of ${at}`).toBeGreaterThanOrEqual(44);
    }
    expect(await violations(page), at).toEqual([]);
  }
  if (before !== null) await page.setViewportSize(before);
}

test.describe(`the photographs of a season's pictures (season-pictures) ${HOME_TAG}`, () => {
  test.use({ javaScriptEnabled: false });
  test.beforeAll(clearPictures);
  test.afterAll(clearPictures);

  test('a Coordinator chooses a photograph, sees what is drawn and takes it out again', async ({
    page,
    blockedRequests,
  }, testInfo) => {
    // Two reviews at two sizes, each in a page of its own.
    test.slow();
    const { hero } = await homeRecord();
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT + testInfo.retry));
    await setFactorEntries(page.request, FACTORS_ORIGIN, SAM.id, [
      { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
    ]);
    await signIn(page, SAM, WEBSITE_PATH);
    // The page has no field for an upload, so it brings no script of its own.
    await expectNoScript(page);

    // Closed: a row with what is drawn, which leads to the part.
    await expect(part(page)).toContainText(progress(0, pictureCount(0)));
    await expect(part(page).getByRole('img')).toHaveCount(0);
    await follow(page, part(page).getByRole('link'), WEBSITE_PATH);
    await expect(page).toHaveURL((url) => url.searchParams.get('open') === 'pictures');
    await expect(part(page).getByText(en['season.pictures.none'])).toBeVisible();

    // The season's hero picture is one of the photographs that may be used.
    await openRow(page, page.locator('details#pictures-choose'));
    await expect(part(page).getByText(en['season.pictures.consent'])).toBeVisible();
    const offered = part(page)
      .getByRole('list', { name: en['season.pictures.candidates'] })
      .getByRole('listitem')
      .filter({ hasText: en['season.section.hero'] });
    await expect(offered).toHaveCount(1);
    await review(page, 'choosing');
    const added = await submit(
      page,
      offered.getByRole('button', { name: en['season.pictures.use'], exact: true }),
    );
    expect(added.status()).toBe(303);
    await expect(part(page).getByRole('status')).toHaveText(en['season.pictures.done.add']);
    const chosen = part(page).getByRole('list', {
      name: en['season.pictures.chosen'],
      exact: true,
    });
    await expect(chosen.getByRole('listitem')).toHaveCount(1);
    await expect(part(page)).toContainText(progress(0, pictureCount(1)));

    // A round of the worker later, as the fixture leaves it.
    const pictures = await drawPictures({ season: HOME_SEASON.id, photos: [hero.id] });
    const english = pictures.filter(
      (picture) => picture.season === HOME_SEASON.id && picture.language === 'en',
    );
    await page.goto(`${APP_ORIGIN}${WEBSITE_PATH}?open=pictures`);
    await expect(part(page)).toContainText(progress(pictureCount(1), pictureCount(1)));
    const drawn = part(page).getByRole('list', { name: en['season.pictures.drawn'] });
    await expect(drawn.getByRole('link')).toHaveCount(english.length);
    // The chosen photograph and the drawn pictures load through the panel's own routes. The photographs offered are
    // left out: the fixture need not have written a file for each picture of the gallery.
    for (const list of [chosen, drawn]) {
      await expect
        .poll(() =>
          list
            .locator('img')
            .evaluateAll((images) =>
              images.every((image) => (image as HTMLImageElement).naturalWidth > 0),
            ),
        )
        .toBe(true);
    }
    const [first] = english;
    if (first === undefined) throw new Error('The fixture drew nothing');
    const file = await page.request.get(`${APP_ORIGIN}${SEASON_PATH}/pictures/file/${first.name}`);
    expect(file.status()).toBe(200);
    expect(file.headers()['content-type']).toBe('image/jpeg');
    await review(page, 'drawn');

    const removed = await submit(
      page,
      chosen.getByRole('button', { name: en['season.pictures.remove'], exact: true }),
    );
    expect(removed.status()).toBe(303);
    await expect(part(page).getByRole('status')).toHaveText(en['season.pictures.done.remove']);
    await expect(part(page).getByText(en['season.pictures.none'])).toBeVisible();
    // The pictures with the photograph are gone from the list at once; the drawn styles stay.
    await expect(
      drawn.getByRole('img', { name: new RegExp(`, ${en['share.style.photo']}:`, 'u') }),
    ).toHaveCount(0);
    await expect(
      drawn.getByRole('img', { name: new RegExp(`, ${en['share.style.waves']}:`, 'u') }),
    ).not.toHaveCount(0);
    expect(blockedRequests).toEqual([]);
  });
});
