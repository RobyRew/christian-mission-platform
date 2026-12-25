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
  openTranslations,
  screenRules,
  signIn,
  submit,
  typeInto,
} from '../support/staff-browser.ts';

// docs/slices/P1-09.md, part 2, acceptance tests 26 and 27, in WebKit on a phone, with script turned off in
// the browser and every control reached and pressed with the keyboard. 26: a Coordinator of the organisation
// filters the inbox to new proposals, opens one, assigns it, replies, sees the reply in the thread and the
// status open, marks another message spam and finds it only under the spam filter; the address holds every
// view, and the audit trail one entry per action. 27: a Director adds a route to a person, sees it in the
// choice of the public contact form, and removes it.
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

const LIST_PATH = '/admin/inbox';
const ROUTES_PATH = `${LIST_PATH}/routes`;
/** The page with the form for a message, and its list of subjects. */
const CONTACT_PAGE = `${WEB_HOME_ORIGIN}/about`;

/** The key of the route test 27 adds and removes. */
const ROUTE_KEY = 'example_camps';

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

/** The reply test 26 sends, in two paragraphs. */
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

/** The sender of a message, on the list: the link that opens it. */
function sender(page: Page, name: string): Locator {
  return page.getByRole('table').getByRole('link', { name, exact: true });
}

/** The row of the list of the message from `name`. */
function row(page: Page, name: string): Locator {
  return page
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader').getByRole('link', { name, exact: true }) });
}

/** The names of the senders on the list, in its order. */
function senders(page: Page): Promise<string[]> {
  return page.getByRole('table').getByRole('rowheader').allInnerTexts();
}

/**
 * Opens the filters with the keyboard where they are a sheet: below 768 pixels the panel's toolbar holds
 * them behind its button (docs/panel.md); on a wider screen they are a row of the page, in sight.
 */
async function openFilters(page: Page): Promise<void> {
  const filters = page.locator('form.in-filters');
  if (await filters.isVisible()) return;
  await keyTo(page, page.locator('main .pk-toolbar-open'));
  await page.keyboard.press('Space');
  await expect(filters).toBeVisible();
}

/** Opens the sheet of a phone that holds how a message is handled, with the keyboard, unless it is in sight. */
async function openHandling(page: Page): Promise<void> {
  const handling = page.locator('#handling');
  if (await handling.isVisible()) return;
  await keyTo(page, page.locator('main .in-bar [popovertarget="handling"]'));
  await page.keyboard.press('Space');
  await expect(handling).toBeVisible();
}

/** Presses "Apply filters" with the keyboard and waits for the list it opens; gives the filters on. */
async function applyFilters(page: Page): Promise<Record<string, string>> {
  await keyTo(page, page.getByRole('button', { name: en['inbox.button.filter'] }));
  await Promise.all([page.waitForEvent('load'), page.keyboard.press('Enter')]);
  await expect(page).toHaveURL((url) => url.pathname === LIST_PATH && url.search !== '');
  await expectNoScript(page);
  return Object.fromEntries(
    [...new URL(page.url()).searchParams].filter(([, value]) => value !== ''),
  );
}

/** A chip of the state over the list, by its word. */
function chip(page: Page, word: string): Locator {
  return page.locator('main .in-chips').getByRole('link', { name: word, exact: true });
}

/** A menu of the filters, by its label. */
function filter(page: Page, label: string): Locator {
  return page.locator('form.in-filters').getByLabel(label, { exact: true });
}

/** The state words under the heading of a message. */
function states(page: Page): Locator {
  return page.locator('main .in-tags .pk-badge');
}

/**
 * Presses a button with the keyboard and checks that the post is answered 303 and that the page it leads
 * to, at `path`, says in its status line that `action` was done.
 */
async function act(
  page: Page,
  button: Locator,
  action: 'assign' | 'reply' | 'spam' | 'add' | 'remove',
  path: string,
): Promise<void> {
  expect((await submit(page, button)).status(), action).toBe(303);
  await expect(page).toHaveURL(
    (url) => url.pathname === path && url.searchParams.get('done') === action,
  );
  await expect(page.getByRole('status')).toHaveText(en[`inbox.done.${action}`]);
  await expectNoScript(page);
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
    await removeTestRoute(ROUTE_KEY);
    await endProviderSessions(request);
  });

  test.afterAll(async ({ request }) => {
    await takeBack();
    await emptyStoredMessages();
    await removeTestRoute(ROUTE_KEY);
    await endProviderSessions(request);
    await setFactorEntries(request, FACTORS_ORIGIN, SAM.id, []);
    await accountChanged(request, SAM);
  });

  test.describe('with script turned off', () => {
    test.use({ javaScriptEnabled: false });

    test('a Coordinator filters to new proposals, assigns one, replies to it, and marks another message spam', async ({
      page,
      blockedRequests,
    }, testInfo) => {
      const [proposal, unwanted] = await giveMessages([PROPOSAL, UNWANTED]);
      if (proposal === undefined || unwanted === undefined) throw new Error('No message was given');
      await give('coordinator');
      await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.inbox));
      await enrolSam(page);
      await signIn(page, SAM, LIST_PATH);

      // The list, first of the place Messages: the newest first, the proposal unassigned and new, and no sender's address.
      await expect(
        page.getByRole('heading', { level: 1, name: en['panel.place.messages'] }),
      ).toBeVisible();
      await expectNoScript(page);
      expect((await senders(page)).slice(0, 2)).toEqual([UNWANTED.name, PROPOSAL.name]);
      await expect(page.locator('main')).not.toContainText('@');

      // The chip of the state, then the filters, opened and set with the keyboard: the view they open is in
      // its address, and holds the new proposals alone, the seed's among them.
      await follow(page, chip(page, en['inbox.status.new']), LIST_PATH);
      await openFilters(page);
      await choose(
        page,
        filter(page, en['inbox.filter.kind']),
        en['inbox.kind.location'],
        'location',
      );
      expect(await applyFilters(page)).toEqual({ status: 'new', kind: 'location' });
      const seeded = SEED_CONTACT_MESSAGES.filter(
        (message) => message.kind === 'location' && message.status === 'new',
      ).map((message) => message.name);
      const proposals = [PROPOSAL.name, ...seeded];
      expect(await senders(page)).toEqual(proposals);
      // The address alone draws the same view again, with the filters open and as they were set.
      await page.goto(page.url());
      expect(await senders(page)).toEqual(proposals);
      await expect(chip(page, en['inbox.status.new'])).toHaveAttribute('aria-current', 'true');
      await expect(filter(page, en['inbox.filter.kind'])).toHaveValue('location');

      // The proposal, with what was sent; opening it changes nothing of it.
      const path = `${LIST_PATH}/${proposal}`;
      await follow(page, sender(page, PROPOSAL.name), path);
      // The panel's heading names the kind, as the document's title does; the line under it, the visitor.
      await expect(
        page.getByRole('heading', { level: 1, name: en['inbox.kind.location'], exact: true }),
      ).toBeVisible();
      await expect(page.locator('main .in-title')).toHaveText(
        fill(en['inbox.message.titleLocation'], { name: PROPOSAL.name }),
      );
      await expectNoScript(page);
      await expect(states(page)).toHaveText([en['inbox.status.new']]);
      const sent = page.getByRole('region', { name: en['inbox.message.sent'] });
      await expect(sent).toContainText(testAddress(PROPOSAL.local));
      await expect(sent).toContainText('Example-on-Sea');
      await expect(sent).toContainText('Our church has a hall and a garden');
      // No reply yet: the thread is drawn with the first one.
      const thread = page.getByRole('region', { name: en['inbox.thread.title'], exact: true });
      await expect(thread).toHaveCount(0);
      expect(await auditOfMessage(proposal)).toEqual([]);

      // Assigned to Sam, in the sheet the bar opens.
      await openHandling(page);
      await choose(
        page,
        page.getByLabel(en['inbox.handle.assignee'], { exact: true }),
        SAM_NAME,
        SAM_PERSON,
      );
      await act(
        page,
        page.getByRole('button', { name: en['inbox.button.assign'], exact: true }),
        'assign',
        path,
      );
      await expect(
        page.getByText(fill(en['inbox.message.assigned'], { name: SAM_NAME })),
      ).toBeVisible();
      await expect(states(page)).toHaveText([en['inbox.status.new']]);

      // The reply: in the thread with its author and its paragraphs, the field empty again, the status
      // open; its email queued to the visitor in the visitor's language.
      const text = REPLY.join('\n\n');
      await typeInto(page, page.getByLabel(en['inbox.reply.body'], { exact: true }), text);
      const send = page.getByRole('button', { name: en['inbox.button.reply'] });
      await expect(page.locator('main .rw-btn--primary')).toHaveCount(1);
      await expect(send).toHaveClass(/rw-btn--primary/u);
      await act(page, send, 'reply', path);
      const replies = thread.getByRole('listitem');
      await expect(replies).toHaveCount(1);
      await expect(replies.getByRole('heading', { level: 3 })).toHaveText(SAM_NAME);
      for (const paragraph of REPLY) await expect(replies).toContainText(paragraph);
      await expect(page.getByLabel(en['inbox.reply.body'], { exact: true })).toHaveValue('');
      await expect(states(page)).toHaveText([en['inbox.status.open']]);
      expect(await replyMailOf(proposal)).toEqual([
        { recipient: testAddress(PROPOSAL.local), locale: 'en' },
      ]);

      // Back on the list, which shows it open, assigned and answered once, and no longer among the new.
      await follow(
        page,
        page.getByRole('main').getByRole('link', { name: en['panel.place.messages'], exact: true }),
        LIST_PATH,
      );
      const answered = row(page, PROPOSAL.name);
      await expect(answered).toContainText(en['inbox.status.open']);
      await expect(answered).toContainText(SAM_NAME);
      await expect(answered).toContainText(`${en['inbox.list.replies']}: 1`);
      await page.goto(`${APP_ORIGIN}${LIST_PATH}?status=new&kind=location`);
      expect(await senders(page)).toEqual(seeded);

      // The other message, marked as spam: closed by the mark, with no reply to send.
      await follow(page, page.getByRole('link', { name: en['inbox.filter.clear'] }), LIST_PATH);
      expect(new URL(page.url()).search).toBe('');
      const other = `${LIST_PATH}/${unwanted}`;
      await follow(page, sender(page, UNWANTED.name), other);
      await openHandling(page);
      await act(page, page.getByRole('button', { name: en['inbox.button.spam'] }), 'spam', other);
      await expect(states(page)).toHaveText([en['inbox.status.closed'], en['inbox.status.spam']]);
      await expect(page.getByText(en['inbox.reply.spam'])).toBeVisible();
      await expect(page.getByRole('button', { name: en['inbox.button.reply'] })).toHaveCount(0);

      // It left the list and the closed messages, and the spam filter alone shows it.
      await follow(
        page,
        page.getByRole('main').getByRole('link', { name: en['panel.place.messages'], exact: true }),
        LIST_PATH,
      );
      await expect(sender(page, PROPOSAL.name)).toHaveCount(1);
      await expect(sender(page, UNWANTED.name)).toHaveCount(0);
      await page.goto(`${APP_ORIGIN}${LIST_PATH}?status=closed`);
      await expect(sender(page, UNWANTED.name)).toHaveCount(0);
      await page.goto(`${APP_ORIGIN}${LIST_PATH}`);
      await follow(page, chip(page, en['inbox.status.spam']), LIST_PATH);
      expect(new URL(page.url()).search).toBe('?spam=yes');
      await expect(sender(page, UNWANTED.name)).toHaveCount(1);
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

    test('a Director adds a route to a person, finds it in the contact form, and removes it', async ({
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

      // From the inbox to its routes.
      await signIn(page, SAM, LIST_PATH);
      await follow(page, page.getByRole('link', { name: en['inbox.toRoutes'] }), ROUTES_PATH);
      await expectNoScript(page);
      const adding = page.getByRole('region', { name: en['inbox.routes.add'] });
      await openRow(page, adding.locator('> details'));
      const add = adding.getByRole('button', { name: en['inbox.button.addRoute'] });
      await expect(page.locator('main .rw-btn--primary')).toHaveCount(1);
      await expect(add).toHaveClass(/rw-btn--primary/u);

      // The route: its key, its label in two languages, its person; offered, and last, as it is proposed.
      const labels = adding.getByRole('group', { name: en['inbox.routes.label'] });
      await typeInto(page, adding.getByLabel(en['inbox.routes.key'], { exact: true }), ROUTE_KEY);
      await typeInto(
        page,
        labels.getByLabel(new RegExp(`^${en['inbox.language.en']}`, 'u')),
        label.en,
      );
      await openTranslations(page, labels);
      await typeInto(
        page,
        labels.getByLabel(new RegExp(`^${en['inbox.language.ro']}`, 'u')),
        label.ro,
      );
      await choose(
        page,
        adding.getByLabel(en['inbox.routes.addressee'], { exact: true }),
        DAN_NAME,
        `person:${DAN_PERSON}`,
      );
      await expect(adding.getByRole('checkbox', { name: en['inbox.routes.listed'] })).toBeChecked();
      await act(page, add, 'add', ROUTES_PATH);
      const card = page.getByRole('region', { name: label.en, exact: true });
      await expect(card).toBeVisible();
      await expect(card.locator('.mk-part-value')).toHaveText(DAN_NAME);
      await openRow(page, card.locator('> details'));
      await expect(card.locator(`[id="route-${ROUTE_KEY}"] input[name="key"]`).first()).toHaveValue(
        ROUTE_KEY,
      );
      await expect(
        card.getByLabel(en['inbox.routes.addressee'], { exact: true }).locator('option:checked'),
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

      // Its removal: the first post changes nothing and draws the question, the second removes it.
      await page.goto(`${APP_ORIGIN}${ROUTES_PATH}`);
      const remove = en['inbox.button.removeRoute'];
      await openRow(page, card.locator('> details'));
      const asked = await submit(page, card.getByRole('button', { name: remove }));
      expect(asked.status()).toBe(200);
      await expectNoScript(page);
      const question = page.getByRole('alert');
      await expect(question).toContainText(fill(en['inbox.routes.confirm'], { name: label.en }));
      await expect(card).toBeVisible();
      await act(page, question.getByRole('button', { name: remove }), 'remove', ROUTES_PATH);
      await expect(card).toHaveCount(0);
      expect(await offeredRoutes(page, 'en')).toEqual(before.en);

      expect(await auditOfRoute(ROUTE_KEY, since)).toEqual([
        { action: 'contact_route.create', actor: SAM_PERSON },
        { action: 'contact_route.remove', actor: SAM_PERSON },
      ]);
      expect(blockedRequests).toEqual([]);
    });
  });

  // With script turned on in the browser, which the rules of WCAG are measured by (support/a11y.ts); the
  // pages carry none.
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
       * Draws the open page at each review width, with no script, as many primaries as the screen has, every
       * control at 44 points or more, nothing wider than the screen, nothing in a cell of the list that
       * reaches into the next cell, no chosen option wider than its select, a control at fault in the danger
       * colour, and no rule of WCAG 2.2 AA broken at the narrowest and the widest; saves its picture when
       * asked.
       */
      async function review(screen: string, primaries: number): Promise<void> {
        await expectNoScript(page);
        await expect(page.locator('main .rw-btn--primary'), screen).toHaveCount(primaries);
        for (const [width, height] of WIDTHS) {
          const at = `${screen} at ${String(width)}`;
          await page.setViewportSize({ width, height });
          const measured = await page.evaluate(() => {
            const controls = document.querySelectorAll(
              // The page's own controls: the panel's frame around it (its trail, its tabs) is the panel's.
              'main .pn-page :is(a, button, summary, select, textarea, .se-check, input:not([type="hidden"], [type="checkbox"]))',
            );
            const drawn = [...controls].filter((control) => control.getClientRects().length > 0);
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
            const cells = [...document.querySelectorAll('main :is(th, td)')];
            return {
              cut: cut.map((select) => select.selectedOptions[0]?.text),
              wide: cells
                .filter((cell) => {
                  const end =
                    cell.getBoundingClientRect().right -
                    parseFloat(getComputedStyle(cell).paddingInlineEnd);
                  return [...cell.querySelectorAll('*')].some(
                    (element) => element.getBoundingClientRect().right > end + 0.5,
                  );
                })
                .map((cell) => cell.outerHTML.slice(0, 160)),
              // A table that scrolls inside its card hides its last columns, whatever the page's width.
              scrolls: [...document.querySelectorAll('main .pk-table-wrap')].map(
                (wrap) => wrap.scrollWidth - wrap.clientWidth,
              ),
              overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              small: drawn
                .filter((control) => control.getBoundingClientRect().height < 43.5)
                .map((control) => control.outerHTML.slice(0, 160)),
            };
          });
          if (shots) {
            await page.screenshot({
              path: `${SHOTS_DIR}${screen}-${lang}-${String(width)}.png`,
              fullPage: true,
            });
          }
          expect.soft(measured.overflow, at).toBeLessThanOrEqual(0);
          for (const scrolled of measured.scrolls) {
            expect.soft(scrolled, `the list inside its card of ${at}`).toBeLessThanOrEqual(0);
          }
          expect.soft(measured.cut, `the options cut by their select of ${at}`).toEqual([]);
          expect.soft(measured.wide, `the cells whose content is wider of ${at}`).toEqual([]);
          expect.soft(measured.small, `the controls under 44 points of ${at}`).toEqual([]);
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

      // The list: every message, a filter on, a filter nothing matches, and the spam.
      await open(LIST_PATH);
      await expect(page.getByRole('link', { name: LONG_MESSAGE.name })).toBeVisible();
      await review('list', 0);
      await open(LIST_PATH, 'status=new&kind=location');
      await review('list-filtered', 0);
      await open(LIST_PATH, 'status=closed&kind=location&assignee=me');
      await expect(page.getByText(words['inbox.empty.filteredText'])).toBeVisible();
      await review('list-nothing', 0);
      await open(LIST_PATH, 'spam=yes');
      await review('list-spam', 0);

      // A proposal and a message nobody has answered, and the seed's message with its reply.
      await open(`${LIST_PATH}/${proposal}`);
      await review('proposal', 1);
      await open(`${LIST_PATH}/${message}`);
      await review('message', 1);
      await open(`${LIST_PATH}/${seeded('open')}`);
      await review('message-answered', 1);

      // The assignment done, and a reply refused beside its field with its text kept.
      await open(`${LIST_PATH}/${message}`);
      await openHandling(page);
      await page
        .getByLabel(words['inbox.handle.assignee'], { exact: true })
        .selectOption(SAM_PERSON);
      expect((await submit(page, button('inbox.button.assign'))).status()).toBe(303);
      await expect(page.getByRole('status')).toHaveText(words['inbox.done.assign']);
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

      // The routes: as they are, an addition refused with its faults and its values, one done, and the
      // question before a removal.
      await open(ROUTES_PATH);
      await review('routes', 1);
      const adding = page.getByRole('region', { name: words['inbox.routes.add'] });
      await openRow(page, adding.locator('> details'));
      await review('routes-adding', 1);
      await adding.locator('#add-key').fill('Example Camps');
      await adding.locator('#add-label-en').fill('<b>Example</b>');
      await adding.locator('#add-addressee').selectOption(`person:${DAN_PERSON}`);
      await adding.locator('#add-position').fill('x');
      expect((await submit(page, button('inbox.button.addRoute'))).status()).toBe(422);
      await expect(page.getByRole('alert')).toContainText(words['inbox.refused.invalid']);
      await expect(adding.locator('#add-key')).toHaveValue('Example Camps');
      await expect(adding.locator('> details')).toHaveAttribute('open', '');
      await review('routes-refused', 1);
      await adding.locator('#add-key').fill(ROUTE_KEY);
      await adding.locator('#add-label-en').fill('A longer example of a label, close to its limit');
      await adding.locator('#add-position').fill('2');
      expect((await submit(page, button('inbox.button.addRoute'))).status()).toBe(303);
      await expect(page.getByRole('status')).toHaveText(words['inbox.done.add']);
      await review('routes-added', 1);
      const added = page
        .locator('main .mk-part')
        .filter({ has: page.locator(`details[id="route-${ROUTE_KEY}"]`) });
      await openRow(page, added.locator('> details'));
      const remove = added.getByRole('button', { name: words['inbox.button.removeRoute'] });
      expect((await submit(page, remove)).status()).toBe(200);
      await expect(page.getByRole('alert')).toBeVisible();
      await review('routes-question', 1);

      // The second page of a longer list, and an inbox that holds nothing: a Treasurer's, to whom nothing
      // is addressed.
      await giveMessages(Array.from({ length: 48 }, () => UNWANTED));
      await open(LIST_PATH, 'page=2');
      await expect(page.getByRole('link', { name: words['inbox.list.previous'] })).toBeVisible();
      await review('list-second', 0);
      await give('treasurer');
      await open(LIST_PATH);
      await expect(page.getByText(words['inbox.empty.text'])).toBeVisible();
      await review('list-empty', 0);
      expect(blockedRequests).toEqual([]);
    });
  }
});
