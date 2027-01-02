/**
 * A person's own tasks without a connection (docs/slices/P3-06.md; OFF-03, TSK-03), in the browser: the address they
 * always use opens from the device's own copy, a task marked done there waits and says so where it stands, may be
 * taken back, and is sent when the network returns; from any other page a person finds the way there. At camp the tasks
 * of the day are ticked on Today (docs/slices/P1-22.md, 3.11), and one ticked there without a connection waits with the
 * others. The seed's team leader does it, and puts each task back at the end.
 */
import type { Page } from '@playwright/test';

import { expect, test } from '../support/fixtures.ts';
import { HOME_SEASON, setFeaturedState } from '../support/home-fixture.ts';
import { APP_ORIGIN, FAKE_IDP, HOME_TAG } from '../support/servers.ts';
import { signInToToday } from '../support/staff-browser.ts';

const [NADIA] = FAKE_IDP.users.filter((user) => user.username === 'nadia_example');
if (NADIA === undefined) throw new Error('The stand-in provider has no account of the team leader');

/** Their own tasks: whoever leads a team reads all of it first (docs/slices/P1-23.md, section 4). */
const MINE = '/team/tasks?show=mine';
const TASK = 'Plan the games of the first day';
/** The seed gives it to Nadia for the day it is loaded on. */
const TODAY = 'Print the lesson sheets for week one';
/** English, whatever the person's own language: the copy a device keeps is in that one. */
const DONE = /^(Mark done|Marchează ca gata)$/;

/** Waits until the worker has kept the copy of the tasks. */
async function keptTasks(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const answer = await caches.match('/portal/tasks/offline', { ignoreSearch: true });
          return answer !== undefined;
        }),
      { timeout: 30_000 },
    )
    .toBe(true);
}

test(
  'a task marked done without a connection is sent when the network returns',
  { tag: HOME_TAG },
  async ({ page, context }) => {
    await signInToToday(page, NADIA);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.goto(`${APP_ORIGIN}${MINE}`);
    await keptTasks(page);

    await context.setOffline(true);
    // A page the device keeps no copy of lists the ones it has, from the phone's own list and not from a menu.
    await page.goto(`${APP_ORIGIN}/notifications`);
    await page.locator('.pk-list a[href^="/team/tasks"]').click();
    await expect(page).toHaveURL((url) => url.pathname === '/team/tasks');
    const kept = page.locator('.tk-kept', { hasText: TASK });
    const waits = kept.locator('form[data-back][data-waits="done"]');
    await kept.getByRole('button', { name: DONE }).click();
    await expect(waits.first()).toBeVisible();
    await expect(page).toHaveURL((url) => url.pathname === '/team/tasks');
    // One mark says that there is no signal and how much waits, and leads to it.
    const mark = page.locator('.pt-mark');
    await expect(mark).toHaveText(/^(Offline, 1 to send|Fără semnal, 1 de trimis)/);
    await expect(mark.locator('a')).toHaveAttribute('href', '/portal/sync#sync-device');

    await waits.first().getByRole('button').click();
    await expect(waits).toHaveCount(0);
    await kept.getByRole('button', { name: DONE }).click();
    await expect(waits.first()).toBeVisible();
    await page.goto(`${APP_ORIGIN}/portal/sync`);
    // The sheet of the mark names what waits, each with the button that takes it back.
    const sheet = page.getByRole('dialog', { name: /^(Waiting for a signal|Așteaptă semnal)$/ });
    const row = sheet.locator('[data-sync-device] > li', { hasText: TASK });
    await expect(row.getByRole('button', { name: /^(Take it back|Nu trimite)$/ })).toBeVisible();

    await context.setOffline(false);
    await page.goto(`${APP_ORIGIN}/`);
    await expect(async () => {
      await page.goto(`${APP_ORIGIN}${MINE}`);
      await expect(page.locator('.tl-done', { hasText: TASK })).toBeAttached({ timeout: 1000 });
    }).toPass({ timeout: 30_000 });

    // Put back as the seed has it.
    await page.locator('.tl-done > summary').click();
    await page.locator('.tl-done .tl-row', { hasText: TASK }).getByRole('button').click();
    await expect(page.locator('section.tl-group', { hasText: TASK })).toBeVisible();
  },
);

test.describe('Today at camp', { tag: HOME_TAG }, () => {
  test.beforeAll(() => setFeaturedState('in_mission'));
  test.afterAll(() => setFeaturedState(HOME_SEASON.state));

  test('a task of today is ticked there and taken back, and without a connection it waits with the others', async ({
    page,
    context,
  }) => {
    await signInToToday(page, NADIA, '?lang=en');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    const row = page.locator('.tk-row', { hasText: TODAY });
    await row.getByRole('button', { name: DONE }).click();
    await expect(page).toHaveURL((url) => url.pathname === '/');
    // Done, it keeps its place among the tasks of the day (docs/slices/P1-23.md, section 7), and one line takes it back.
    await expect(row.locator('.tk-title--done')).toBeVisible();
    await expect(row.getByRole('button', { name: DONE, pressed: true })).toBeVisible();
    const line = page.locator('.pk-done', { hasText: TODAY });
    await expect(line).toBeVisible();
    await line.getByRole('button').click();
    await expect(row.getByRole('button', { name: DONE, pressed: false })).toBeVisible();

    await page.goto(`${APP_ORIGIN}${MINE}`);
    await keptTasks(page);
    await page.goto(`${APP_ORIGIN}/?lang=en`);
    await context.setOffline(true);
    await row.getByRole('button', { name: DONE }).click();
    // The worker keeps the post of Today, which no device has, and answers with its copy of their own tasks.
    await expect(page).toHaveURL((url) => url.pathname === '/team/tasks');
    // The page holds a form that takes a write back for the task and for each of its items; the worker marks and shows
    // the ones of what waits, here the task's alone.
    const kept = page.locator('.tk-kept', { hasText: TODAY });
    const waits = kept.locator('form[data-back][data-waits="done"]');
    await expect(waits.first()).toBeVisible();
    await expect(kept.locator('form[data-back^="item:"][data-waits]')).toHaveCount(0);
    await expect(kept.getByRole('button', { name: DONE })).toHaveCount(0);
    // Taken back before it is sent, the task stays as the seed has it: nothing of it waits, and the tick is there again.
    await waits.first().getByRole('button').click();
    await expect(kept.getByRole('button', { name: DONE })).toBeVisible();
    await expect(kept.locator('[data-waits]')).toHaveCount(0);
    await expect(kept.locator('form[data-back]').filter({ visible: true })).toHaveCount(0);
    await context.setOffline(false);
  });
});
