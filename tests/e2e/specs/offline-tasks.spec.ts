/**
 * "My tasks" without a connection (docs/slices/P3-06.md; OFF-03, TSK-03), in the browser: the address a person
 * always uses opens from the device's own copy, a task marked done there waits and says so where it stands, may be
 * taken back, and is sent when the network returns; from any other page a person finds the way there. The seed's team leader does it, and puts the task back at the end.
 */
import type { Page } from '@playwright/test';

import { expect, test } from '../support/fixtures.ts';
import { APP_ORIGIN, FAKE_IDP, HOME_TAG } from '../support/servers.ts';
import { signIn } from '../support/staff-browser.ts';

const [NADIA] = FAKE_IDP.users.filter((user) => user.username === 'nadia_example');
if (NADIA === undefined) throw new Error('The stand-in provider has no account of the team leader');

const TASK = 'Plan the games of the first day';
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
    await signIn(page, NADIA, '/home');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.goto(`${APP_ORIGIN}/portal/tasks`);
    await keptTasks(page);

    await context.setOffline(true);
    // A page the device keeps no copy of lists the ones it has, from the phone's own list and not from a menu.
    await page.goto(`${APP_ORIGIN}/trip`);
    await page.locator('.pk-list a[href^="/portal/tasks"]').click();
    await expect(page).toHaveURL((url) => url.pathname === '/portal/tasks');
    const kept = page.locator('.tk-kept', { hasText: TASK });
    const waits = kept.locator('form[data-back][data-waits="done"]');
    await kept.getByRole('button', { name: DONE }).click();
    await expect(waits.first()).toBeVisible();
    await expect(page).toHaveURL((url) => url.pathname === '/portal/tasks');
    // One mark says that there is no signal and how much waits, and leads to it.
    const mark = page.locator('.pt-mark');
    await expect(mark).toHaveText(/^(Offline, 1 to send|Fără semnal, 1 de trimis)/);
    await expect(mark.locator('a')).toHaveAttribute('href', '/portal/sync#sync-device');

    await waits.first().getByRole('button').click();
    await expect(waits).toHaveCount(0);
    await kept.getByRole('button', { name: DONE }).click();
    await expect(waits.first()).toBeVisible();
    await page.goto(`${APP_ORIGIN}/portal/sync`);
    await expect(page.locator('[data-sync-device]')).toContainText(TASK);

    await context.setOffline(false);
    await page.goto(`${APP_ORIGIN}/home`);
    await expect(async () => {
      await page.goto(`${APP_ORIGIN}/portal/tasks`);
      await expect(page.locator('.tk-done', { hasText: TASK })).toBeAttached({ timeout: 1000 });
    }).toPass({ timeout: 30_000 });

    // Put back as the seed has it.
    await page.locator('.tk-done > summary').click();
    await page.locator('.tk-done .tk-row', { hasText: TASK }).getByRole('button').click();
    await expect(page.locator('.tk-short > .pk-list', { hasText: TASK })).toBeVisible();
  },
);
