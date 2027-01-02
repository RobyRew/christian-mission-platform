import type { Page } from '@playwright/test';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { a11yViolations } from '../support/a11y.ts';
import { setFactorEntries } from '../support/fake-factors.ts';
import { expect, test } from '../support/fixtures.ts';
import { HOME_SEASON, setFeaturedState, withHomeAdmin } from '../support/home-fixture.ts';
import { lowTargets } from '../support/reach.ts';
import {
  APP_ORIGIN,
  clientHeaders,
  FACTORS_ORIGIN,
  type FakeAccount,
  FAKE_IDP,
  HOME_TAG,
} from '../support/servers.ts';
import { endProviderSessions, signIn, submit } from '../support/staff-browser.ts';

// docs/slices/P1-24.md, section 6, as somebody who goes meets it: one press makes a link for one kind of calendar and
// shows it once; the calendar that reads it has the dates of the season; Stop ends that one, and the calendar which
// still reads it finds an empty one. By the keyboard and without a script, for each page is drawn by the server.
//
// Tagged `@home`: the tests write the home database. Nadia, of the north team of the seed, is the person. Her links are
// stopped after each test: a link is never removed.
//
// And the office's calendar beside its Today, in Romanian. No other spec opened these two with axe, and most of those that
// open a page of the app do it in English alone: a day that showed "sâm. 2" and was called "Deschide sâmbătă, 2 ianuarie"
// was met by a person first. Each of the two is looked at as a phone draws it and as a desk does.

const found = FAKE_IDP.users.find((user) => user.id === 'user-nadia');
if (found === undefined)
  throw new Error('The stand-in provider has no account of somebody who goes');
const NADIA: FakeAccount = found;
const PATH = '/calendar/feed?lang=en';
const CLIENT = { made: 66, stopped: 67, office: 69 } as const;

async function stopAll(): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query(
      `update calendar_feed_token t set revoked_at = now()
         from person p where p.id = t.person_id and p.account_sub = $1 and t.revoked_at is null`,
      [NADIA.id],
    );
  });
}

/** Presses the choice of another app, and gives the address the answer shows. */
async function makeLink(page: Page): Promise<string> {
  await submit(page, page.getByRole('button', { name: en['events.link.other'] }));
  await expect(
    page.getByRole('heading', { level: 1, name: en['events.link.ready'], exact: true }),
  ).toBeVisible();
  return page.getByLabel(en['events.link.copy.only'], { exact: true }).inputValue();
}

test.describe('a calendar that keeps itself', { tag: HOME_TAG }, () => {
  test.beforeAll(async () => {
    await setFeaturedState(HOME_SEASON.state);
  });

  test.beforeEach(async ({ request }) => {
    await endProviderSessions(request);
    await stopAll();
  });

  test.afterEach(async ({ request }) => {
    await stopAll();
    await endProviderSessions(request);
  });

  test('the page has no fault a reader of screens meets, before a link and once it is made', async ({
    page,
  }) => {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.made));
    await signIn(page, NADIA, PATH);
    expect(await a11yViolations(page)).toEqual([]);
    const link = await makeLink(page);
    expect(link).toMatch(new RegExp(`^${APP_ORIGIN}/feeds/[A-Za-z0-9_-]{43}\\.ics$`));
    expect(await a11yViolations(page)).toEqual([]);
    // Shown once: the page read again lists the link, and says its address nowhere.
    await page.goto(`${APP_ORIGIN}${PATH}`);
    await expect(page.getByText(en['events.link.read.never'], { exact: true })).toBeVisible();
    expect(await page.content()).not.toContain(link.slice(-47, -4));
  });

  test.describe('without a script', () => {
    test.use({ javaScriptEnabled: false });

    test('a link that is stopped in Your settings leaves its calendar empty', async ({
      page,
      request,
    }) => {
      await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.stopped));
      await signIn(page, NADIA, PATH);
      const link = await makeLink(page);

      const headers = clientHeaders(CLIENT.stopped);
      const live = await request.get(link, { headers });
      expect(live.status()).toBe(200);
      expect(live.headers()['content-type']).toContain('text/calendar');
      expect(live.headers()['etag']).toBeUndefined();
      expect(await live.text()).toContain('BEGIN:VEVENT');

      await page.goto(`${APP_ORIGIN}/me?lang=en#calendars`);
      await expect(page.getByText(en['events.link.read.today'], { exact: true })).toBeAttached();
      await submit(
        page,
        page.getByRole('button', {
          name: en['events.link.stopNamed'].replace('{calendar}', en['events.link.other']),
          exact: true,
        }),
      );
      await expect(page.getByText(en['events.link.stopped'], { exact: true })).toBeAttached();

      const gone = await request.get(link, { headers });
      expect(gone.status()).toBe(200);
      const file = await gone.text();
      expect(file).toContain('BEGIN:VCALENDAR');
      expect(file).not.toContain('BEGIN:VEVENT');
      // The same bytes as a link nobody ever made.
      const never = await request.get(`${APP_ORIGIN}/feeds/${'A'.repeat(43)}.ics`, { headers });
      expect(await never.text()).toBe(file);
    });
  });
});

test.describe("the office's day and its calendar, in Romanian", { tag: HOME_TAG }, () => {
  const ANA = FAKE_IDP.users.find((user) => user.id === 'user-ana');

  test.beforeAll(async () => {
    await setFeaturedState(HOME_SEASON.state);
  });

  test.beforeEach(async ({ request }) => {
    await endProviderSessions(request);
  });

  test.afterEach(async ({ request }) => {
    if (ANA !== undefined) await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, []);
    await endProviderSessions(request);
  });

  test('a name says what stands there, and what is pressed has its room, on a phone and at a desk', async ({
    page,
    request,
  }) => {
    if (ANA === undefined) throw new Error('The stand-in provider has no account of the office');
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.office));
    await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, [
      { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
    ]);
    await signIn(page, ANA, '/?lang=ro');
    for (const path of ['/?lang=ro', '/calendar?lang=ro']) {
      await page.goto(`${APP_ORIGIN}${path}`);
      await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
      for (const [width, height] of [
        [390, 844],
        [1440, 900],
      ] as const) {
        await page.setViewportSize({ width, height });
        const at = `${path} at ${String(width)}`;
        expect.soft(await a11yViolations(page), at).toEqual([]);
        if (width === 390) expect.soft(await lowTargets(page), at).toEqual([]);
      }
    }
  });
});
