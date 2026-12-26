import type { Page } from '@playwright/test';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { a11yViolations } from '../support/a11y.ts';
import { expect, test } from '../support/fixtures.ts';
import { HOME_SEASON, setFeaturedState, withHomeAdmin } from '../support/home-fixture.ts';
import {
  APP_ORIGIN,
  clientHeaders,
  type FakeAccount,
  FAKE_IDP,
  HOME_TAG,
} from '../support/servers.ts';
import { endProviderSessions, signIn, submit } from '../support/staff-browser.ts';

// docs/slices/P1-24.md, section 3, as somebody who goes meets it: before the hour the page of the team says how long it
// is and nothing of a team; once the hour has come the sun is drawn up by the button without a script, by the arrow
// keys, or by hand, and only the answer to that post holds the village; the morning ends at a key, plays again when
// asked, and stands still for whoever asked for less motion. A press sent after the session has ended leads to the
// sign-in.
//
// Tagged `@home`: the tests write the home database. Nadia, of the north team of the seed, is the person. The opening of
// her season and the marks of its teams are put back after each test.

const found = FAKE_IDP.users.find((user) => user.id === 'user-nadia');
if (found === undefined)
  throw new Error('The stand-in provider has no account of somebody in a team');
const NADIA: FakeAccount = found;
const TEAM = '5eed0203-0021-4000-8000-000000000001';
const PATH = '/portal/team?lang=en';
const CLIENT = { closed: 61, button: 62, keys: 63, hand: 64, still: 65, ended: 68 } as const;

type Row = Record<string, unknown>;
let marks: Row[] = [];
let openings: Row[] = [];
/** What nobody may read before the press: the village, the team, and who else is in it. */
let secrets: string[] = [];

/** The season's opening `set`, each value as SQL, with nobody's team opened. */
async function opening(set: Readonly<Record<string, string>>): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query('begin');
    await client.query(
      `update team_member set opened_at = null, opened_how = null, notified_at = null where season_id = $1`,
      [HOME_SEASON.id],
    );
    await client.query('delete from team_opening where season_id = $1', [HOME_SEASON.id]);
    await client.query(
      `insert into team_opening (season_id, ${Object.keys(set).join(', ')})
       values ($1, ${Object.values(set).join(', ')})`,
      [HOME_SEASON.id],
    );
    await client.query(
      'select team_roles_sync(person_id, season_id) from team_member where season_id = $1',
      [HOME_SEASON.id],
    );
    await client.query('commit');
  });
}

const AHEAD = {
  way: `'hour'`,
  opens_at: `now() + interval '19 hours 30 minutes'`,
  countdown: 'true',
};
const CAME = { way: `'now'`, opens_at: `now() - interval '1 minute'`, version: '1' };

async function putBack(): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query('begin');
    await client.query('delete from team_opening where season_id = $1', [HOME_SEASON.id]);
    await client.query(
      'insert into team_opening select * from jsonb_populate_recordset(null::team_opening, $1::jsonb)',
      [JSON.stringify(openings)],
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
    await client.query('commit');
  });
}

/** The answers of the service the browser has read so far, bodies and headers, by their method. */
function answersOf(page: Page): { method: string; url: string; text: Promise<string> }[] {
  const answers: { method: string; url: string; text: Promise<string> }[] = [];
  page.on('response', (response) => {
    if (new URL(response.url()).origin !== APP_ORIGIN) return;
    answers.push({
      method: response.request().method(),
      url: response.url(),
      text: response
        .text()
        .then((body) => `${JSON.stringify(response.headers())}\n${body}`)
        // A redirect has no body to read.
        .catch(() => JSON.stringify(response.headers())),
    });
  });
  return answers;
}

const sun = (page: Page) => page.getByRole('slider', { name: en['reveal.sun'], exact: true });
const village = (page: Page) => page.getByRole('heading', { level: 1, name: secrets[0] ?? '' });

test.describe('the team is a secret until it is opened', { tag: HOME_TAG }, () => {
  test.beforeAll(async () => {
    await setFeaturedState(HOME_SEASON.state);
    await withHomeAdmin(async (client) => {
      const rows = async (text: string, values: unknown[]): Promise<Row[]> =>
        (await client.query<{ row: Row }>(text, values)).rows.map(({ row }) => row);
      marks = await rows('select to_jsonb(m) as row from team_member m where m.season_id = $1', [
        HOME_SEASON.id,
      ]);
      openings = await rows(
        'select to_jsonb(o) as row from team_opening o where o.season_id = $1',
        [HOME_SEASON.id],
      );
      const names = await client.query<{ name: string }>(
        `select l.name from team t join location l on l.id = t.location_id where t.id = $1
         union all
         select p.given_name || ' ' || p.family_name from team_member m join person p on p.id = m.person_id
          where m.team_id = $1 and p.account_sub is distinct from $2`,
        [TEAM, NADIA.id],
      );
      secrets = [...names.rows.map(({ name }) => name), TEAM];
      expect(secrets.length).toBeGreaterThan(3);
    });
  });

  test.beforeEach(async ({ request }) => {
    await endProviderSessions(request);
  });

  test.afterEach(async ({ request }) => {
    await putBack();
    await endProviderSessions(request);
  });

  test('before the hour: how long it is, and nothing of a team in anything the page loads', async ({
    page,
  }) => {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.closed));
    await opening(AHEAD);
    const answers = answersOf(page);
    await signIn(page, NADIA, PATH);
    const main = page.getByRole('main');
    await expect(main).toContainText(en['reveal.secret']);
    await expect(page.locator('[data-rv-clock] b')).toHaveText('19');
    // The place in the menu is there all the same.
    await expect(
      page.getByRole('link', { name: en['portal.tab.team'], exact: true }).first(),
    ).toBeVisible();
    expect(await a11yViolations(page)).toEqual([]);
    for (const { url, text } of answers) {
      const said = await text;
      for (const secret of secrets) expect(said, `${url}: ${secret}`).not.toContain(secret);
    }
  });

  test.describe('without a script', () => {
    test.use({ javaScriptEnabled: false });

    test('one press of the button opens it, and a reload shows the team', async ({ page }) => {
      await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.button));
      await opening(CAME);
      await signIn(page, NADIA, PATH);
      await expect(sun(page)).toBeHidden();
      await submit(page, page.getByRole('button', { name: en['reveal.open'], exact: true }));
      await expect(page).toHaveURL((url) => url.searchParams.get('see') === 'sunrise');
      await expect(village(page)).toBeAttached();
      await page.goto(`${APP_ORIGIN}${PATH}`);
      await expect(village(page)).toBeVisible();
      await expect(page.getByRole('link', { name: en['reveal.again'], exact: true })).toBeVisible();
    });
  });

  test('the arrow keys draw the sun up; what comes back holds the village, and nothing before it did', async ({
    page,
  }) => {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.keys));
    await opening(CAME);
    const answers = answersOf(page);
    await signIn(page, NADIA, PATH);
    await expect(page.getByRole('main')).toContainText(en['reveal.byHand']);
    expect(await a11yViolations(page)).toEqual([]);
    const before = answers.length;
    for (const { url, text } of answers.slice(0, before)) {
      const said = await text;
      for (const secret of secrets) expect(said, `${url}: ${secret}`).not.toContain(secret);
    }
    await sun(page).focus();
    for (let step = 0; step < 10; step += 1) await page.keyboard.press('ArrowUp');
    await expect(village(page)).toBeFocused();
    expect(answers.slice(before).some(({ method }) => method === 'POST')).toBe(true);
    // A key ends the morning: the way on is there at once, and the address is that of the team's page.
    await page.keyboard.press('Escape');
    await expect(page.locator('.rv--plays')).toHaveCount(0);
    await expect(page).toHaveURL((url) => !url.searchParams.has('see'));
    await page.getByRole('link', { name: en['reveal.meet'], exact: true }).click();
    await expect(page.getByRole('link', { name: en['reveal.again'], exact: true })).toBeVisible();
    expect(await a11yViolations(page)).toEqual([]);

    // A name of several lines pushes the houses down with the page: no letter over a roof, no band under the hills.
    const scene = await page.evaluate(() => {
      const edge = (selector: string) => {
        const part = document.querySelector(selector);
        if (part === null) throw new Error(`${selector} is not drawn`);
        return part.getBoundingClientRect();
      };
      const name = document.querySelector('.pn-title');
      if (name === null) throw new Error('The page has no heading');
      const short = name.textContent;
      name.textContent = 'Example '.repeat(40);
      const drawn = {
        letters: edge('.rv-line-of').bottom,
        houses: edge('.rv--hero .rv-item').top,
        hills: edge('.rv--hero').bottom,
        paper: edge('.rv-paper').top,
      };
      name.textContent = short;
      return drawn;
    });
    expect(scene.houses).toBeGreaterThan(scene.letters);
    expect(scene.hills).toBeGreaterThan(scene.paper);

    // The morning again: over the page, asking nothing of the server, and gone at Escape.
    const asked = answers.length;
    await page.getByRole('link', { name: en['reveal.again'], exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('dialog').locator('script')).toHaveCount(0);
    expect(answers.length).toBe(asked);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('drawn up by hand: let go too early the sun sinks back, and at the ring the team opens', async ({
    page,
  }) => {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.hand));
    await opening(CAME);
    await signIn(page, NADIA, PATH);
    const middle = async (selector: string): Promise<{ x: number; y: number }> => {
      const box = await page.locator(selector).boundingBox();
      if (box === null) throw new Error(`${selector} is not drawn`);
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const from = await middle('.rv-sun');
    const to = await middle('.rv-goal');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, (from.y + to.y) / 2, { steps: 5 });
    await expect(page.getByRole('main')).toContainText(en['reveal.higher']);
    await page.mouse.up();
    await expect.poll(async () => (await middle('.rv-sun')).y).toBeGreaterThan(from.y - 2);
    await expect(village(page)).toHaveCount(0);

    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await expect(village(page)).toBeFocused();
  });

  test('a session that ended while the page stood open: the press leads to the sign-in', async ({
    page,
  }) => {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.ended));
    await opening(CAME);
    await signIn(page, NADIA, PATH);
    await page.context().clearCookies();
    await page.getByRole('button', { name: en['reveal.open'], exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname !== '/portal/team');
    await expect(village(page)).toHaveCount(0);
  });

  test.describe('for whoever asked for less motion', () => {
    test.use({ contextOptions: { reducedMotion: 'reduce' } });

    test('one picture and then the other, with nothing that moves', async ({ page }) => {
      await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.still));
      await opening(CAME);
      await signIn(page, NADIA, PATH);
      await page.getByRole('button', { name: en['reveal.open'], exact: true }).click();
      await expect(village(page)).toBeFocused();
      const moving = await page.evaluate(
        () =>
          document
            .getAnimations()
            .filter((each) => (each.effect?.getComputedTiming().endTime ?? 0) !== 0).length,
      );
      expect(moving).toBe(0);
      await expect(page.getByRole('link', { name: en['reveal.meet'], exact: true })).toBeVisible();
    });
  });
});
