import type { APIRequestContext, Page } from '@playwright/test';

import { SEED_RESOURCES } from '@platform/db/seed/data';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { es } from '../../../packages/i18n/src/messages/es.ts';
import { ro } from '../../../packages/i18n/src/messages/ro.ts';
import { a11yViolations } from '../support/a11y.ts';
import { setFactorEntries } from '../support/fake-factors.ts';
import { expect, test } from '../support/fixtures.ts';
import { HOME_SEASON, setFeaturedState, withHomeAdmin } from '../support/home-fixture.ts';
import {
  APP_ORIGIN,
  clientHeaders,
  FACTORS_ORIGIN,
  type FakeAccount,
  FAKE_IDP,
  HOME_TAG,
  WEB_HOME_ORIGIN,
} from '../support/servers.ts';
import { endProviderSessions, signIn, signInToToday, submit } from '../support/staff-browser.ts';

// docs/slices/P2-05.md, as whoever goes meets it at `/materials` (docs/slices/P1-23.md, section 4): a resource for leaders
// is not listed, not named and not opened to a missionary, and nothing below `public` stands on the public site
// (choices 1 to 3); the set list is read in the order staff give it (POR-03); what is marked for phones is kept from the
// first page that is opened, the page says how much of it this device holds, and it is read and searched without a
// connection, from copies that name nobody, until the person signs out (OFF-02, choice 8; docs/slices/P1-22.md, repair
// 16). The title of a material is what the office typed, so one long word of it breaks on a narrow phone with large text.
// The sign-out is on the page of the person's own settings, which their picture opens. It is opened here as somebody who
// waits too (docs/slices/P1-23.md, section 3): they have no menu and no bar, and the picture is their way to it from
// every page.
//
// Tagged `@home`: the tests read the seed's resources in the home database. The one that moves a song writes
// the places of the season's set list, and the one on the levels gives the camp song a link; both are put back
// after each test.

function account(id: string): FakeAccount {
  const found = FAKE_IDP.users.find((user) => user.id === id);
  if (found === undefined) throw new Error(`No stand-in account ${id}`);
  return found;
}

/** A team leader without a second factor, for whom the database opens what a missionary reads. */
const NADIA = account('user-nadia');
/** Somebody who has applied and waits, and who has no bar. */
const ELENA = account('user-elena');
/** The System Admin of the seed, who edits the set list and reads what leaders read. */
const ANA = account('user-ana');

function resource(title: string): { id: string; title: string; own: string } {
  const found = SEED_RESOURCES.find((each) => each.title['en'] === title);
  if (found === undefined) throw new Error(`The seed has no resource ${title}`);
  // `own` is the title in Romanian, the language Nadia chose: a device keeps its copies in the person's own language.
  return { id: found.id, title, own: found.title['ro'] ?? title };
}

/** For missionaries, and kept on the device. */
const CAMP_SONG = resource('Our camp song');
/** For everyone, and not kept. */
const MORNING_SONG = resource('Morning song with actions');
/** For leaders. */
const BRIEF = resource('Briefing for team leaders: the first day');
/** The first line of the camp song's words in Romanian, and in English. */
const FIRST_LINES = [
  'Am venit de-aproape, am venit de departe,',
  'We came from near, we came from far,',
] as const;

/** A link the first test gives the camp song, which has none in the seed. */
const SONG_LINK = 'https://example.org/resources/our-camp-song';

const LIST = '/materials';
/** The address of before, where the copies a device keeps stand. */
const BEFORE = '/portal/resources';
const CLIENT = { levels: 252, setlist: 253, offline: 254 } as const;

interface Place {
  resource: string;
  position: number;
}

let placesBefore: Place[] = [];

function places(): Promise<Place[]> {
  return withHomeAdmin(async (client) => {
    const { rows } = await client.query<Place>(
      `select resource_id::text as resource, position from season_setlist
        where season_id = $1 order by position`,
      [HOME_SEASON.id],
    );
    return rows;
  });
}

async function asAna(page: Page, request: APIRequestContext, path: string): Promise<void> {
  await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, [
    { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
  ]);
  await signIn(page, ANA, path);
}

test.describe('the resources of the portal', { tag: HOME_TAG }, () => {
  test.beforeAll(async () => {
    await setFeaturedState(HOME_SEASON.state);
    placesBefore = await places();
  });

  test.beforeEach(async ({ request }) => {
    await endProviderSessions(request);
  });

  test.afterEach(async ({ request }) => {
    await withHomeAdmin(async (client) => {
      await client.query('begin');
      try {
        await client.query('delete from resource_item where resource_id = $1 and url = $2', [
          CAMP_SONG.id,
          SONG_LINK,
        ]);
        await client.query('delete from season_setlist where season_id = $1', [HOME_SEASON.id]);
        for (const place of placesBefore) {
          await client.query(
            'insert into season_setlist (season_id, resource_id, position) values ($1, $2, $3)',
            [HOME_SEASON.id, place.resource, place.position],
          );
        }
        await client.query('commit');
      } catch (error) {
        await client.query('rollback').catch(() => undefined);
        throw error;
      }
    });
    await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, []);
    await endProviderSessions(request);
  });

  test('a resource for leaders is neither listed nor opened to a missionary, nor told to the public', async ({
    page,
    browser,
    request,
  }) => {
    await withHomeAdmin((client) =>
      client.query(`insert into resource_item (resource_id, locale, url) values ($1, 'en', $2)`, [
        CAMP_SONG.id,
        SONG_LINK,
      ]),
    );
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.levels));
    await signIn(page, NADIA, `${LIST}?lang=en`);
    const main = page.getByRole('main');
    await expect(main.getByRole('link', { name: CAMP_SONG.title })).toBeVisible();
    await expect(main).not.toContainText(BRIEF.title);
    // The address of before leads on.
    await page.goto(`${APP_ORIGIN}${BEFORE}?lang=en`);
    await expect(page).toHaveURL((url) => url.pathname === LIST);

    const answer = await page.goto(`${APP_ORIGIN}${LIST}/${BRIEF.id}?lang=en`);
    expect(answer?.status()).toBe(404);
    await expect(main).toContainText(en['resources.portal.missingText']);
    await expect(page.locator('html')).not.toContainText(BRIEF.title);
    // Nor by the address of the copy a device would keep.
    const copy = await page.goto(`${APP_ORIGIN}${BEFORE}/${BRIEF.id}/offline`);
    expect(copy?.status()).toBe(404);

    const office = await browser.newContext({ extraHTTPHeaders: clientHeaders(CLIENT.levels) });
    const leader = await office.newPage();
    await asAna(leader, request, `${LIST}?lang=en`);
    // By its whole name: the row has a link more for each language it misses.
    await leader.getByRole('main').getByRole('link', { name: BRIEF.title, exact: true }).click();
    await expect(leader.getByRole('heading', { level: 1 })).toHaveText(BRIEF.title);
    await expect(leader.getByRole('main')).toContainText(en['resources.level.leaders']);
    await office.close();

    // The materials of the public site hold the song everyone may read, and name neither of the other two, each
    // with a link it would show for a resource of that level.
    await page.goto(`${WEB_HOME_ORIGIN}/rules?kind=all&lang=en`);
    await expect(main).toContainText(MORNING_SONG.title);
    await expect(main).not.toContainText(CAMP_SONG.title);
    await expect(main).not.toContainText(BRIEF.title);
  });

  test('a song moved by the office stands in its new place in the set list people read', async ({
    page,
    browser,
    request,
  }) => {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.setlist));
    await signIn(page, NADIA, `${LIST}?lang=en`);
    const songs = page.getByRole('list', { name: en['materials.songs'], exact: true });
    await expect(songs.getByRole('listitem')).toHaveCount(2);
    await expect(songs.getByRole('listitem').first()).toContainText(MORNING_SONG.title);
    expect(await a11yViolations(page)).toEqual([]);

    const office = await browser.newContext({ extraHTTPHeaders: clientHeaders(CLIENT.setlist) });
    const staff = await office.newPage();
    await asAna(staff, request, `${LIST}?season=${HOME_SEASON.id}&lang=en`);
    // The handle of the row opens the move in words (components/resource-editor/SongRow.astro).
    const row = staff.locator('li.ma-song', { hasText: MORNING_SONG.title });
    await row.locator('.pk-grip').click();
    await submit(
      staff,
      row.getByRole('button', { name: en['resources.admin.button.down'], exact: true }),
    );
    await expect(staff.locator('li.ma-song').last()).toContainText(MORNING_SONG.title);
    await office.close();

    await page.reload();
    await expect(songs.getByRole('listitem').first()).toContainText(CAMP_SONG.title);
    await expect(songs.getByRole('listitem').last()).toContainText(MORNING_SONG.title);
  });

  test('a marked song is kept from the first page, read and searched without a connection, names nobody, and is gone after the sign-out', async ({
    page,
    context,
  }) => {
    await context.setExtraHTTPHeaders(clientHeaders(CLIENT.offline));
    await signInToToday(page, NADIA);
    const held = (path: string): Promise<boolean> =>
      page.evaluate(
        async (kept) => (await caches.match(kept, { ignoreSearch: true })) !== undefined,
        path,
      );
    // Today alone was opened: nobody has to have been in Materials with a signal.
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await expect
      .poll(() => held(`${BEFORE}/${CAMP_SONG.id}/offline`), { timeout: 30_000 })
      .toBe(true);
    expect(await held(`${BEFORE}/${MORNING_SONG.id}/offline`)).toBe(false);

    // The page counts what the device holds, and says of the other song that it needs a connection.
    await page.goto(`${APP_ORIGIN}${LIST}?lang=en`);
    const main = page.getByRole('main');
    const line = page.locator('[data-saved-words]');
    // The spaces of the count do not break, so any space is taken.
    await expect(line).toHaveText(/^Saved on this (phone|computer): (\d+)\sof\s\2$/, {
      timeout: 30_000,
    });
    await expect(page.locator('[data-saved-rest]')).toBeHidden();
    const rowOf = (title: string) => main.getByRole('listitem').filter({ hasText: title });
    await expect(rowOf(MORNING_SONG.title)).toContainText(en['resources.offline.online']);
    await expect(rowOf(CAMP_SONG.title).locator('.rd-state')).toBeHidden();
    expect(await a11yViolations(page)).toEqual([]);

    await context.setOffline(true);
    // The addresses the person uses, which the device answers with its copies.
    await page.goto(`${APP_ORIGIN}${LIST}`);
    await expect(rowOf(CAMP_SONG.own)).toBeVisible();
    await expect(main).not.toContainText(MORNING_SONG.own);
    expect(await a11yViolations(page)).toEqual([]);
    await main.getByRole('searchbox').fill('zebra');
    await expect(rowOf(CAMP_SONG.own)).toBeHidden();
    await main.getByRole('searchbox').press('Enter');
    await expect(page).toHaveURL((url) => url.searchParams.get('q') === 'zebra');
    await expect(rowOf(CAMP_SONG.own)).toBeHidden();
    await page.locator('[data-none] a').click();
    await rowOf(CAMP_SONG.own).getByRole('link').click();
    await expect(page).toHaveURL((url) => url.pathname === `${LIST}/${CAMP_SONG.id}`);
    const body = page.locator('body');
    await expect(body).toContainText(FIRST_LINES[0]);
    await expect(page.locator('html')).not.toContainText(NADIA.username);
    await expect(page.locator('html')).not.toContainText('Nadia');
    // A song that is not marked is not there, and the page says that the device is offline.
    await page.goto(`${APP_ORIGIN}${LIST}/${MORNING_SONG.id}`);
    const offline = [en, ro, es].map((words) => words['portal.offline.title']);
    await expect
      .poll(() => page.getByRole('heading', { level: 1 }).innerText())
      .toMatch(new RegExp(`^(${offline.join('|')})$`));
    await expect(body).not.toContainText(MORNING_SONG.own);

    await context.setOffline(false);
    // The sign-out is on the page the person's picture opens, from every page.
    await page.goto(`${APP_ORIGIN}/?lang=en`);
    await page.locator('a.sh-me').filter({ visible: true }).click();
    await page.getByRole('button', { name: en['account.signOut'], exact: true }).click();
    // The provider ends its session and sends the browser back to the card of the door.
    await expect(page.getByRole('link', { name: en['door.continue'], exact: true })).toBeVisible();
    await expect(page).toHaveURL((url) => url.origin === APP_ORIGIN && url.pathname === '/');
    expect(await held(`${BEFORE}/${CAMP_SONG.id}/offline`)).toBe(false);

    await context.setOffline(true);
    await page.goto(`${APP_ORIGIN}${LIST}/${CAMP_SONG.id}`);
    await expect(body).not.toBeEmpty();
    for (const line of FIRST_LINES) await expect(body).not.toContainText(line);
    await context.setOffline(false);
  });

  test('a title of one long word is no wider than a narrow phone, also with the text at twice its size', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await signInToToday(page, NADIA);
    await page.goto(`${APP_ORIGIN}${LIST}/${CAMP_SONG.id}?lang=ro`);
    for (const size of ['100%', '200%']) {
      const width = await page.evaluate((text) => {
        document.documentElement.style.fontSize = text;
        const title = document.querySelector('h1');
        if (title !== null) title.textContent = 'Responsabilitățile taberei';
        return document.documentElement.scrollWidth;
      }, size);
      expect(width, size).toBeLessThanOrEqual(320);
    }
  });

  test('somebody who waits has no menu on a phone, and their picture leads to their settings', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signInToToday(page, ELENA, '?lang=en');
    const picture = page.locator('a.sh-me');
    for (const path of ['/', `/trip/${HOME_SEASON.slug}`]) {
      await page.goto(`${APP_ORIGIN}${path}?lang=en`);
      await expect(page.locator('.sh-dock'), path).toHaveCount(0);
      await expect(page.locator('.pn-side'), path).toHaveCount(0);
      expect(await a11yViolations(page), path).toEqual([]);
      await picture.click();
      await expect(page, path).toHaveURL((url) => url.pathname === '/me');
      expect(await a11yViolations(page), '/me').toEqual([]);
    }
    await expect(
      page.getByRole('button', { name: en['account.signOut'], exact: true }),
    ).toBeVisible();
    // What they were told is a row of its section, since they have no Messages in a menu; the row leads on to the address
    // "For me" has for them, and the way back leads to their one page.
    await page.locator('summary').filter({ hasText: en['notifications.title'] }).click();
    await page.getByRole('link', { name: en['you.tell.list'], exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === '/messages');
    await page.locator('.pn-back').click();
    await expect(page).toHaveURL((url) => url.pathname === '/me');
    await page.locator('.pn-back').click();
    await expect(page).toHaveURL((url) => url.pathname === '/');
  });
});
