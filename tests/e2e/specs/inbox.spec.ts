import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { Locator, Page, TestInfo } from '@playwright/test';

import { SEED_ASSIGNMENTS, SEED_CONTACT_MESSAGES, SEED_PEOPLE } from '@platform/db/seed/data';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { es } from '../../../packages/i18n/src/messages/es.ts';
import { ro } from '../../../packages/i18n/src/messages/ro.ts';
import { a11yViolations } from '../support/a11y.ts';
import {
  auditOfMessage,
  auditOfRoute,
  changeMeanwhile,
  emptyStoredMessages,
  type GivenMessage,
  giveMessages,
  lastAudit,
  removeTestRoute,
  replyMailOf,
  storedMessages,
  testAddress,
} from '../support/contact-fixture.ts';
import { setFactorEntries } from '../support/fake-factors.ts';
import { expect, test } from '../support/fixtures.ts';
import { withHomeAdmin } from '../support/home-fixture.ts';
import {
  APP_ORIGIN,
  clientHeaders,
  FACTORS_ORIGIN,
  FAKE_IDP,
  HOME_TAG,
  WEB_HOME_ORIGIN,
} from '../support/servers.ts';
import {
  accountChanged,
  choose,
  endProviderSessions,
  expectNoScript,
  follow,
  keyTo,
  openRow,
  screenRules,
  signIn,
  submit,
  typeInto,
} from '../support/staff-browser.ts';

// docs/slices/P1-09.md, part 2, acceptance tests 26 and 27, on the pages of docs/slices/P1-23.md (sections 4 and 10) and
// docs/slices/P1-22.md (3.7), in WebKit on a phone, with script turned off in the browser and every control reached and
// pressed with the keyboard. 26: a Coordinator of the organisation opens an offer of a place from the inbox, takes it,
// answers, sees the answer under it and the row saying who answered, marks another message spam and finds it only under
// the chip Spam; the address holds every list, and the audit trail one entry per action. 27: a Director adds a route to
// a person, sees it in the choice of the public contact form, removes it, and takes the removal back.
//
// The tests after them draw each screen at the review widths of docs/plan/05-design.md §10, in English,
// Romanian and Spanish, and check the rules of ruling 30 and of §9 that a page can be measured for; with
// `INBOX_SHOTS` set they also save a picture of each for the design pass (gate 8).
//
// The person is Sam of the seed, whose account the stand-in provider holds. The seed makes him the
// Coordinator of the seeded season only, which opens no inbox, so each test gives him the role it is about
// and revokes it after. The stand-in of the factor list answers a TOTP entry for him, made before his
// sign-in (docs/slices/P0-02c.md, decision 21).
//
// Tagged `@home`: the tests write the home database, in the invocation of one worker. The messages they
// store are their own, told by their address (support/contact-fixture.ts), and are taken away after each
// test with their replies and emails; the seed's four are read and never changed. The route of test 27 is
// removed by the test itself, and after a run that ended early by the clean-up.

type Messages = Readonly<Record<keyof typeof en, string>>;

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
const SAM_NAME = 'Sam Example';

/** A System Admin of the seed, who grants and revokes the assignments of the tests. */
const ADMIN_PERSON = holderOf('system_admin');
/** The Director of the seed, whom the route of test 27 is addressed to. */
const DAN_PERSON = holderOf('director');
const DAN_NAME = 'Dan Example';

function holderOf(role: string): string {
  const found = SEED_ASSIGNMENTS.find((assignment) => assignment.role === role);
  if (found === undefined) throw new Error(`The seed grants nobody the role ${role}`);
  return found.personId;
}

const LIST_PATH = '/messages';
/** The section Contact form of Settings: whom a message of each subject goes to. */
const ROUTES_PATH = '/settings/contact';
/** The page with the form for a message, and its list of subjects. */
const CONTACT_PAGE = `${WEB_HOME_ORIGIN}/about`;

/** The key of the route test 27 adds and removes, out of its English name. */
const ROUTE_KEY = 'example_camps';
/** The name of the route the drawn screens add, close to the 60 characters it may have, and the key out of it. */
const LONG_ROUTE = 'A longer example of a name, close to its limit';
const LONG_ROUTE_KEY = 'a_longer_example_of_a_name_close_to_i';

/** The reason of every assignment these tests write, by which the clean-up finds them. */
const MARK = 'Example: the inbox browser test';

/** The proposal test 26 opens, the newest but one of the list. */
const PROPOSAL: GivenMessage = {
  name: 'Iris Example',
  local: 'iris.example',
  locale: 'en',
  proposal: {
    phone: '+44 7700 900123',
    country: 'GB',
    region: 'Example County',
    place: 'Example-on-Sea',
    site: 'church',
    siteDetail: null,
    aim: 'A week of games and songs for the families of the town.',
    reason: 'Our church has a hall and a garden, and nothing happens here in August.',
  },
};

/** The message test 26 marks as spam, the newest of the list. */
const UNWANTED: GivenMessage = {
  name: 'Cheap Banners Example',
  local: 'banners.example',
  locale: 'en',
  body: 'Order a thousand banners today and receive a thousand more for nothing at all.',
};

/** The answer test 26 sends, in two paragraphs. */
const REPLY = [
  'Hello Iris, thank you for writing to us.',
  'Which weeks of August is the hall free? We will call you after that.',
] as const;

/**
 * What the drawn screens hold: a visitor with a long name and address, and a word no line can hold, so that
 * the checks see what a visitor may send (ruling 30).
 */
const LONG_WORD = 'Example'.repeat(14);
const LONG_PROPOSAL: GivenMessage = {
  name: 'Alexandrina-Constantina Example-Constantinescu-Example',
  local: 'alexandrina-constantina.example-constantinescu.example',
  locale: 'ro',
  proposal: {
    phone: '+373 22 000 000',
    country: 'MD',
    region: 'Raionul Exemplu de Sus',
    place: 'Satul Exemplu, lângă drumul vechi',
    site: 'other',
    siteDetail: 'Curtea căminului cultural, cu o scenă mică și două încăperi',
    aim: `O săptămână de jocuri și cântece pentru familiile din sat.\n\nMai multe aici: ${LONG_WORD}`,
    reason: 'Vara nu se întâmplă nimic în sat, iar căminul cultural este gol în luna august.',
  },
};
const LONG_MESSAGE: GivenMessage = {
  name: 'Example'.repeat(8),
  local: 'one.very.long.address.of.an.example.visitor',
  locale: 'en',
  body: `Good morning,\n\nI found this address and could not open it: ${LONG_WORD}\n\nCould somebody tell me when the next training day is, and whether a friend may come with me?`,
};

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
const SHOTS_DIR = fileURLToPath(new URL('../test-results/inbox-shots/', import.meta.url));

/**
 * The test clients of the sign-in's limit (docs/slices/P0-02c.md, decision 26), one per test and attempt,
 * so that a retried test spends no tokens of the first attempt (support/servers.ts, `clientHeaders`).
 */
const CLIENT = { inbox: 171, routes: 173, en: 175, ro: 177, es: 179 } as const;

function clientOf(testInfo: TestInfo, base: number): Record<string, string> {
  return clientHeaders(base + testInfo.retry);
}

/**
 * Gives Sam `role` in the organisation's scope, granted by a System Admin of the seed, and takes back any
 * other role these tests gave him. Written through the superuser's address, as the seed writes its
 * assignments.
 */
async function give(role: 'coordinator' | 'director' | 'treasurer'): Promise<void> {
  await takeBack();
  await withHomeAdmin(async (client) => {
    await client.query(
      `insert into role_assignment (id, person_id, role, scope_type, granted_by, reason, active)
       values ($1, $2, $3, 'org', $4, $5, true)`,
      [randomUUID(), SAM_PERSON, role, ADMIN_PERSON, MARK],
    );
  });
}

/** Revokes every assignment these tests wrote that is not revoked yet, as a System Admin revokes one. */
async function takeBack(): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query(
      `update role_assignment set revoked_at = now(), revoked_by = $1
        where reason = $2 and revoked_at is null`,
      [ADMIN_PERSON, MARK],
    );
  });
}

/** Answers a TOTP entry for Sam, made an hour before the sign-in that follows. */
async function enrolSam(page: Page): Promise<void> {
  await setFactorEntries(page.request, FACTORS_ORIGIN, SAM.id, [
    { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
  ]);
  await accountChanged(page.request, SAM);
}

/** A message with its parameters filled in. */
function fill(text: string, values: Record<string, string>): string {
  return Object.entries(values).reduce(
    (filled, [name, value]) => filled.replaceAll(`{${name}}`, value),
    text,
  );
}

/** The row of the list of the message from `name`: the link that opens it. */
function sender(page: Page, name: string): Locator {
  return page
    .locator('main .in-list a.pk-person-main')
    .filter({ has: page.locator('.pk-person-name').getByText(name, { exact: true }) });
}

/** The names of the senders on the list, in its order. */
function senders(page: Page): Promise<string[]> {
  return page.locator('main .in-list .pk-person-name').allTextContents();
}

/** The part of the list under a heading of its own. */
function group(page: Page, words: string): Locator {
  return page.locator('main .in-group').filter({
    has: page.getByRole('heading', { level: 2, name: new RegExp(`^${words}`, 'u') }),
  });
}

/** A chip over the list, by its first word: Yours says how many wait beside it. */
function chip(page: Page, word: string): Locator {
  return page
    .locator('main .in-chips')
    .getByRole('link', { name: new RegExp(`^${word}(?: [\\d.,]+)?$`, 'u') });
}

/** Opens a menu or a sheet of the open message by the button that names it, with the keyboard. */
async function openMenu(
  page: Page,
  id: 'assign-assignee' | 'handling' | 'add-place',
): Promise<Locator> {
  const menu = page.locator(`#${id}`);
  await keyTo(page, page.locator(`main [popovertarget="${id}"]`).first());
  await page.keyboard.press('Space');
  await expect(menu).toBeVisible();
  return menu;
}

/** The way back from a message to the list it was opened from, on a phone. */
function back(page: Page): Locator {
  return page.locator('main a.pk-record-back');
}

/**
 * Presses a button of an open message with the keyboard and checks that the post is answered 303 and that the message,
 * open again at `path`, says `words` under its name.
 */
async function actOn(
  page: Page,
  button: Locator,
  action: 'assign' | 'reply' | 'spam',
  path: string,
  words: string,
): Promise<void> {
  expect((await submit(page, button)).status(), action).toBe(303);
  await expect(page).toHaveURL(
    (url) => url.pathname === path && url.searchParams.get('done') === action,
  );
  await expect(page.locator('#done-line')).toHaveText(words);
  await expectNoScript(page);
}

/**
 * Presses a button of the routes with the keyboard and checks that the post is answered 303 and that the list, open again,
 * says `words`.
 */
async function act(
  page: Page,
  button: Locator,
  action: 'add' | 'restore',
  words: string,
): Promise<void> {
  expect((await submit(page, button)).status(), action).toBe(303);
  await expect(page).toHaveURL(
    (url) => url.pathname === ROUTES_PATH && url.searchParams.get('done') === action,
  );
  await expect(page.locator('#done-line')).toHaveText(words);
}

/**
 * What the public contact form may be about, each the label of its button: the routes, and the offer of a place
 * after them (docs/slices/P1-22.md, 3.14). It draws a menu only past five.
 */
function offered(page: Page, words: Messages): Locator {
  return page.getByRole('group', { name: words['contact.label.route'] }).locator('label');
}

/**
 * The routes the public contact form offers, as it names them in a language. The address names the language
 * each time: the choice is kept in a cookie of the host, which on this machine `app` reads too, so a test
 * asks for English last.
 */
async function offeredRoutes(page: Page, lang: 'en' | 'ro'): Promise<string[]> {
  const words: Messages = lang === 'en' ? en : ro;
  const response = await page.goto(`${CONTACT_PAGE}?lang=${lang}`);
  expect(response?.status()).toBe(200);
  const labels = (await offered(page, words).allTextContents()).map((text) => text.trim());
  expect(labels.at(-1)).toBe(words['contact.subject.place']);
  return labels.slice(0, -1);
}

test.describe(`the inbox (inbox) ${HOME_TAG}`, () => {
  test.beforeEach(async ({ request }) => {
    await emptyStoredMessages();
    for (const key of [ROUTE_KEY, LONG_ROUTE_KEY]) await removeTestRoute(key);
    await endProviderSessions(request);
  });

  test.afterAll(async ({ request }) => {
    await takeBack();
    await emptyStoredMessages();
    for (const key of [ROUTE_KEY, LONG_ROUTE_KEY]) await removeTestRoute(key);
    await endProviderSessions(request);
    await setFactorEntries(request, FACTORS_ORIGIN, SAM.id, []);
    await accountChanged(request, SAM);
  });

  test.describe('with script turned off', () => {
    test.use({ javaScriptEnabled: false });

    test('a Coordinator takes an offer of a place, answers it, and marks another message spam', async ({
      page,
      blockedRequests,
    }, testInfo) => {
      const [proposal, unwanted] = await giveMessages([PROPOSAL, UNWANTED]);
      if (proposal === undefined || unwanted === undefined) throw new Error('No message was given');
      await give('coordinator');
      await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.inbox));
      await enrolSam(page);
      await signIn(page, SAM, LIST_PATH);

      // The place Messages: what is to be answered first, the newest before the older, and no sender's address.
      await expect(
        page.getByRole('heading', { level: 1, name: en['panel.place.messages'] }),
      ).toBeVisible();
      await expectNoScript(page);
      await expect(chip(page, en['inbox.chip.all'])).toHaveAttribute('aria-current', 'true');
      const waiting = group(page, en['inbox.list.toAnswer']);
      expect((await waiting.locator('.pk-person-name').allTextContents()).slice(0, 2)).toEqual([
        UNWANTED.name,
        PROPOSAL.name,
      ]);
      await expect(sender(page, PROPOSAL.name)).toContainText(
        fill(en['inbox.offers'], { place: 'Example-on-Sea' }),
      );
      await expect(page.locator('main')).not.toContainText('@');
      // None is Sam's yet; the chip is in the address.
      await follow(page, chip(page, en['inbox.chip.mine']), LIST_PATH);
      expect(new URL(page.url()).search).toBe('?assignee=me');
      await expect(page.getByText(en['inbox.empty.mine'])).toBeVisible();
      await follow(page, chip(page, en['inbox.chip.all']), LIST_PATH);
      expect(new URL(page.url()).search).toBe('');

      // The offer, with what was sent; opening it changes nothing of it.
      const path = `${LIST_PATH}/${proposal}`;
      await follow(page, sender(page, PROPOSAL.name), path);
      await expect(
        page.getByRole('heading', {
          level: 2,
          name: fill(en['inbox.offers'], { place: 'Example-on-Sea' }),
          exact: true,
        }),
      ).toBeVisible();
      expect(await page.title()).not.toContain('Iris');
      await expectNoScript(page);
      const sent = page.locator('main .in-record');
      await expect(sent).toContainText(PROPOSAL.name);
      await expect(sent).toContainText(testAddress(PROPOSAL.local));
      await expect(sent).toContainText('+44 7700 900123');
      await expect(sent).toContainText('Example County');
      await expect(sent).toContainText('Our church has a hall and a garden');
      // No answer yet: the thread is drawn with the first one.
      const thread = page.getByRole('list', { name: en['inbox.thread.title'], exact: true });
      await expect(thread).toHaveCount(0);
      expect(await auditOfMessage(proposal)).toEqual([]);

      // The sheet that adds the place is filled in from the offer; "Not now" leaves it.
      const sheet = await openMenu(page, 'add-place');
      await expect(sheet.locator('#place-place')).toHaveValue('Example-on-Sea, Example County');
      await keyTo(page, sheet.getByRole('button', { name: en['panel.question.no'] }));
      await page.keyboard.press('Enter');
      await expect(sheet).toBeHidden();

      // Taken by Sam, in one press of the menu.
      const people = await openMenu(page, 'assign-assignee');
      await expect(people.getByRole('button')).toContainText([en['inbox.has.me']]);
      await actOn(
        page,
        people.getByRole('button', { name: en['inbox.has.me'], exact: true }),
        'assign',
        path,
        en['inbox.done.mine'],
      );
      await expect(page.locator('main [popovertarget="assign-assignee"]')).toContainText(
        en['inbox.has.mine'],
      );

      // The answer: under the message with its paragraphs, the field empty again, the message still open; its email
      // queued to the visitor in the visitor's language.
      const text = REPLY.join('\n\n');
      const field = page.getByLabel(en['inbox.reply.body'], { exact: true });
      await typeInto(page, field, text);
      const primary = page.locator('main .rw-btn--primary:visible');
      await expect(primary).toHaveCount(1);
      await expect(primary).toHaveText(en['inbox.button.replyClose']);
      await actOn(
        page,
        page.getByRole('button', { name: en['inbox.button.reply'], exact: true }),
        'reply',
        path,
        fill(en['inbox.done.reply'], { name: PROPOSAL.name }),
      );
      const replies = thread.getByRole('listitem');
      await expect(replies).toHaveCount(1);
      await expect(replies.getByRole('heading', { level: 3 })).toHaveText(
        en['inbox.row.youAnswered'],
      );
      for (const paragraph of REPLY) await expect(replies).toContainText(paragraph);
      await expect(replies, 'the signature').toContainText(SAM_NAME);
      await expect(field).toHaveValue('');
      await expect(primary).toHaveText(en['inbox.button.close']);
      expect(await replyMailOf(proposal)).toEqual([
        { recipient: testAddress(PROPOSAL.local), locale: 'en' },
      ]);

      // Back on the list, where the row says who answered and stands under what was answered.
      await follow(page, back(page), LIST_PATH);
      const answered = group(page, en['inbox.list.answered']).locator('a.pk-person-main');
      await expect(answered.filter({ hasText: PROPOSAL.name })).toContainText(
        en['inbox.row.youAnswered'],
      );
      expect(await waiting.locator('.pk-person-name').allTextContents()).not.toContain(
        PROPOSAL.name,
      );

      // The other message, marked as spam behind the three dots: closed by the mark, with no answer to send.
      const other = `${LIST_PATH}/${unwanted}`;
      await follow(page, sender(page, UNWANTED.name), other);
      const rare = await openMenu(page, 'handling');
      await actOn(
        page,
        rare.getByRole('button', { name: en['inbox.button.spam'], exact: true }),
        'spam',
        other,
        en['inbox.done.spam'],
      );
      await expect(page.getByText(en['inbox.reply.spam'], { exact: true })).toBeVisible();
      await expect(
        page.getByRole('button', { name: en['inbox.button.reply'], exact: true }),
      ).toHaveCount(0);

      // It left the list and the closed messages, and the chip Spam alone shows it.
      await follow(page, back(page), LIST_PATH);
      await expect(sender(page, PROPOSAL.name)).toHaveCount(1);
      await expect(sender(page, UNWANTED.name)).toHaveCount(0);
      await follow(page, chip(page, en['inbox.status.closed']), LIST_PATH);
      expect(new URL(page.url()).search).toBe('?status=closed');
      await expect(sender(page, UNWANTED.name)).toHaveCount(0);
      await follow(page, chip(page, en['inbox.status.spam']), LIST_PATH);
      expect(new URL(page.url()).search).toBe('?spam=yes');
      expect(await senders(page)).toContain(UNWANTED.name);
      await expect(sender(page, PROPOSAL.name)).toHaveCount(0);
      await expect(chip(page, en['inbox.status.spam'])).toHaveAttribute('aria-current', 'true');

      // One entry per action, each by Sam; and what the two messages hold now.
      expect(await auditOfMessage(proposal)).toEqual([
        { action: 'contact_message.assign', actor: SAM_PERSON },
        { action: 'contact_reply.create', actor: SAM_PERSON },
      ]);
      expect(await auditOfMessage(unwanted)).toEqual([
        { action: 'contact_message.spam', actor: SAM_PERSON },
      ]);
      expect(
        (await storedMessages()).map(({ name, status, assignee, spam: marked }) => ({
          name,
          status,
          assignee,
          marked,
        })),
      ).toEqual([
        { name: PROPOSAL.name, status: 'open', assignee: SAM_PERSON, marked: false },
        { name: UNWANTED.name, status: 'closed', assignee: null, marked: true },
      ]);
      expect(blockedRequests).toEqual([]);
    });

    test('a Director adds a route to a person, finds it in the contact form, removes it and takes that back', async ({
      page,
      blockedRequests,
    }, testInfo) => {
      const label = { en: 'Example camps', ro: 'Tabere exemplu' };
      const since = await lastAudit();
      await give('director');
      await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.routes));
      await enrolSam(page);
      const before = {
        ro: await offeredRoutes(page, 'ro'),
        en: await offeredRoutes(page, 'en'),
      };
      expect(before.en).not.toContain(label.en);

      // The routes are a section of Settings (docs/slices/P1-23.md, section 5). Its rows count their changes with a script,
      // which this browser does not run.
      await signIn(page, SAM, ROUTES_PATH);
      const adding = page.locator('#subjects-new');
      await openRow(page, adding);
      const add = adding.getByRole('button', { name: en['lists.add'], exact: true });
      await expect(page.locator('main .rw-btn--primary')).toHaveCount(1);
      await expect(add).toHaveClass(/rw-btn--primary/u);

      // The route: its name in two languages and its person; offered, as it is proposed. Nobody is asked for a key or a
      // place in the order.
      await typeInto(page, adding.locator('#subject-new-en'), label.en);
      await typeInto(page, adding.locator('#subject-new-ro'), label.ro);
      const addressee = adding.getByLabel(en['subjects.who'], { exact: true });
      await choose(page, addressee, DAN_NAME, `person:${DAN_PERSON}`);
      await expect(adding.getByRole('checkbox', { name: en['subjects.listed'] })).toBeChecked();
      await act(page, add, 'add', fill(en['lists.done.add'], { name: label.en }));
      const row = page.locator(`#subject-${ROUTE_KEY}`);
      await expect(row.locator('.ls-name')).toHaveText(label.en);
      await expect(row.locator('.ls-value')).toHaveText(DAN_NAME);
      await openRow(page, row);
      await expect(
        row.getByLabel(en['subjects.who'], { exact: true }).locator('option:checked'),
      ).toHaveText(DAN_NAME);

      // The public contact form offers it after the others, by its label in the page's language, never with
      // its addressee; and it is chosen with the keyboard.
      expect(await offeredRoutes(page, 'ro')).toEqual([...before.ro, label.ro]);
      expect(await offeredRoutes(page, 'en')).toEqual([...before.en, label.en]);
      const radio = page.getByRole('radio', { name: label.en });
      const checked = offered(page, en).getByRole('radio', { checked: true });
      await keyTo(page, checked);
      for (let at = before.en.length; at > 0; at -= 1) await page.keyboard.press('ArrowDown');
      await expect(radio).toBeChecked();
      await expect(radio).toHaveValue(ROUTE_KEY);

      // Its removal asks nothing: the list says it, and Undo puts the route back as it was. Then it is removed for good.
      await page.goto(`${APP_ORIGIN}${ROUTES_PATH}`);
      const removal = row.getByRole('button', { name: en['lists.remove'], exact: true });
      const removed = fill(en['lists.done.remove'], { name: label.en });
      await openRow(page, row);
      expect((await submit(page, removal)).status()).toBe(200);
      await expect(page.locator('#done-line')).toHaveText(removed);
      await expect(row).toHaveCount(0);
      const undo = page
        .locator('main')
        .getByRole('button', { name: en['panel.undo'], exact: true });
      await act(page, undo, 'restore', fill(en['lists.done.restore'], { name: label.en }));
      await expect(row.locator('.ls-value')).toHaveText(DAN_NAME);
      await openRow(page, row);
      expect((await submit(page, removal)).status()).toBe(200);
      await expect(page.locator('#done-line')).toHaveText(removed);
      expect(await offeredRoutes(page, 'en')).toEqual(before.en);

      expect(await auditOfRoute(ROUTE_KEY, since)).toEqual([
        { action: 'contact_route.create', actor: SAM_PERSON },
        { action: 'contact_route.remove', actor: SAM_PERSON },
        { action: 'contact_route.create', actor: SAM_PERSON },
        { action: 'contact_route.remove', actor: SAM_PERSON },
      ]);
      expect(blockedRequests).toEqual([]);
    });
  });

  // With script turned on in the browser, which the rules of WCAG are measured by (support/a11y.ts); the
  // pages carry none but the list of the routes, which counts its changes.
  for (const [lang, words] of [
    ['en', en],
    ['ro', ro],
    ['es', es],
  ] as const) {
    test(`every screen fits each review width (${lang})`, async ({
      page,
      blockedRequests,
      browserName,
    }, testInfo) => {
      // The three languages are measured in WebKit, the engine of a phone here; Chromium, which runs in CI
      // beside it, measures the English screens, so that the job stays within its time.
      test.skip(browserName !== 'webkit' && lang !== 'en', 'measured in WebKit');
      // Twenty screens, each at six widths.
      test.setTimeout(300_000);
      const shots = process.env['INBOX_SHOTS'] !== undefined;
      if (shots) await mkdir(SHOTS_DIR, { recursive: true });
      const [proposal, message] = await giveMessages([LONG_PROPOSAL, LONG_MESSAGE]);
      if (proposal === undefined || message === undefined) throw new Error('No message was given');
      const seeded = (status: string): string => {
        const found = SEED_CONTACT_MESSAGES.find((each) => each.status === status);
        if (found === undefined) throw new Error(`The seed holds no message that is ${status}`);
        return found.id;
      };

      await give('coordinator');
      await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT[lang]));
      await enrolSam(page);
      await signIn(page, SAM, LIST_PATH);

      /** Opens a page of the inbox in the test's language, on the smallest screen. */
      async function open(path: string, query = '', status = 200): Promise<void> {
        await page.setViewportSize({ width: 375, height: 667 });
        const parameters = new URLSearchParams(query);
        parameters.set('lang', lang);
        const response = await page.goto(`${APP_ORIGIN}${path}?${parameters.toString()}`);
        expect(response?.status(), path).toBe(status);
        await expect(page.locator('html')).toHaveAttribute('lang', lang);
      }

      /**
       * Draws the open page at each review width, with no script but the list of the routes', as many primaries as the screen has, every
       * control at 44 points or more on a phone and a tablet and 24 at a desk, nothing wider than the screen, no
       * chosen option wider than its select, a control at fault in the danger colour, and no rule of WCAG 2.2 AA
       * broken at the narrowest and the widest; saves its picture when asked.
       */
      async function review(screen: string, primaries: number): Promise<void> {
        if (!screen.startsWith('routes')) await expectNoScript(page);
        // Counted on a phone, where the list stands alone: beside it a desk draws the button to the first that waits.
        const [[narrow, low]] = WIDTHS;
        await page.setViewportSize({ width: narrow, height: low });
        await expect(page.locator('main .rw-btn--primary:visible'), screen).toHaveCount(primaries);
        for (const [width, height] of WIDTHS) {
          const at = `${screen} at ${String(width)}`;
          await page.setViewportSize({ width, height });
          // The sheet and its list stand side by side from 80 rem, where a pointer does the pressing.
          const least = width < 1280 ? 43.5 : 24;
          const measured = await page.evaluate((least) => {
            const controls = document.querySelectorAll(
              // The page's own controls: the panel's frame around it (its trail, its tabs) is the panel's.
              'main .pn-page :is(a, button, summary, select, textarea, .se-check, input:not([type="hidden"], [type="checkbox"]))',
            );
            // Nor is the button that Return presses in a dialog, which nobody sees and no keyboard reaches.
            const drawn = [...controls].filter(
              (control) =>
                control.getClientRects().length > 0 && !control.matches('.pn-hidden, .mk-enter'),
            );
            // The words of a select's chosen option, measured in a probe set as the select is.
            const cut = drawn
              .filter((control) => control instanceof HTMLSelectElement)
              .filter((select) => {
                const style = getComputedStyle(select);
                const probe = document.createElement('span');
                probe.style.font = style.font;
                probe.style.letterSpacing = style.letterSpacing;
                probe.style.position = 'absolute';
                probe.style.whiteSpace = 'nowrap';
                probe.textContent = select.selectedOptions[0]?.text ?? '';
                select.parentElement?.append(probe);
                const { width } = probe.getBoundingClientRect();
                probe.remove();
                const room =
                  select.clientWidth -
                  parseFloat(style.paddingInlineStart) -
                  parseFloat(style.paddingInlineEnd);
                return width > room + 0.5;
              });
            return {
              cut: cut.map((select) => select.selectedOptions[0]?.text),
              overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              small: drawn
                .filter((control) => control.getBoundingClientRect().height < least)
                .map((control) => control.outerHTML.slice(0, 160)),
            };
          }, least);
          if (shots) {
            await page.screenshot({
              path: `${SHOTS_DIR}${screen}-${lang}-${String(width)}.png`,
              fullPage: true,
            });
          }
          expect.soft(measured.overflow, at).toBeLessThanOrEqual(0);
          expect.soft(measured.cut, `the options cut by their select of ${at}`).toEqual([]);
          expect
            .soft(measured.small, `the controls under ${String(least)} points of ${at}`)
            .toEqual([]);
          const rules = await screenRules(page);
          for (const control of rules.invalid) {
            expect
              .soft(control.borders, `the border of a control at fault of ${at}`)
              .toEqual(Array.from({ length: 4 }, () => control.danger));
          }
          if (width === 375 || width === 1440) {
            expect.soft(await a11yViolations(page), at).toEqual([]);
          }
        }
      }

      const button = (key: keyof typeof en & `inbox.button.${string}`): Locator =>
        page.getByRole('button', { name: words[key], exact: true });

      // The list under each of its chips, one that holds nothing, and a page beyond the last.
      await open(LIST_PATH);
      await expect(sender(page, LONG_MESSAGE.name)).toBeVisible();
      await review('list', 0);
      await open(LIST_PATH, 'status=closed');
      await review('list-closed', 0);
      await open(LIST_PATH, 'assignee=me');
      await expect(page.getByText(words['inbox.empty.mine'])).toBeVisible();
      await review('list-nothing', 0);
      await open(LIST_PATH, 'spam=yes');
      await review('list-spam', 0);
      await open(LIST_PATH, 'page=9');
      await expect(page.getByText(words['inbox.empty.beyond'])).toBeVisible();
      await review('list-beyond', 0);

      // An offer and a message nobody has answered, the sheet that adds the place, and the seed's message with its
      // answer.
      await open(`${LIST_PATH}/${proposal}`);
      await review('offer', 1);
      await openMenu(page, 'add-place');
      await review('offer-place', 2);
      await open(`${LIST_PATH}/${message}`);
      await review('message', 1);
      await open(`${LIST_PATH}/${seeded('open')}`);
      await review('message-answered', 1);

      // The assignment done, and a reply refused beside its field with its text kept.
      await open(`${LIST_PATH}/${message}`);
      const people = await openMenu(page, 'assign-assignee');
      const me = people.getByRole('button', { name: words['inbox.has.me'], exact: true });
      expect((await submit(page, me)).status()).toBe(303);
      await expect(page.locator('#done-line')).toHaveText(words['inbox.done.mine']);
      await review('assigned', 1);
      const reply = page.getByLabel(words['inbox.reply.body'], { exact: true });
      const long = Array.from({ length: 9 }, (_, each) => `Example ${String(each)}.`).join('\n\n');
      await reply.fill(long);
      expect((await submit(page, button('inbox.button.reply'))).status()).toBe(422);
      await expect(reply).toHaveValue(long);
      await expect(reply).toHaveAttribute('aria-invalid', 'true');
      await review('reply-refused', 1);

      // A reply to a thread that changed meanwhile: the newer reply above, the text kept below it.
      await open(`${LIST_PATH}/${message}`);
      await reply.fill(REPLY.join('\n\n'));
      await changeMeanwhile(message, {
        reply: { author: DAN_PERSON, body: 'Good morning! The next training day is in July.' },
      });
      expect((await submit(page, button('inbox.button.reply'))).status()).toBe(409);
      await expect(page.getByRole('alert')).toHaveText(words['inbox.refused.replyStale']);
      await expect(reply).toHaveValue(REPLY.join('\n\n'));
      // Close is refused over a text that was not sent, so the orange button is Send.
      await expect(page.locator('main .rw-btn--primary:visible')).toHaveText(
        words['inbox.button.reply'],
      );
      await review('reply-stale', 1);

      // A reply to a message closed meanwhile: the text kept in a field that is read only.
      await changeMeanwhile(message, { status: 'closed' });
      expect((await submit(page, button('inbox.button.reply'))).status()).toBe(409);
      await expect(page.getByLabel(words['inbox.reply.unsent'], { exact: true })).toHaveValue(
        REPLY.join('\n\n'),
      );
      await review('reply-unsent', 0);
      await open(`${LIST_PATH}/${message}`);
      await review('message-closed', 0);
      await open(`${LIST_PATH}/${seeded('closed')}`);
      await review('message-spam', 0);
      await open(`${LIST_PATH}/${randomUUID()}`, '', 404);
      await review('missing', 0);

      // The routes: as they are, an addition refused with its fault and its values, one done, its row open, and the
      // list after its removal, with the Undo.
      await open(ROUTES_PATH);
      await review('routes', 0);
      const adding = page.locator('#subjects-new');
      await openRow(page, adding);
      await review('routes-adding', 1);
      const english = adding.locator('#subject-new-en');
      const add = adding.getByRole('button', { name: words['lists.add'], exact: true });
      await english.fill('<b>Example</b>');
      await adding.locator('#subject-new-addressee').selectOption(`person:${DAN_PERSON}`);
      expect((await submit(page, add)).status()).toBe(422);
      await expect(english).toHaveValue('<b>Example</b>');
      await expect(english).toHaveAttribute('aria-invalid', 'true');
      await expect(adding).toHaveAttribute('open', '');
      await review('routes-refused', 1);
      await english.fill(LONG_ROUTE);
      expect((await submit(page, add)).status()).toBe(303);
      await expect(page.locator('#done-line')).toContainText(LONG_ROUTE);
      await review('routes-added', 0);
      const added = page.locator('main details.ls-row').filter({ hasText: LONG_ROUTE });
      await openRow(page, added);
      await review('routes-open', 0);
      await submit(page, added.getByRole('button', { name: words['lists.remove'], exact: true }));
      await expect(
        page.locator('main').getByRole('button', { name: words['panel.undo'], exact: true }),
      ).toBeVisible();
      await review('routes-removed', 0);

      // The second page of a longer list, and an inbox that holds nothing: a Treasurer's, to whom nothing
      // is addressed.
      await giveMessages(Array.from({ length: 48 }, () => UNWANTED));
      await open(LIST_PATH, 'page=2');
      await expect(page.getByRole('link', { name: words['inbox.list.previous'] })).toBeVisible();
      await review('list-second', 0);
      await give('treasurer');
      await open(LIST_PATH);
      await expect(page.getByText(words['inbox.empty.title'])).toBeVisible();
      await review('list-empty', 0);
      expect(blockedRequests).toEqual([]);
    });
  }
});
