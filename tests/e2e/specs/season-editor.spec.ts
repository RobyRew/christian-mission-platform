import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { Locator, Page, TestInfo } from '@playwright/test';

import { IDENTITY_PATHS } from '@platform/core/identity';
import { withContext } from '@platform/db/context';
import { SEED_ASSIGNMENTS, SEED_PEOPLE, SEED_REGIONS } from '@platform/db/seed/data';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { setFactorEntries } from '../support/fake-factors.ts';
import { expect, test } from '../support/fixtures.ts';
import { HOME_SEASON, withHomeAdmin } from '../support/home-fixture.ts';
import { watchRefusals } from '../support/policy.ts';
import {
  APP_ORIGIN,
  clientHeaders,
  FACTORS_ORIGIN,
  type FakeAccount,
  FAKE_IDP,
  HOME_TAG,
  IDP_ORIGIN,
} from '../support/servers.ts';
import { openRow, openTranslations, screenRules } from '../support/staff-browser.ts';

// docs/slices/P1-01.md, part 2, acceptance test 30, on the sections of the season's settings (docs/slices/P1-23.md,
// section 5): a Coordinator of the organisation creates a draft, fills its dates and a price in one save, then the
// words of a state, reads the readiness items, announces the season and
// reads the change in its history, in WebKit on a phone, with script turned off in the browser and every
// control reached and pressed with the keyboard (ruling 29). Announcing the season and showing it on the website
// each ask first, in a sheet over the page (docs/slices/P1-22.md, 3.1). The second test draws each screen of the
// editor at the review widths of docs/plan/05-design.md §10 and checks that none widens the page; with
// `SEASON_EDITOR_SHOTS` set it also saves a picture of each for the design pass (gate 8).
//
// The person is Sam of the seed, whose account the stand-in provider holds. The seed makes him the
// Coordinator of the seeded season only, which does not open `new` (acceptance test 26), so
// the tests give him the role in the organisation's scope for their run and revoke it after the last. The
// stand-in of the factor list answers a TOTP entry for him, made before his sign-in, since the guard asks a
// person with a staff role for a second factor (docs/slices/P0-02c.md, decision 21).
//
// The third test runs with the script: on a wide page the season's line is drawn across, a date is taken along it before
// anything else was changed, and what takes the focus stands clear of the bar of the changes. It saves nothing.
//
// Tagged `@home`: the tests write a season, an assignment and a cost in the home database, so they run in
// the invocation of one worker. The season of the first test is archived after the run, so that no other
// spec reads a public season it did not make.

/** The stand-in account of Sam, the person of the seed the tests sign in as. */
const SAM = (() => {
  const found = FAKE_IDP.users.find((user) => user.id === 'user-sam');
  if (found === undefined) throw new Error('No stand-in account for Sam');
  return found;
})();

/** Sam's person, by the account the seed links to it. */
const SAM_PERSON = (() => {
  const found = SEED_PEOPLE.find((person) => person.accountSub === SAM.id);
  if (found === undefined) throw new Error('The seed links no person to Sam’s account');
  return found.id;
})();

/** A System Admin of the seed: the granter of the test's assignment and the one who revokes it. */
const ADMIN_PERSON = (() => {
  const found = SEED_ASSIGNMENTS.find((assignment) => assignment.role === 'system_admin');
  if (found === undefined) throw new Error('The seed holds no System Admin');
  return found.personId;
})();

/** The English name of the first region in the order of the editor, whose cost the first test sets. */
const REGION_NAME = (() => {
  const first = [...SEED_REGIONS].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0];
  const name: unknown = first?.name;
  if (typeof name !== 'object' || name === null || !('en' in name) || typeof name.en !== 'string') {
    throw new Error('The seed holds no region with an English name');
  }
  return name.en;
})();

/** The settings of the season in hand: its dates, ages and price first, and each other section at an address of its own. */
const SETTINGS_PATH = '/season';
const WEBSITE_PATH = '/season/website';
const STATE_PATH = '/season/state';
/** The editor of the home page, where the words of a season's states are written. */
const OPENING_PATH = '/website/home';
const NEW_PATH = '/admin/seasons/new';
/** The regions stand over the churches, on a section of Settings. */
const REGIONS_PATH = '/settings/churches';

/** The review widths of docs/plan/05-design.md §10, each with its height. */
const WIDTHS = [
  [375, 667],
  [390, 844],
  [430, 932],
  [768, 1024],
  [1280, 800],
  [1440, 900],
] as const;

/** Where the design pass's pictures go: under the runner's output, which git ignores. */
const SHOTS_DIR = fileURLToPath(new URL('../test-results/season-editor-shots/', import.meta.url));

/**
 * The test clients of the sign-in's limit (docs/slices/P0-02c.md, decision 26), one per test and attempt,
 * so that a retried test spends no tokens of the first attempt (support/servers.ts, `clientHeaders`).
 */
const CLIENT = { flow: 141, screens: 143, line: 145 } as const;

function clientOf(testInfo: TestInfo, base: number): Record<string, string> {
  return clientHeaders(base + testInfo.retry);
}

/** The id of the assignment the tests give Sam for their run. */
let assignment: string | undefined;
/** The season the first test made, archived after the run. */
let made: string | undefined;

/**
 * Gives Sam the Coordinator's role in the organisation's scope, granted by a System Admin of the seed.
 * Written through the superuser's address, as the seed writes its assignments.
 */
async function grantCoordinator(): Promise<string> {
  const id = randomUUID();
  await withHomeAdmin(async (client) => {
    await client.query(
      `insert into role_assignment (id, person_id, role, scope_type, granted_by, reason, active)
       values ($1, $2, 'coordinator', 'org', $3, $4, true)`,
      [id, SAM_PERSON, ADMIN_PERSON, 'Example: the season editor’s browser test'],
    );
  });
  return id;
}

/** Revokes the assignment `grantCoordinator` made, as a System Admin revokes one. */
async function revokeCoordinator(id: string): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query(
      `update role_assignment set revoked_at = now(), revoked_by = $2
        where id = $1 and revoked_at is null`,
      [id, ADMIN_PERSON],
    );
  });
}

/**
 * Archives the season the first test made and clears its feature. A person moves an announced season
 * forward one state at a time, so the table's guard is turned off for this one statement inside the
 * transaction, which turns it back on (`always`, as the migration leaves it) before it commits, as the home
 * fixture's `setFeaturedState` does; the history is written under the System Admin.
 */
async function archiveSeason(id: string): Promise<void> {
  await withHomeAdmin((admin) =>
    withContext(
      admin,
      {
        actor: {
          person: ADMIN_PERSON,
          purpose: 'seasons.manage',
          permissions: ['seasons.manage'],
          regions: [],
          seasons: [],
          teams: [],
        },
      },
      async (client) => {
        await client.query('alter table season disable trigger season_guard');
        await client.query(
          `update season set state = 'archived', featured = false, version = version + 1,
                  updated_at = now()
            where id = $1`,
          [id],
        );
        await client.query('alter table season enable always trigger season_guard');
      },
    ),
  );
}

/**
 * The key that moves the focus to the next control. WebKit on a Mac, as Safari, gives the plain Tab to
 * text fields and menus only, and Option-Tab moves through links and buttons too; elsewhere Tab does.
 */
function nextKey(page: Page): string {
  const webkit = page.context().browser()?.browserType().name() === 'webkit';
  return webkit && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
}

/**
 * Moves the focus from where it is to `target` with the key of `nextKey` alone, and fails when `target`
 * is not reached within `max` presses: what this reaches, a person reaches with the keyboard.
 */
async function keyTo(page: Page, target: Locator, max = 300): Promise<void> {
  const key = nextKey(page);
  // Waits for the control to be on the page, and keeps the element the presses are compared with.
  const handle = await target.elementHandle();
  for (let press = 0; press < max; press += 1) {
    const focused = await handle.evaluate(
      (element) => element === element.ownerDocument.activeElement,
    );
    if (focused) return;
    await page.keyboard.press(key);
  }
  throw new Error(`The control was not reached within ${String(max)} presses of ${key}`);
}

/**
 * The field of the season's name in its languages. The part of the form it stands in has the same name, "Name", and
 * holds the place too (docs/slices/P1-21.md), so the field is the group inside that group.
 */
function nameGroupOf(page: Page): Locator {
  const named = { name: en['season.field.name'], exact: true };
  return page.getByRole('group', named).getByRole('group', named);
}

/** Reaches a text field with the keyboard and types `text` into it, after what it held. */
async function typeInto(page: Page, field: Locator, text: string): Promise<void> {
  await keyTo(page, field);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Backspace');
  await page.keyboard.type(text);
  await expect(field).toHaveValue(text);
}

/**
 * Reaches a date field with the keyboard and gives it the day. The runner's WebKit draws the date field as
 * a control that opens the platform's picker and takes no typed digits (measured 2026-12-07: typing into a
 * focused date field leaves its value empty, with and without the phone's settings), so the value is set
 * on the focused field by the runner, as the picker would set it.
 */
async function enterDate(page: Page, field: Locator, iso: string): Promise<void> {
  await keyTo(page, field);
  await field.fill(iso);
  await expect(field).toHaveValue(iso);
}

/**
 * A section of the season's settings: on a phone the first of them, the dates, ends with the others
 * (components/season-editor/SectionList.astro).
 */
function sectionLink(page: Page, name: string): Locator {
  return page
    .getByRole('navigation', { name: en['season.settings.more'], exact: true })
    .getByRole('link', { name, exact: true });
}

/** The way back to the first section, which the frame of a phone has on the others. */
function backToDates(page: Page): Locator {
  return page.locator('a.pn-back');
}

/** What the head of the settings says under the season's name: where it stands. */
function headLine(page: Page): Locator {
  return page.locator('.sd-head .sd-line');
}

/** Reaches a link or a button with the keyboard, presses Enter and waits for the page it leads to. */
async function press(page: Page, control: Locator, path: string | RegExp): Promise<void> {
  await keyTo(page, control);
  await page.keyboard.press('Enter');
  await page.waitForURL(
    typeof path === 'string' ? (url) => url.pathname === path : (url) => path.test(url.pathname),
  );
}

/**
 * Signs in as `who` through the stand-in's pick list, starting at the sign-in with `returnTo`, by the
 * keyboard, and waits until the browser is back on `app`.
 */
async function signIn(page: Page, who: FakeAccount, returnTo: string): Promise<void> {
  await page.goto(`${APP_ORIGIN}${IDENTITY_PATHS.signIn}?returnTo=${encodeURIComponent(returnTo)}`);
  await expect(page).toHaveURL((url) => url.origin === IDP_ORIGIN);
  await keyTo(page, page.getByRole('link', { name: who.username }));
  await page.keyboard.press('Enter');
  await page.waitForURL(`${APP_ORIGIN}${returnTo}`);
}

/** Answers a TOTP entry for Sam, made an hour before the sign-in that follows. */
async function enrolSam(page: Page): Promise<void> {
  await setFactorEntries(page.request, FACTORS_ORIGIN, SAM.id, [
    { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
  ]);
}

/**
 * The page carries no script of its own: the frame has the search's, and the sheet that asks its own, which opens
 * what the server drew as a modal one (docs/panel.md). The first test runs with script turned off, so neither runs.
 */
async function expectNoScript(page: Page): Promise<void> {
  await expect(page.locator('main script')).toHaveCount(0);
}

/** The status line of `?done` (ruling 26), above whatever else a section tells in the same way. */
function statusLine(page: Page): Locator {
  return page.getByRole('status').first();
}

/** One step of the state page: the part under the heading of the state it moves into. */
function step(page: Page, state: string): Locator {
  const section = page.getByRole('region', { name: en['season.statePage.next'] });
  return section.locator('div').filter({
    has: page.getByRole('heading', { level: 3, name: state, exact: true }),
  });
}

test.describe(`the season editor (season-editor) ${HOME_TAG}`, () => {
  test.use({ javaScriptEnabled: false });

  test.beforeAll(async () => {
    assignment = await grantCoordinator();
  });

  test.afterAll(async () => {
    if (made !== undefined) await archiveSeason(made);
    if (assignment !== undefined) await revokeCoordinator(assignment);
  });

  test('a Coordinator makes a draft, fills it, reads its readiness and announces it', async ({
    page,
    blockedRequests,
  }, testInfo) => {
    await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.flow));
    await enrolSam(page);
    // The way to it stands in the menu of the seasons, which has a spec of its own (language-menus.spec.ts).
    await signIn(page, SAM, NEW_PATH);

    // The draft: its name in the three languages and its address name, no date yet.
    const suffix = randomBytes(3).toString('hex');
    const name = `Example Summer ${suffix}`;
    await expect(
      page.getByRole('heading', { level: 1, name: en['season.new.title'] }),
    ).toBeVisible();
    await expectNoScript(page);
    const nameGroup = nameGroupOf(page);
    await typeInto(page, nameGroup.getByLabel(en['season.language.en']), name);
    await openTranslations(page, nameGroup);
    await typeInto(page, nameGroup.getByLabel(en['season.language.ro']), `Vară exemplu ${suffix}`);
    await typeInto(
      page,
      nameGroup.getByLabel(en['season.language.es']),
      `Verano ejemplo ${suffix}`,
    );
    // The town or region of the mission (docs/slices/P1-21.md), in English and Romanian.
    const placeGroup = page.getByRole('group', { name: en['season.field.place'], exact: true });
    await typeInto(page, placeGroup.getByLabel(en['season.language.en']), 'Example Valley');
    await openTranslations(page, placeGroup);
    await typeInto(page, placeGroup.getByLabel(en['season.language.ro']), 'Valea Exemplu');
    await typeInto(
      page,
      page.getByLabel(en['season.field.slug'], { exact: true }),
      `example-summer-${suffix}`,
    );
    await expect(page.getByLabel(en['season.field.time_zone'], { exact: true })).toHaveValue(
      'Europe/Bucharest',
    );
    await press(
      page,
      page.getByRole('button', { name: en['season.button.create'] }),
      SETTINGS_PATH,
    );
    made = new URL(page.url()).searchParams.get('season') ?? undefined;
    if (made === undefined) throw new Error('The creation led to the settings of no season');
    /** Where a step is posted, and asked about: the state's own address (pages/admin/seasons/[season]/state.astro). */
    const stepPath = `/admin/seasons/${made}/state`;
    await expect(statusLine(page)).toHaveText(en['season.done.create']);
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: en['season.settings.of'].replace('{name}', name),
      }),
    ).toBeVisible();
    await expect(headLine(page)).toHaveText(en['season.state.draft']);

    // The readiness before the announcement: the three public dates are missing and block it.
    await press(page, sectionLink(page, en['season.settings.state']), STATE_PATH);
    await expectNoScript(page);
    const announce = step(page, en['season.state.announced']);
    await expect(
      announce.getByRole('heading', { level: 4, name: en['season.statePage.blocking'] }),
    ).toBeVisible();
    // The items are grouped by their code (ruling 48): the sentence once, as a heading, the three fields
    // under it.
    const dates = page.getByRole('heading', { level: 5, name: en['season.item.date_missing'] });
    await expect(announce.locator(dates)).toHaveCount(1);
    await expect(
      announce.getByRole('listitem').filter({ has: dates }).getByRole('listitem'),
    ).toHaveCount(3);
    await expect(announce.getByText(en['season.statePage.blocked'])).toBeVisible();
    await expect(announce.getByRole('button', { name: en['season.button.announced'] })).toHaveCount(
      0,
    );
    await expect(page.getByText(en['season.statePage.noHistory'])).toBeVisible();

    // The dates, each a field of the season's line, and the price of the first region with its note: one save has them all.
    await press(page, backToDates(page), SETTINGS_PATH);
    for (const [label, day] of [
      [en['season.field.registration_opens_on'], '2027-12-01'],
      [en['season.field.registration_closes_on'], '2028-05-31'],
      [en['season.field.starts_on'], '2028-08-07'],
      [en['season.field.ends_on'], '2028-08-18'],
    ] as const) {
      await enterDate(page, page.getByLabel(label, { exact: true }), day);
    }
    const ofRegion = (text: string): string => text.replace('{region}', REGION_NAME);
    const amount = page.getByLabel(ofRegion(en['season.settings.priceOf']), { exact: true });
    await typeInto(page, amount, '150');
    const currency = page.getByLabel(ofRegion(en['season.settings.currencyOf']), { exact: true });
    await keyTo(page, currency);
    await currency.selectOption('EUR');
    await openRow(page, page.locator('details.sd-notes'));
    await typeInto(
      page,
      page
        .getByRole('group', { name: REGION_NAME, exact: true })
        .getByLabel(en['season.language.en']),
      'Travel and meals included.',
    );
    await press(
      page,
      page.getByRole('button', { name: en['season.button.save'], exact: true }),
      SETTINGS_PATH,
    );
    await expect(statusLine(page)).toHaveText(en['season.done.settings.save']);
    await expect(page.getByLabel(en['season.field.starts_on'], { exact: true })).toHaveValue(
      '2028-08-07',
    );
    await expect(amount).toHaveValue('150');
    await expect(currency).toHaveValue('EUR');

    // The place given to the new season stands with its name.
    await press(page, sectionLink(page, en['season.settings.website']), WEBSITE_PATH);
    await expectNoScript(page);
    await openRow(page, page.locator('details#name'));
    const place = page.getByRole('group', { name: en['season.field.place'], exact: true });
    await expect(place.getByLabel(en['season.language.en'])).toHaveValue('Example Valley');
    await expect(place.getByLabel(en['season.language.ro'])).toHaveValue('Valea Exemplu');

    // The words of the announced state, in the three languages. They are the opening of the home page, which is written in
    // the editor of that page alone (docs/slices/P1-22.md, 3.8): the row leads there, for this season.
    const section = page.url();
    await press(
      page,
      page
        .getByRole('main')
        .getByRole('link', { name: new RegExp(`^${en['season.section.opening']}`, 'u') }),
      OPENING_PATH,
    );
    await press(
      page,
      page.getByRole('link', { name: new RegExp(`^${en['website.state.announced']}`, 'u') }),
      OPENING_PATH,
    );
    await expect(page).toHaveURL((url) => url.searchParams.get('state') === 'announced');
    const words = page.locator('#fields');
    const headline = words.getByLabel(new RegExp(`^${en['content.field.headline']}`, 'u'));
    const save = words.getByRole('button', { name: en['content.button.save'], exact: true });
    const language = (code: string) =>
      page
        .getByRole('navigation', { name: en['website.language'], exact: true })
        .locator(`a[lang="${code}"]`);
    await typeInto(page, headline, 'Example camps are coming');
    await typeInto(
      page,
      words.getByLabel(new RegExp(`^${en['content.field.sentence']}`, 'u')),
      'Registration opens soon.',
    );
    await press(page, save, OPENING_PATH);
    await expect(page.getByText(en['season.done.words.set'], { exact: true })).toBeVisible();
    for (const [code, text] of [
      ['ro', 'Taberele exemplu vin'],
      ['es', 'Llegan los campamentos'],
    ] as const) {
      await press(page, language(code), OPENING_PATH);
      await expect(page).toHaveURL((url) => url.searchParams.get('text') === code);
      await typeInto(page, headline, text);
      await press(page, save, OPENING_PATH);
      await expect(page.getByText(en['season.done.words.set'], { exact: true })).toBeVisible();
    }
    await press(page, language('en'), OPENING_PATH);
    await expect(page).toHaveURL((url) => !url.searchParams.has('text'));
    await expect(headline).toHaveValue('Example camps are coming');
    await page.goto(section);

    // The readiness now: nothing blocks; the warnings are listed, and the announcement is offered.
    await press(page, backToDates(page), SETTINGS_PATH);
    await press(page, sectionLink(page, en['season.settings.state']), STATE_PATH);
    const ready = step(page, en['season.state.announced']);
    await expect(
      ready.getByRole('heading', { level: 4, name: en['season.statePage.blocking'] }),
    ).toHaveCount(0);
    await expect(ready.getByText(en['season.item.date_missing'])).toHaveCount(0);
    await expect(
      ready.getByRole('heading', { level: 4, name: en['season.statePage.warnings'] }),
    ).toBeVisible();
    await openRow(page, ready.locator('details.mk-fold'));
    await expect(
      ready.getByRole('heading', { level: 5, name: en['season.item.contact_missing'] }),
    ).toBeVisible();
    await expect(
      ready.getByRole('heading', { level: 5, name: en['season.item.hero_missing'] }),
    ).toBeVisible();
    await expect(ready.getByText(en['season.item.words_missing'])).toHaveCount(0);

    // Every kind of thing that is missing, in the order of the page.
    const missing = await ready.getByRole('heading', { level: 5 }).allInnerTexts();
    expect(missing.length).toBeGreaterThan(2);

    // The announcement, and the history that records it.
    await press(page, ready.getByRole('button', { name: en['season.button.announced'] }), stepPath);
    // The first press asks (docs/panel.md, "Asking before it is done"): the question names the season and its title
    // holds the focus, so that a second Enter answers nothing. It says what is missing, over the page it was asked
    // from: the first two kinds by name, and how many more that page lists (docs/slices/P1-22.md, 3.1;
    // components/season-editor/ask.ts). The picture is one of those.
    const asks = en['season.ask.announced'].replace('{name}', name);
    const question = page.getByRole('dialog', { name: asks });
    await expect(question.getByRole('heading', { name: asks })).toBeFocused();
    for (const [index, kind] of missing.entries()) {
      const named = expect(question.getByText(kind.replace(/\.$/u, '')), kind);
      if (index < 2) await named.toBeVisible();
      else await named.toHaveCount(0);
    }
    await expect(
      question.getByText(en['season.ask.more'].replace('{count}', String(missing.length - 2))),
    ).toBeVisible();
    await expect(question.getByText(en['panel.question.final'])).toBeVisible();
    await press(
      page,
      question.getByRole('button', { name: en['season.button.announced'] }),
      STATE_PATH,
    );
    await expectNoScript(page);
    // The box of the newsletter's notice is left ticked (docs/slices/P2-08.md, choice 6): the change asks for
    // the notice too, and a second line says so.
    await expect(statusLine(page)).toHaveText(en['season.done.state']);
    await expect(page.getByRole('status').nth(1)).toHaveText(en['season.statePage.noticeSent']);
    await expect(headLine(page)).toHaveText(en['season.state.announced']);
    await expect(page.getByRole('region', { name: en['season.statePage.changed'] })).toBeVisible();
    const history = page.getByRole('region', { name: en['season.statePage.history'] });
    // The rows of the history; the row of the columns' names is not drawn on a phone, where each row is a card.
    const rows = history.getByRole('row').filter({ has: page.getByRole('cell') });
    await expect(rows).toHaveCount(1);
    const cells = rows.first().getByRole('cell');
    await expect(rows.first().getByRole('rowheader')).toHaveText(en['season.state.announced']);
    await expect(cells.nth(0)).toHaveText(en['season.state.draft']);
    await expect(cells.nth(1)).toHaveText(en['season.statePage.person']);

    // Showing it on the website asks first; the sheet stands over the section, and the way back changes nothing.
    await press(page, backToDates(page), SETTINGS_PATH);
    await press(page, sectionLink(page, en['season.settings.website']), WEBSITE_PATH);
    await expect(page.getByText(en['season.settings.notShown'], { exact: true })).toBeVisible();
    const shows = page.getByRole('button', { name: en['season.button.feature'], exact: true });
    const onSite = page.getByRole('dialog', {
      name: en['season.ask.show'].replace('{name}', name),
    });
    await keyTo(page, shows);
    await page.keyboard.press('Enter');
    await expect(onSite).toBeVisible();
    await expect(onSite.getByText(en['panel.question.nobody'])).toBeVisible();
    await expect(onSite.getByText(en['season.item.hero_missing'])).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(onSite).toBeHidden();
    await expect(shows).toBeFocused();
    await expect(page.getByText(en['season.settings.shown'], { exact: true })).toHaveCount(0);
    expect(blockedRequests).toEqual([]);
  });

  test('every screen of the editor fits each review width', async ({
    page,
    blockedRequests,
  }, testInfo) => {
    const shots = process.env['SEASON_EDITOR_SHOTS'] !== undefined;
    if (shots) await mkdir(SHOTS_DIR, { recursive: true });
    await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.screens));
    await enrolSam(page);
    await signIn(page, SAM, NEW_PATH);

    // Each screen, its address and the main buttons in sight as it opens. The dates and who may know the teams are saved
    // from the bar of their changes, which is none of these (components/season-editor/SaveChanges.astro). The rows of the
    // website are closed, and the Save of a season's name comes with its row; a save of another row is secondary (P1-01,
    // ruling 48). The regions are rows too, on a section of Settings with the churches: a row is saved from the bar of its
    // changes, and the two forms that add one, each closed, have the main button of their own. A section has none where its
    // step forward is blocked or nothing of it may be done.
    const of = `season=${HOME_SEASON.id}`;
    const screens = [
      ['new', NEW_PATH, 1],
      ['season', `${SETTINGS_PATH}?${of}`, 'none'],
      ['season-website', `${WEBSITE_PATH}?${of}`, 0],
      ['season-name', `${WEBSITE_PATH}?${of}&open=name`, 1],
      ['season-pictures', `${WEBSITE_PATH}?${of}&open=pictures`, 0],
      ['season-form', `/season/form?${of}`, 'one at most'],
      ['season-teams', `/season/teams?${of}`, 'none'],
      ['season-state', `${STATE_PATH}?${of}`, 'one at most'],
      ['season-thanks', `/season/thanks?${of}`, 'one at most'],
      ['regions', REGIONS_PATH, 'in two closed forms'],
    ] as const;

    /**
     * The screen rules of P1-04 ruling 50 on `screen`: a control at fault has the danger colour for its
     * border (the refused new season draws one); at 1280 a label with the marker of a missing translation
     * is as tall as the label beside it without one; a cell of a table sits in the middle of its row; the
     * label of a check box is set at the size of the other labels.
     */
    async function expectScreenRules(screen: string, width: number): Promise<void> {
      const at = `${screen} at ${String(width)}`;
      const rules = await screenRules(page);
      if (screen === 'new-refused') {
        expect(rules.invalid.length, `the controls at fault of ${at}`).toBeGreaterThan(0);
      }
      for (const control of rules.invalid) {
        expect(control.dangerValue, `the danger colour of ${at}`).not.toBe('');
        expect(control.borders, `the border of a control at fault of ${at}`).toEqual(
          Array.from({ length: 4 }, () => control.danger),
        );
      }
      if (width === 1280) {
        for (const { marked, plain } of rules.markedLabels) {
          expect(marked, `a label with a marker against one without, ${at}`).toBeCloseTo(plain, 1);
        }
      }
      for (const align of rules.cells) expect(align, `a cell of ${at}`).toBe('middle');
      const [label] = rules.labels;
      for (const check of rules.checks) {
        expect(check, `the label of a check box against a field's label, ${at}`).toBe(label);
      }
    }

    /**
     * Checks that nothing widens the page past the viewport, that every select reaches the 44-point
     * target (ruling 48: WebKit draws its own menu button lower unless the page draws it), that only
     * one element is drawn as the primary and `main` of them are in sight, and the screen rules of P1-04
     * ruling 50, and saves its picture when asked.
     */
    async function review(
      screen: string,
      width: number,
      main: (typeof screens)[number][2],
    ): Promise<void> {
      // The bar of the changes brings its script. The page of the churches has that one,
      // the rows of its list, and the name of a church that completes itself. No other section has one of its own.
      const oneOfTheirs = ['season', 'season-teams'];
      const scripts = screen === 'regions' ? 3 : oneOfTheirs.includes(screen) ? 1 : 0;
      await expect(page.locator('main script'), screen).toHaveCount(scripts);
      await expectScreenRules(screen, width);
      const selects = await page
        .locator('main select')
        .evaluateAll((elements) =>
          elements.map((element) => element.getBoundingClientRect().height),
        );
      for (const height of selects) {
        expect(height, `a select of ${screen} at ${String(width)}`).toBeGreaterThanOrEqual(44);
      }
      // A screen has one main button, in a closed row or in sight, beside those that wait in a sheet no one opened.
      const primaries = page.locator('main .rw-btn--primary:not(dialog *)');
      const drawn = await primaries.count();
      const seen = await page.locator('main .rw-btn--primary').filter({ visible: true }).count();
      const at = `${screen} at ${String(width)}`;
      if (main === 'none' || main === 'one at most') {
        expect(drawn, `the primaries of ${at}`).toBeLessThanOrEqual(main === 'none' ? 0 : 1);
        expect(seen, `the primaries in sight of ${at}`).toBe(drawn);
      } else if (main === 'in two closed forms') {
        expect(seen, `the primaries in sight of ${at}`).toBe(0);
        await expect(
          page.locator('main details.ls-add:not([open]) .rw-btn--primary'),
          `the primaries of ${at} in closed forms`,
        ).toHaveCount(drawn);
        expect(drawn, `the primaries of ${at}`).toBe(2);
      } else {
        expect(drawn, `the primaries of ${at}`).toBe(1);
        expect(seen, `the primaries in sight of ${at}`).toBe(main);
      }
      if (main === 0) {
        await expect(
          page.locator('main details:not([open]) .rw-btn--primary'),
          `the primary of ${at} in a closed row`,
        ).toHaveCount(1);
      }
      // A table scrolls inside its card rather than widening the page.
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${screen} at ${String(width)}`).toBeLessThanOrEqual(0);
      if (shots) {
        await page.screenshot({
          path: `${SHOTS_DIR}${screen}-${String(width)}.png`,
          fullPage: true,
        });
      }
    }

    for (const [width, height] of WIDTHS) {
      await page.setViewportSize({ width, height });
      for (const [screen, path, main] of screens) {
        const response = await page.goto(`${APP_ORIGIN}${path}`);
        expect(response?.status(), `${screen} at ${String(width)}`).toBe(200);
        await review(screen, width, main);
      }

      // The error state of a form (§9, item 11): a new season whose address name the schema refuses is
      // drawn again with 422, the fault beside the field and the values posted kept (ruling 26).
      await page.goto(`${APP_ORIGIN}${NEW_PATH}`);
      const nameGroup = nameGroupOf(page);
      await typeInto(page, nameGroup.getByLabel(en['season.language.en']), 'Example Winter');
      await typeInto(page, page.getByLabel(en['season.field.slug'], { exact: true }), 'Not a slug');
      await keyTo(page, page.getByRole('button', { name: en['season.button.create'] }));
      const [refused] = await Promise.all([
        page.waitForResponse((answer) => answer.request().method() === 'POST'),
        page.keyboard.press('Enter'),
      ]);
      expect(refused.status(), `new refused at ${String(width)}`).toBe(422);
      const slug = page.getByLabel(en['season.field.slug'], { exact: true });
      await expect(slug).toHaveValue('Not a slug');
      await expect(slug).toHaveAttribute('aria-invalid', 'true');
      await expect(slug).toHaveAccessibleDescription(new RegExp(en['season.fault.format'], 'u'));
      await review('new-refused', width, 1);
    }
    expect(blockedRequests).toEqual([]);
  });
});

test.describe(`the season's line across the page (season-line) ${HOME_TAG}`, () => {
  let given: string | undefined;

  test.beforeAll(async () => {
    given = await grantCoordinator();
  });

  test.afterAll(async () => {
    if (given !== undefined) await revokeCoordinator(given);
  });

  test('each date stands at its day, is taken along the line at once, and Undo puts it back', async ({
    page,
    blockedRequests,
  }, testInfo) => {
    const refusals = await watchRefusals(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.line));
    await enrolSam(page);
    await signIn(page, SAM, `${SETTINGS_PATH}?season=${HOME_SEASON.id}`);

    // The policy of the pages refuses a `style` attribute: with the places in one, every mark stood at the line's start.
    await expect(page.locator('[data-line-box][data-drawn]')).toHaveCount(1);
    const places = await page
      .locator('[data-line-items] [data-mark]')
      .evaluateAll((marks) => marks.map((mark) => Math.round(mark.getBoundingClientRect().left)));
    expect(places.length).toBeGreaterThan(2);
    expect(new Set(places).size).toBeGreaterThan(2);

    // The first thing done on the page is a drag.
    const day = page.locator('[name="training_day"]');
    const before = await day.inputValue();
    const mark = page.locator('[data-item="training"] [data-mark]');
    const box = await mark.boundingBox();
    if (box === null) throw new Error('The training day has no mark on the line');
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 60, y, { steps: 5 });
    await page.mouse.up();
    await expect(day).not.toHaveValue(before);
    const bar = page.locator('.sd-save');
    await expect(bar).toBeVisible();

    // Each field that takes the focus comes to rest clear of the bar (WCAG 2.2, 2.4.11).
    const fields = page.locator('.sd-price input, .sd-place input');
    for (const field of await fields.all()) {
      await field.focus();
      const [its, over] = [await field.boundingBox(), await bar.boundingBox()];
      if (its === null || over === null) throw new Error('A field or the bar is not drawn');
      const clear =
        its.y + its.height <= over.y || its.x >= over.x + over.width || its.x + its.width <= over.x;
      expect(clear, (await field.getAttribute('name')) ?? '').toBe(true);
    }

    await bar.getByText(en['season.settings.undo'], { exact: true }).click();
    await expect(day).toHaveValue(before);
    await expect(bar).toBeHidden();
    expect(refusals).toEqual([]);
    expect(blockedRequests).toEqual([]);
  });
});
