import type { APIRequestContext, Locator, Page, TestInfo } from '@playwright/test';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { a11yViolations } from '../support/a11y.ts';
import { setFactorEntries } from '../support/fake-factors.ts';
import { expect, test } from '../support/fixtures.ts';
import { HOME_SEASON, setFeaturedState, withHomeAdmin } from '../support/home-fixture.ts';
import {
  clientHeaders,
  FACTORS_ORIGIN,
  type FakeAccount,
  FAKE_IDP,
  HOME_TAG,
} from '../support/servers.ts';
import { endProviderSessions, keyTo, signIn, submit } from '../support/staff-browser.ts';

// docs/slices/P1-24.md, section 4, as the office meets it: the line at the title of the teams says that they are a
// secret; an hour is set, moved and removed on one sheet by a browser that runs no script; the teams open now, and Undo
// takes that back within the thirty seconds; and once they are out the page says how many have opened theirs and who has
// not. With a script the foot of the sheet says the day and the hour that are chosen, and Enter in a field opens nothing.
//
// Tagged `@home`: the tests write the home database. Ana, a System Admin of the seed, is the person. The opening of the
// season and the marks of its teams are put back after each test.

const found = FAKE_IDP.users.find((user) => user.id === 'user-ana');
if (found === undefined) throw new Error('The stand-in provider has no account of the office');
const ANA: FakeAccount = found;
const PATH = '/teams?lang=en';
const CLIENT = { hour: 70, now: 72, out: 74, script: 76 } as const;

type Row = Record<string, unknown>;
let marks: Row[] = [];
let opening: Row | undefined;

/** Keeps nothing planned for the season, or teams that opened an hour ago; nobody has opened theirs. */
async function plan(out: boolean): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query(
      `insert into team_opening (season_id, way, opens_at)
       values ($1, case when $2 then 'hour' end, case when $2 then now() - interval '1 hour' end)
       on conflict (season_id) do update
          set participants = 'secret', leaders = 'with_all', way = excluded.way, opens_at = excluded.opens_at,
              countdown = false, leaders_at = null, ended_at = null`,
      [HOME_SEASON.id, out],
    );
    await client.query(
      `update team_member set opened_at = null, opened_how = null, notified_at = null where season_id = $1`,
      [HOME_SEASON.id],
    );
    await client.query(
      'select team_roles_sync(person_id, season_id) from team_member where season_id = $1',
      [HOME_SEASON.id],
    );
  });
}

async function putBack(): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query(
      `update team_opening o
          set participants = r.participants, leaders = r.leaders, way = r.way, opens_at = r.opens_at,
              countdown = r.countdown, leaders_at = r.leaders_at, ended_at = r.ended_at, version = r.version
         from jsonb_populate_record(null::team_opening, $1::jsonb) r where r.season_id = o.season_id`,
      [JSON.stringify(opening)],
    );
    await client.query(
      `update team_member m set opened_at = r.opened_at, opened_how = r.opened_how, notified_at = r.notified_at
         from jsonb_populate_recordset(null::team_member, $1::jsonb) r where r.id = m.id`,
      [JSON.stringify(marks)],
    );
    await client.query(
      'select team_roles_sync(person_id, season_id) from team_member where season_id = $1',
      [HOME_SEASON.id],
    );
  });
}

/** A day of next week, as a field of a day holds it. */
const nextWeek = (): string =>
  new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, '2027-07-10'.length);

const sheet = (page: Page): Locator => page.locator('#teams-open');
const button = (within: Page | Locator, name: string): Locator =>
  within.getByRole('button', { name, exact: true });
const line = (page: Page): Locator => page.locator('.tm-line');

async function enter(
  page: Page,
  request: APIRequestContext,
  testInfo: TestInfo,
  client: number,
  path = PATH,
): Promise<void> {
  await page.context().setExtraHTTPHeaders(clientHeaders(client + testInfo.retry));
  await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, [
    { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
  ]);
  await signIn(page, ANA, path);
}

test.describe('the office opens the teams', { tag: HOME_TAG }, () => {
  test.beforeAll(async () => {
    await setFeaturedState(HOME_SEASON.state);
    await withHomeAdmin(async (client) => {
      const rows = async (text: string): Promise<Row[]> =>
        (await client.query<{ row: Row }>(text, [HOME_SEASON.id])).rows.map(({ row }) => row);
      marks = await rows('select to_jsonb(m) as row from team_member m where m.season_id = $1');
      [opening] = await rows(
        'select to_jsonb(o) as row from team_opening o where o.season_id = $1',
      );
      // The seed keeps an opening for this season; without one there would be nothing to put back.
      expect(opening).toBeDefined();
      expect(marks.length).toBeGreaterThan(1);
    });
  });

  test.beforeEach(async ({ request }) => {
    await endProviderSessions(request);
  });

  test.afterEach(async ({ request }) => {
    await putBack();
    await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, []);
    await endProviderSessions(request);
  });

  test.describe('without a script', () => {
    test.use({ javaScriptEnabled: false });

    test('at an hour that is set, moved and removed on one sheet', async ({
      page,
      request,
    }, testInfo) => {
      await plan(false);
      await enter(page, request, testInfo, CLIENT.hour);
      await expect(line(page)).toContainText(en['teams.secret.still']);
      await expect(line(page)).toContainText(en['teams.secret.nobody']);

      const open = button(page, en['teams.open.button']);
      await keyTo(page, open);
      await page.keyboard.press('Enter');
      await expect(sheet(page)).toBeVisible();
      await sheet(page).getByLabel(en['teams.open.day'], { exact: true }).fill(nextWeek());
      await sheet(page).getByLabel(en['teams.open.hour'], { exact: true }).fill('16:00');
      await submit(page, button(sheet(page), en['teams.open.set']));
      await expect(page.getByRole('main')).toContainText(en['teams.done.plan']);
      await expect(line(page)).toContainText('at 16:00');

      await keyTo(page, button(page, en['teams.open.change']));
      await page.keyboard.press('Enter');
      const hour = sheet(page).getByLabel(en['teams.open.hour'], { exact: true });
      await expect(hour).toHaveValue(/^16:00/);
      await hour.fill('17:30');
      await submit(page, button(sheet(page), en['teams.open.set']));
      await expect(line(page)).toContainText('at 17:30');

      await keyTo(page, button(page, en['teams.open.change']));
      await page.keyboard.press('Enter');
      await submit(page, button(sheet(page), en['teams.open.remove']));
      await expect(page.getByRole('main')).toContainText(en['teams.done.close']);
      await expect(line(page)).toContainText(en['teams.secret.nobody']);
    });

    test('now, and Undo takes it back before anybody was told', async ({
      page,
      request,
    }, testInfo) => {
      await plan(false);
      // Today leads here: the sheet stands open.
      await enter(page, request, testInfo, CLIENT.now, `${PATH}&opening=open`);
      await expect(sheet(page)).toBeVisible();
      await sheet(page).getByRole('radio', { name: en['teams.open.way.now'] }).check();
      await expect(sheet(page).getByLabel(en['teams.open.day'], { exact: true })).toBeHidden();
      await submit(page, button(sheet(page), en['teams.open.now']));
      await expect(page.getByRole('main')).toContainText(en['teams.done.open']);
      await submit(page, button(page, en['panel.undo']));
      await expect(line(page)).toContainText(en['teams.secret.nobody']);
      const told = await withHomeAdmin(
        async (client) =>
          (
            await client.query<{ told: number }>(
              `select count(*)::integer as told from team_member where season_id = $1 and notified_at is not null`,
              [HOME_SEASON.id],
            )
          ).rows[0]?.told,
      );
      expect(told).toBe(0);
    });

    test('and reads who has not opened theirs once they are out', async ({
      page,
      request,
    }, testInfo) => {
      await plan(true);
      const first = marks[0]?.['id'];
      await withHomeAdmin((client) =>
        client.query(
          `update team_member set opened_at = now(), opened_how = 'pressed' where id = $1`,
          [first],
        ),
      );
      await enter(page, request, testInfo, CLIENT.out);
      await expect(line(page)).toContainText(`1 of ${String(marks.length)} has opened theirs`);
      await expect(page.getByRole('heading', { name: en['teams.after.title'] })).toBeVisible();
      await expect(page.locator('[data-unopened]')).toHaveCount(marks.length - 1);
      await expect(button(page, en['teams.open.button'])).toHaveCount(0);
    });
  });

  test('the foot of the sheet says what is chosen, and Enter in a field opens nothing', async ({
    page,
    request,
  }, testInfo) => {
    await plan(false);
    await enter(page, request, testInfo, CLIENT.script);
    // The rules of WCAG are asked by a script of the page, so here and not in the cases without one.
    expect(await a11yViolations(page)).toEqual([]);
    await button(page, en['teams.open.button']).click();
    expect(await a11yViolations(page)).toEqual([]);
    await sheet(page).getByLabel(en['teams.open.day'], { exact: true }).fill('2027-07-10');
    const hour = sheet(page).getByLabel(en['teams.open.hour'], { exact: true });
    await hour.fill('16:00');
    // The year is written while it is not the year of today.
    await expect(sheet(page)).toContainText(/on 10 July( 2027)? at 16:00\./);
    await hour.press('Enter');
    await expect(sheet(page)).toBeVisible();
    await expect(hour).toHaveValue(/^16:00/);
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toBeHidden();
    await expect(line(page)).toContainText(en['teams.secret.nobody']);

    await plan(true);
    await page.reload();
    await expect(page.locator('[data-unopened]')).toHaveCount(marks.length);
    expect(await a11yViolations(page)).toEqual([]);
  });
});
