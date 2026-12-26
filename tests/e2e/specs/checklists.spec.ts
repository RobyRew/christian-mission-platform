import type { Page } from '@playwright/test';

import type { Block } from '@platform/content/blocks';
import { currentRevision } from '@platform/content/store';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { a11yViolations } from '../support/a11y.ts';
import { expect, test } from '../support/fixtures.ts';
import { HOME_SEASON, withHomeAdmin } from '../support/home-fixture.ts';
import { publishContent } from '../support/pages-fixture.ts';
import {
  APP_ORIGIN,
  clientHeaders,
  type FakeAccount,
  FAKE_IDP,
  HOME_TAG,
} from '../support/servers.ts';
import { endProviderSessions, signIn, signInToToday, submit } from '../support/staff-browser.ts';

// docs/slices/P2-06.md and docs/slices/P3-06.md, as a person meets them: the rules are said to be read once
// for each version, and never for a version published after the page was opened (the table; choice 3); the
// button of an item names the state it sets, so the same press from two open pages leaves the item ticked
// (choice 8); and an item ticked without a connection is ticked in the copy of My trip the device keeps, where it says that
// it waits, and is stored when the connection returns (docs/slices/P1-22.md, 3.12). Elena waits for an answer and goes with
// no season yet, so she has what to bring and the rules under /checklists; Nadia goes, and has them in My trip.
//
// Tagged `@home`: the tests write the home database. Elena, an applicant of the seed, has not read the rules
// and has two ticks; Nadia, a team leader, has the four of the packing list. After each test the ticks of both
// are the seed's again, Elena's readings and the versions of the rules published here are taken away, and so is
// what Nadia's device sent.

function account(id: string): FakeAccount {
  const found = FAKE_IDP.users.find((user) => user.id === id);
  if (found === undefined) throw new Error(`No stand-in account ${id}`);
  return found;
}

/** The two people, each with the id the seed gives their person (packages/db/src/seed/checklists.ts). */
const ELENA = { account: account('user-elena'), id: '5eed0001-0000-4000-8000-000000000008' };
const NADIA = { account: account('user-nadia'), id: '5eed0203-0001-4000-8000-000000000001' };

/** What to bring and the rules of whoever goes with no season; whoever goes is led from here to My trip. */
const LISTS = '/checklists';
/** What the confirmation of the rules posts to: opened, it leads to them. */
const RULES = '/checklists/rules';
/** The page of the lists with the season chosen. */
const LIST = `${LISTS}?season=${HOME_SEASON.id}`;
/** What a tick posts to: opened, it leads to the list, and it names the copy of My trip a device keeps. */
const KEPT = `/checklists/${HOME_SEASON.id}`;
const TRIP = `/trip/${HOME_SEASON.slug}`;
/** Items of the seeded rules: shoes to pack, which Elena has not ticked, and what to wear, nor has Nadia. */
const SHOES = 'iseedbr0002';
const CLOTHES = {
  key: 'iseednt0001',
  text: 'Clothes you can play in, covering shoulders and knees.',
};

const CLIENT = { rules: 241, twice: 242, offline: 243 } as const;

interface Tick {
  person: string;
  season: string;
  item: string;
  at: Date;
}

let ticksBefore: Tick[] = [];
let revisionBefore = 0;
let blocksBefore: readonly Block[] = [];

/** The ticks of the two people, as the table holds them. */
function ticks(): Promise<Tick[]> {
  return withHomeAdmin(async (client) => {
    const { rows } = await client.query<Tick>(
      `select person_id::text as person, season_id::text as season, item_key as item, checked_at as at
         from checklist_state where person_id = any($1::uuid[]) order by 1, 2, 3`,
      [[ELENA.id, NADIA.id]],
    );
    return rows;
  });
}

async function ticked(person: string, item: string): Promise<boolean> {
  return (await ticks()).some(
    (tick) => tick.person === person && tick.season === HOME_SEASON.id && tick.item === item,
  );
}

/** The versions of the rules Elena said she read, by their number, in the order she said so. */
function readings(): Promise<number[]> {
  return withHomeAdmin(async (client) => {
    const { rows } = await client.query<{ number: number }>(
      `select r.number from rules_ack k join page_revision r on r.id = k.revision_id
        where k.person_id = $1 order by k.acknowledged_at`,
      [ELENA.id],
    );
    return rows.map((row) => row.number);
  });
}

/** Publishes the rules as the seed has them with one more line, `line`; gives the number of the version. */
async function publishRules(line: string): Promise<number> {
  await publishContent('rules', [
    ...blocksBefore,
    { key: 'be2erules01', type: 'rich_text', body: { en: line } },
  ]);
  const now = await withHomeAdmin((client) => currentRevision(client, 'rules'));
  if (now === null) throw new Error('The rules are not published');
  return now.number;
}

/**
 * Puts back what the tests changed, in one transaction. The guards of these tables refuse to remove a reading,
 * a published version and a sent write: each is off for its own statement and on again, `always`, as the
 * migrations leave it.
 */
async function putBack(): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query('begin');
    try {
      await client.query('delete from checklist_state where person_id = any($1::uuid[])', [
        [ELENA.id, NADIA.id],
      ]);
      for (const tick of ticksBefore) {
        await client.query(
          `insert into checklist_state (person_id, season_id, item_key, checked_at)
           values ($1, $2, $3, $4)`,
          [tick.person, tick.season, tick.item, tick.at],
        );
      }
      await client.query('alter table rules_ack disable trigger rules_ack_guard');
      await client.query('delete from rules_ack where person_id = $1', [ELENA.id]);
      await client.query('alter table rules_ack enable always trigger rules_ack_guard');
      await client.query('alter table page_revision disable trigger page_revision_guard_row');
      await client.query(
        `delete from page_revision r using page p
          where p.id = r.page_id and p.key = 'rules' and r.number > $1`,
        [revisionBefore],
      );
      await client.query('alter table page_revision enable always trigger page_revision_guard_row');
      await client.query('alter table sync_write disable trigger sync_write_guard');
      await client.query(
        `delete from sync_write where person_id = any($1::uuid[]) and kind = 'checklist'`,
        [[ELENA.id, NADIA.id]],
      );
      await client.query('alter table sync_write enable always trigger sync_write_guard');
      await client.query('commit');
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    }
  });
}

/** The button of an item, in whatever language the page is drawn in. */
function itemButton(page: Page, item: string) {
  return page.locator(`#item-${item}`).getByRole('button');
}

test.describe('the rules and the checklists of a person', { tag: HOME_TAG }, () => {
  test.beforeAll(async () => {
    ticksBefore = await ticks();
    const rules = await withHomeAdmin((client) => currentRevision(client, 'rules'));
    if (rules === null) throw new Error('The seed publishes no rules');
    revisionBefore = rules.number;
    blocksBefore = rules.blocks;
  });

  test.beforeEach(async ({ request }) => {
    await endProviderSessions(request);
  });

  test.afterEach(async ({ request }) => {
    await putBack();
    await endProviderSessions(request);
  });

  test('the rules are read once a version, and never a version the person has not seen', async ({
    page,
  }) => {
    await page.context().setExtraHTTPHeaders(clientHeaders(CLIENT.rules));
    await signIn(page, ELENA.account, `${LISTS}?lang=en`);
    const say = page.getByRole('button', { name: en['checklists.rules.ack.button'], exact: true });

    await submit(page, say);
    await expect(page.getByRole('status')).toContainText(en['checklists.rules.done']);
    await expect(say).toHaveCount(0);
    expect(await readings()).toEqual([revisionBefore]);

    // A version published later asks again, and says why.
    const second = await publishRules('Example rule: be back at the house before dark.');
    await page.goto(`${APP_ORIGIN}${RULES}?lang=en`);
    await expect(page).toHaveURL(`${APP_ORIGIN}${LISTS}?lang=en#rules`);
    await expect(
      page.getByText(en['checklists.rules.state.changed'], { exact: true }),
    ).toBeVisible();
    await expect(page.getByText('be back at the house before dark')).toBeVisible();
    expect(await a11yViolations(page)).toEqual([]);

    // Published once more while the page is open: what the person pressed for is not what is in force now.
    const third = await publishRules('Example rule: nobody swims alone.');
    expect(third).toBeGreaterThan(second);
    const refused = await submit(page, say);
    expect(refused.status()).toBe(409);
    await expect(page.getByRole('alert')).toContainText(en['checklists.error.stale']);
    await expect(page.getByText('nobody swims alone')).toBeVisible();
    expect(await readings()).toEqual([revisionBefore]);

    await submit(page, say);
    await expect(say).toHaveCount(0);
    expect(await readings()).toEqual([revisionBefore, third]);
  });

  test('an item pressed on two open pages stays ticked, and only its own clear takes it off', async ({
    page,
    context,
  }) => {
    await context.setExtraHTTPHeaders(clientHeaders(CLIENT.twice));
    await signIn(page, ELENA.account, LIST);
    const second = await context.newPage();
    // The season's own address leads to the same page.
    await second.goto(`${APP_ORIGIN}${KEPT}`);
    await expect(second).toHaveURL(`${APP_ORIGIN}${LIST}#bring`);
    for (const open of [page, second]) {
      await expect(itemButton(open, SHOES)).toHaveAttribute('aria-pressed', 'false');
    }

    await submit(page, itemButton(page, SHOES));
    await expect(itemButton(page, SHOES)).toHaveAttribute('aria-pressed', 'true');
    // The other page still shows the item as not done: the press asks for what the person sees there.
    await submit(second, itemButton(second, SHOES));
    await expect(itemButton(second, SHOES)).toHaveAttribute('aria-pressed', 'true');
    expect(await ticked(ELENA.id, SHOES)).toBe(true);

    await submit(second, itemButton(second, SHOES));
    await expect(itemButton(second, SHOES)).toHaveAttribute('aria-pressed', 'false');
    expect(await ticked(ELENA.id, SHOES)).toBe(false);
    // Nothing but the item pressed has changed.
    expect(await ticks()).toEqual(ticksBefore);
  });

  test('an item ticked without a connection waits on the device and is stored when it returns', async ({
    page,
    context,
  }) => {
    await context.setExtraHTTPHeaders(clientHeaders(CLIENT.offline));
    await signInToToday(page, NADIA.account);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    // She goes, so the address of the lists leads to what to bring in My trip.
    await page.goto(`${APP_ORIGIN}${LIST}`);
    await expect(page).toHaveURL(`${APP_ORIGIN}${TRIP}#bring`);
    // The device keeps the page in the background of the first visit.
    await expect
      .poll(
        () =>
          page.evaluate(
            async (path) => (await caches.match(path, { ignoreSearch: true })) !== undefined,
            KEPT,
          ),
        { timeout: 30_000 },
      )
      .toBe(true);

    await context.setOffline(true);
    // The address a person uses, not the copy's own.
    await page.goto(`${APP_ORIGIN}${TRIP}`);
    // The page is the device's copy, and one mark under its title says so.
    await expect(page.locator('.pt-mark')).toHaveCount(1);
    await expect(itemButton(page, CLOTHES.key)).toHaveAttribute('aria-pressed', 'false');
    // The tick is answered with the page itself: the item is ticked there and says that it waits, and a second press takes
    // it back.
    const item = page.locator(`#item-${CLOTHES.key}`);
    await itemButton(page, CLOTHES.key).click();
    await expect(page).toHaveURL(
      (url) => url.pathname === KEPT && url.hash === `#item-${CLOTHES.key}`,
    );
    await expect(item).toHaveAttribute('data-waits', '1');
    await expect(itemButton(page, CLOTHES.key)).toHaveAttribute('aria-pressed', 'true');
    await itemButton(page, CLOTHES.key).click();
    await expect(itemButton(page, CLOTHES.key)).toHaveAttribute('aria-pressed', 'false');
    await itemButton(page, CLOTHES.key).click();
    await expect(itemButton(page, CLOTHES.key)).toHaveAttribute('aria-pressed', 'true');
    await page.goto(`${APP_ORIGIN}/portal/sync`);
    const waiting = page.locator('[data-sync-device]');
    await expect(waiting).toContainText(CLOTHES.text);
    expect(await ticked(NADIA.id, CLOTHES.key)).toBe(false);

    await context.setOffline(false);
    await page.goto(`${APP_ORIGIN}/`);
    await expect.poll(() => ticked(NADIA.id, CLOTHES.key), { timeout: 30_000 }).toBe(true);
    await page.goto(`${APP_ORIGIN}${TRIP}`);
    await expect(itemButton(page, CLOTHES.key)).toHaveAttribute('aria-pressed', 'true');
    await expect(async () => {
      await page.goto(`${APP_ORIGIN}/portal/sync`);
      await expect(waiting).not.toContainText(CLOTHES.text, { timeout: 1000 });
    }).toPass({ timeout: 30_000 });
  });
});
