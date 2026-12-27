import type { APIRequestContext, Locator, Page } from '@playwright/test';

import { en } from '../../../packages/i18n/src/messages/en.ts';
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
} from '../support/servers.ts';
import { endProviderSessions, signIn, submit, typeInto } from '../support/staff-browser.ts';

// docs/slices/P2-04.md, as the people meet it: travel that ends before it starts is refused with what was typed
// kept and nothing stored, and once saved it is what the staff read by the day; a form opened before the
// mission and sent after its start changes nothing (choice 3); a contribution the Treasurer marks paid in Money and
// takes back is what the person reads, with the amount staff set kept (choice 4); the T-shirt order counts the
// accepted and names nobody (choice 7).
//
// Tagged `@home`: the tests write the home database. Nadia, accepted in the seed with travel and a contribution
// of 500 RON, is the person; her two rows and the season's state are put back after each test.

function account(id: string): FakeAccount {
  const found = FAKE_IDP.users.find((user) => user.id === id);
  if (found === undefined) throw new Error(`No stand-in account ${id}`);
  return found;
}

const NADIA = account('user-nadia');
/** The staff: the System Admin of the seed, and its Treasurer. Both roles ask for a second factor. */
const ANA = account('user-ana');
const TEO = account('user-teo');

/** Nadia's application for the featured season (packages/db/src/seed/teams.ts). */
const APPLICATION = '5eed0203-0009-4000-8000-000000000001';
const FORM = `/travel/${HOME_SEASON.slug}`;
/** Where the person reads what they gave (docs/slices/P1-22.md, 3.12). */
const TRIP = `/trip/${HOME_SEASON.slug}`;
const TSHIRTS = `/admin/seasons/${HOME_SEASON.id}/tshirts`;

const CLIENT = { travel: 244, closed: 245, contribution: 246, shirts: 247 } as const;

const TABLES = ['travel_details', 'contribution'] as const;
type Table = (typeof TABLES)[number];
type Stored = Record<string, unknown>;

const before = new Map<Table, Stored>();

/** Nadia's row of `table`, every column of it. */
async function stored(table: Table): Promise<Stored> {
  return withHomeAdmin(async (client) => {
    const { rows } = await client.query<{ row: Stored }>(
      `select to_jsonb(t) as row from ${table} t where t.application_id = $1`,
      [APPLICATION],
    );
    const [found] = rows;
    if (found === undefined) throw new Error(`The seed gives Nadia no row of ${table}`);
    return found.row;
  });
}

/** Writes Nadia's row of `table` with the columns of `row`, in place of the one there. */
async function write(table: Table, row: Stored): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query('begin');
    try {
      await client.query(`delete from ${table} where application_id = $1`, [APPLICATION]);
      await client.query(
        `insert into ${table} select * from jsonb_populate_record(null::${table}, $1::jsonb)`,
        [JSON.stringify(row)],
      );
      await client.query('commit');
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    }
  });
}

/** Signs in one of the staff with an authenticator enrolled an hour before. */
async function asStaff(
  page: Page,
  request: APIRequestContext,
  who: FakeAccount,
  path: string,
): Promise<void> {
  await setFactorEntries(request, FACTORS_ORIGIN, who.id, [
    { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
  ]);
  await signIn(page, who, path);
}

/** Chooses another day than the ones offered for leaving, and gives it. */
async function leavesOn(page: Page, day: string): Promise<void> {
  const leaving = page.getByRole('group', { name: en['trip.field.departureOn'], exact: true });
  await leaving.getByRole('radio', { name: en['trip.form.anotherDay'], exact: true }).check();
  const field = page.locator('#travel-departureOn');
  await field.fill(day);
  await expect(field).toHaveValue(day);
}

/** Nadia's row among the contributions. */
function contributionRow(page: Page): Locator {
  return page.locator(`#co-${APPLICATION}`);
}

test.describe('travel, contributions and the T-shirt order', { tag: HOME_TAG }, () => {
  test.beforeAll(async () => {
    await setFeaturedState(HOME_SEASON.state);
    for (const table of TABLES) before.set(table, await stored(table));
  });

  test.beforeEach(async ({ request }) => {
    await endProviderSessions(request);
  });

  test.afterEach(async ({ request }) => {
    // The season first: a season in mission takes no travel.
    await setFeaturedState(HOME_SEASON.state);
    for (const [table, row] of before) await write(table, row);
    await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, []);
    await setFactorEntries(request, FACTORS_ORIGIN, TEO.id, []);
    await endProviderSessions(request);
  });

  test('travel that ends before it starts is refused with nothing lost, and once saved the staff read it', async ({
    page,
    browser,
    request,
  }) => {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.travel));
    await signIn(page, NADIA, `${FORM}?lang=en`);
    const save = page.getByRole('button', { name: en['trip.form.save'], exact: true });
    const place = 'Example Coach Station, gate 4';

    await typeInto(page, page.locator('#travel-arrivalPlace'), place);
    await leavesOn(page, '2027-07-20');
    const refused = await submit(page, save);

    expect(refused.status()).toBe(422);
    await expect(page.locator('#travel-departureOn-fault')).toHaveText(
      en['trip.fault.departureOn'],
    );
    await expect(page.locator('#travel-arrivalPlace')).toHaveValue(place);
    await expect(page.locator('#travel-departureOn')).toHaveValue('2027-07-20');
    expect(await stored('travel_details')).toEqual(before.get('travel_details'));
    expect(await a11yViolations(page)).toEqual([]);

    await leavesOn(page, '2027-08-16');
    await submit(page, save);
    await expect(page).toHaveURL((url) => url.pathname === TRIP && url.hash === '#travel');
    await expect(page.getByRole('status')).toContainText(en['trip.done.travel']);
    await expect(page.getByRole('main')).toContainText(place);

    // The one who meets people at the station finds her under the day she leaves.
    const office = await browser.newContext({ extraHTTPHeaders: clientHeaders(CLIENT.travel) });
    const list = await office.newPage();
    await asStaff(
      list,
      request,
      ANA,
      `/people/arrivals?season=${HOME_SEASON.id}&view=departures&lang=en`,
    );
    const leaving = (day: string): Locator => list.locator('details').filter({ hasText: day });
    await expect(leaving('Monday 16 August')).toContainText('Nadia Example');
    await expect(leaving('Friday 13 August')).toHaveCount(1);
    await expect(leaving('Friday 13 August')).not.toContainText('Nadia Example');
    await office.close();
  });

  test('a form opened before the mission and sent after its start changes nothing', async ({
    page,
  }) => {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.closed));
    await signIn(page, NADIA, `${FORM}?lang=en`);
    const save = page.getByRole('button', { name: en['trip.form.save'], exact: true });
    await typeInto(page, page.locator('#travel-arrivalPlace'), 'Example Harbour');

    await setFeaturedState('in_mission');
    const refused = await submit(page, save);

    expect(refused.status()).toBe(409);
    await expect(page.getByRole('alert')).toContainText(en['trip.refused.closed']);
    await expect(save).toHaveCount(0);
    expect(await stored('travel_details')).toEqual(before.get('travel_details'));

    // What was sent in time is still there to read, with no way to change it.
    // The address the travel had before My trip was one page leads to its part there.
    await page.goto(`${APP_ORIGIN}/travel?lang=en`);
    await expect(page).toHaveURL(`${APP_ORIGIN}${TRIP}?lang=en#travel`);
    const main = page.getByRole('main');
    await expect(main).toContainText('Example Village North');
    await expect(main).toContainText(en['trip.own.closedHint']);
    await expect(
      main.getByRole('link', { name: en['portal.trip.changeTravel'], exact: true }),
    ).toHaveCount(0);
  });

  test('a contribution marked paid and taken back is what the person reads, its amount kept', async ({
    page,
    browser,
    request,
  }) => {
    // An amount staff agreed with her, which is no region's cost.
    await write('contribution', {
      ...before.get('contribution'),
      state: 'pending',
      amount_minor: 42_000,
      currency: 'RON',
    });
    const home = await browser.newContext({
      extraHTTPHeaders: clientHeaders(CLIENT.contribution),
    });
    const hers = await home.newPage();
    await signIn(hers, NADIA, `${TRIP}?lang=en`);
    // One that is asked for stands under "Getting ready", with how it is given; one that was given is a part of its own.
    const own = hers.locator('#contribution');
    await expect(own).toContainText('420');
    await expect(own).toContainText(en['trip.own.contributionHint']);
    await expect(own).not.toContainText(en['trip.state.paid']);

    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.contribution));
    await asStaff(page, request, TEO, '/money/contributions?lang=en');
    const row = contributionRow(page);
    await expect(row).toContainText('420 RON');
    await submit(
      page,
      row.getByRole('button', { name: en['trip.contribution.markPaid'], exact: true }),
    );
    // She stands under another chip now; the line over the list says it, with the way back.
    await expect(row).toHaveCount(0);
    await expect(page.getByRole('main')).toContainText('is marked paid, 420 RON.');
    await hers.reload();
    // The closed row has the words everybody has who owes nothing; that it was paid, and how much, opens with a press
    // (docs/slices/P1-24.md, 2.3, rule 10).
    const given = own.locator('summary');
    await expect(given).toHaveText(en['portal.today.have.given']);
    await expect(own.getByText(en['trip.state.paid'])).toBeHidden();
    await given.click();
    await expect(own.getByText(en['trip.state.paid'])).toBeVisible();
    await expect(own.getByText(en['trip.state.paid'])).toContainText('420');

    // Pressed on the wrong person: the line takes it back.
    await submit(
      page,
      page.getByRole('main').getByRole('button', { name: en['panel.undo'], exact: true }),
    );
    await expect(row).toBeVisible();
    await hers.reload();
    await expect(own).toContainText(en['trip.own.contributionHint']);
    await expect(own).not.toContainText(en['trip.state.paid']);
    await expect(own).toContainText('420');

    // The amount agreed anew.
    await row.getByRole('link').click();
    const sheet = page.getByRole('dialog');
    await typeInto(page, page.locator('#contribution-amount'), '350');
    await submit(
      page,
      sheet.getByRole('button', { name: en['trip.contribution.save'], exact: true }),
    );
    await expect(row).toContainText('350 RON');
    await hers.reload();
    await expect(own).toContainText('350');
    await expect(own).not.toContainText('420');
    expect(await stored('contribution')).toMatchObject({
      state: 'pending',
      amount_minor: 35_000,
      currency: 'RON',
    });
    await home.close();
  });

  test('the T-shirt order counts the accepted, the same in the page and the file, and names nobody', async ({
    page,
    request,
  }) => {
    const { accepted, names } = await withHomeAdmin(async (client) => {
      const count = await client.query<{ accepted: number }>(
        `select count(*)::integer as accepted from application
          where season_id = $1 and status = 'accepted'`,
        [HOME_SEASON.id],
      );
      const people = await client.query<{ name: string }>(
        `select p.given_name as name from application a join person p on p.id = a.person_id
          where a.season_id = $1 and a.status = 'accepted'`,
        [HOME_SEASON.id],
      );
      return {
        accepted: count.rows[0]?.accepted ?? 0,
        names: people.rows.map((person) => person.name),
      };
    });
    expect(accepted).toBeGreaterThan(0);

    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.shirts));
    await asStaff(page, request, ANA, '/teams?lang=en');
    await page.goto(`${APP_ORIGIN}${TSHIRTS}?lang=en`);
    // The address leads on to the teams, over which the order stands as a sheet (docs/slices/P1-23.md, section 4).
    await expect(page).toHaveURL(
      (url) => url.pathname === '/teams' && url.searchParams.get('export') === 'tshirts',
    );
    const sheet = page.locator('#tm-shirts');
    const adults = sheet
      .locator('table')
      .first()
      .getByRole('row')
      .filter({
        has: page.getByRole('rowheader', { name: en['trip.tshirts.total'], exact: true }),
      });
    await expect(adults.getByRole('cell').last()).toHaveText(String(accepted));

    const link = page.locator(`a[href*="${TSHIRTS}/file"][href*="format=csv"]`);
    const href = await link.getAttribute('href');
    const file = await page.context().request.get(new URL(href ?? '', APP_ORIGIN).href);
    expect(file.status()).toBe(200);
    const text = await file.text();
    const rows = text
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((line) => line.split(','));
    const total = rows.find((cells) => cells[0] === en['trip.tshirts.total']);
    expect(total?.at(-1)).toBe(String(accepted));
    // The text as it is drawn: a search by text joins the words of neighbours, and "order" beside "Adults" held a name.
    const drawn = await sheet.innerText();
    for (const name of [...names, 'Example']) {
      expect(text).not.toContain(name);
      expect(drawn).not.toContain(name);
    }
  });
});
