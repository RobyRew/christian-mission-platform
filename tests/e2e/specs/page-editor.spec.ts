import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { Locator, Page, TestInfo } from '@playwright/test';
import sharp from 'sharp';

import type { Block, PageKey } from '@platform/content/blocks';
import {
  currentRevision,
  discardDraft,
  getDraft,
  openDraft,
  saveDraft,
} from '@platform/content/store';
import { SEED_ASSIGNMENTS, SEED_PEOPLE } from '@platform/db/seed/data';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { setFactorEntries } from '../support/fake-factors.ts';
import { expect, test } from '../support/fixtures.ts';
import { homeRecord, withHomeAdmin } from '../support/home-fixture.ts';
import { PAGE_BLOCKS, publishContent, withdrawContent } from '../support/pages-fixture.ts';
import {
  APP_ORIGIN,
  clientHeaders,
  FACTORS_ORIGIN,
  FAKE_IDP,
  HOME_TAG,
} from '../support/servers.ts';
import {
  choose,
  enterDate,
  expectNoScript,
  follow,
  keyTo,
  openRow,
  screenRules,
  signIn,
  submit,
  typeInto,
} from '../support/staff-browser.ts';

// docs/slices/P1-04.md, part 2, acceptance test 37, in the editor of docs/slices/P1-22.md, 3.8, and docs/slices/P1-23.md,
// section 4 ("Website"): an Editor adds a part to a page, which opens its draft, writes its English, reads which texts
// Romanian and Spanish lack, looks at the page, publishes it after the question, puts the earlier version back and
// publishes that, in WebKit on a phone, with script turned off in the browser and every control reached and pressed with
// the keyboard (decision 24, ruling 37). The second test draws each screen of the editor at the review widths of
// docs/plan/05-design.md §10 and checks the rules of ruling 37 that a page can be measured for; with `PAGE_EDITOR_SHOTS`
// set it also saves a picture of each for the design pass (gate 8).
//
// The person is Sam of the seed, whose account the stand-in provider holds. The seed makes him the
// Coordinator of the seeded season only, which does not hold `content.manage`, so the tests give him the
// Editor's role in the organisation's scope for their run and revoke it after the last (decision 22). The
// stand-in of the factor list answers a TOTP entry for him, made before his sign-in, since the guard asks a
// person with a staff role for a second factor (docs/slices/P0-02c.md, decision 21).
//
// Tagged `@home`: the tests write revisions and drafts in the home database, so they run in the invocation
// of one worker. The first test works on Privacy and the second on Rules, whose published content the
// content pages' spec puts in place in its own `beforeAll`; each page is put back as it was after the run:
// the draft a test left is discarded, and the blocks that were current are published again when the
// current revision holds others.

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

const PAGES_PATH = '/website';

/** The page as visitors will see it, which the editor holds in a frame (docs/hardening.md, "The page in our own frame"). */
const canvasPath = (key: PageKey): string => `/admin/pages/${key}/canvas`;

/** The page of the first test, and the page whose draft the second test draws. */
const FLOW_PAGE = 'privacy' satisfies PageKey;
const SHOTS_PAGE = 'rules' satisfies PageKey;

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
const SHOTS_DIR = fileURLToPath(new URL('../test-results/page-editor-shots/', import.meta.url));

/**
 * The test clients of the sign-in's limit (docs/slices/P0-02c.md, decision 26), one per test and attempt,
 * so that a retried test spends no tokens of the first attempt (support/servers.ts, `clientHeaders`).
 */
const CLIENT = { flow: 151, screens: 153, sheet: 155, fields: 157 } as const;

function clientOf(testInfo: TestInfo, base: number): Record<string, string> {
  return clientHeaders(base + testInfo.retry);
}

/** The part the first test adds, in English only. */
const ADDED = {
  heading: 'Example questions',
  question: 'Who may come to the camps?',
  answer: 'Every child of the example villages, with the consent of a parent.',
} as const;

/**
 * The draft the second test draws: one block of most types, some texts in English only so that the
 * markers show, and some lists shorter than a publication needs. Every text is invented.
 */
const SHOTS_BLOCKS: Block[] = [
  {
    key: 'bshotshero1',
    type: 'hero',
    headline: { en: 'Example rules for camp', ro: 'Reguli exemplu pentru tabără' },
    sentence: { en: 'What every volunteer agrees to before the first day.' },
  },
  {
    key: 'bshotsfact1',
    type: 'facts',
    heading: { en: 'At a glance', ro: 'Pe scurt', es: 'En breve' },
    items: [
      { label: { en: 'Place', ro: 'Locul' }, value: { en: 'A village', ro: 'Un sat' } },
      { label: { en: 'Length' }, value: { en: 'Ten days' } },
    ],
  },
  {
    key: 'bshotsstep1',
    type: 'steps',
    heading: { en: 'How it works' },
    items: [
      { label: { en: 'Apply' }, date: { en: 'Before the summer', ro: 'Înainte de vară' } },
      {
        label: { en: 'Meet your team' },
        date: { en: '19 June 2027', ro: '19 iunie 2027', es: '19 de junio de 2027' },
      },
      { label: { en: 'Go' } },
    ],
  },
  {
    key: 'bshotsdona1',
    type: 'donate',
    sentence: { en: 'Every camp is paid for by people who give.' },
  },
  {
    key: 'bshotsques1',
    type: 'questions',
    heading: { en: 'Questions' },
    items: [
      {
        question: { en: 'May I bring a phone?', es: '¿Puedo llevar el móvil?' },
        answer: { en: 'Yes. It stays in the team room during the programme.' },
      },
    ],
  },
  {
    key: 'bshotstext1',
    type: 'rich_text',
    body: {
      en: '## Before you come\n\nRead the **rules** with your team leader.\n\n- Sleep at the camp\n- Eat together',
    },
  },
  {
    key: 'bshotspeop1',
    type: 'people',
    heading: { en: 'Who to ask' },
    people: [{ name: 'Example Person', role: { en: 'Team leader', ro: 'Lider de echipă' } }],
  },
  {
    key: 'bshotscall1',
    type: 'call_to_action',
    line: { en: 'Ready to come along?', ro: 'Vii cu noi?', es: '¿Vienes con nosotros?' },
    action: { kind: 'apply' },
  },
];

/** The id of the assignment the tests give Sam for their run. */
let assignment: string | undefined;

/** The blocks that were current on each page the tests change, or `null` when it had no revision. */
const before = new Map<PageKey, Block[] | null>();

/**
 * Gives Sam the Editor's role in the organisation's scope, granted by a System Admin of the seed. Written
 * through the superuser's address, as the seed writes its assignments.
 */
async function grantEditor(): Promise<string> {
  const id = randomUUID();
  await withHomeAdmin(async (client) => {
    await client.query(
      `insert into role_assignment (id, person_id, role, scope_type, granted_by, reason, active)
       values ($1, $2, 'editor', 'org', $3, $4, true)`,
      [id, SAM_PERSON, ADMIN_PERSON, 'Example: the page editor’s browser test'],
    );
  });
  return id;
}

/** Revokes the assignment `grantEditor` made, as a System Admin revokes one. */
async function revokeEditor(id: string): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query(
      `update role_assignment set revoked_at = now(), revoked_by = $2
        where id = $1 and revoked_at is null`,
      [id, ADMIN_PERSON],
    );
  });
}

/** The current revision of a page, read through the superuser's address. */
async function current(key: PageKey): Promise<{ number: number; blocks: Block[] } | null> {
  return withHomeAdmin(async (client) => {
    const revision = await currentRevision(client, key);
    return revision === null ? null : { number: revision.number, blocks: revision.blocks };
  });
}

/** Discards the draft of a page, if it has one. */
async function discard(key: PageKey): Promise<void> {
  await withHomeAdmin(async (client) => {
    const draft = await getDraft(client, key);
    if (draft !== null) await discardDraft(client, { key, expected: draft.version });
  });
}

/** Writes `blocks` as the draft of a page, opening one when it has none, as the System Admin. */
async function writeDraft(key: PageKey, blocks: readonly Block[]): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query('begin');
    try {
      const draft = await openDraft(client, { key, personId: ADMIN_PERSON });
      await saveDraft(client, { key, blocks, expected: draft.version, personId: ADMIN_PERSON });
      await client.query('commit');
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    }
  });
}

/**
 * Notes what a page holds before the tests change it: its draft is discarded, so that the editor opens
 * without one, and the blocks of its current revision are kept. A page with no revision is given the
 * content pages' fixture, so that the history has an earlier revision to restore.
 */
async function remember(key: PageKey & keyof typeof PAGE_BLOCKS): Promise<void> {
  await discard(key);
  const found = await current(key);
  before.set(key, found === null ? null : found.blocks);
  if (found === null) await publishContent(key, PAGE_BLOCKS[key]);
}

/** Puts a page back as `remember` found it. */
async function putBack(key: PageKey): Promise<void> {
  await discard(key);
  const kept = before.get(key);
  if (kept === undefined) return;
  if (kept === null) {
    await withdrawContent(key);
    return;
  }
  const found = await current(key);
  if (found === null || JSON.stringify(found.blocks) !== JSON.stringify(kept)) {
    await publishContent(key, kept);
  }
}

/** Answers a TOTP entry for Sam, made an hour before the sign-in that follows. */
async function enrolSam(page: Page): Promise<void> {
  await setFactorEntries(page.request, FACTORS_ORIGIN, SAM.id, [
    { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
  ]);
}

/** A message of `content.*` with its parameters filled in. */
function say(key: keyof typeof en, values: Record<string, string | number> = {}): string {
  let text: string = en[key];
  for (const [name, value] of Object.entries(values)) {
    text = text.replaceAll(`{${name}}`, String(value));
  }
  return text;
}

/** The list of the parts of the page, each a link with the name of the part. */
function parts(page: Page): Locator {
  return page.getByRole('list', { name: en['website.parts'], exact: true }).getByRole('listitem');
}

/** The link that opens a part, by the name it has in the list. */
function part(page: Page, name: string): Locator {
  return parts(page).getByRole('link', { name: new RegExp(`^${name}`, 'u') });
}

/** The fields of the part that is open, by its name. */
function fields(page: Page, name: string): Locator {
  return page.getByRole('form', { name, exact: true });
}

/** The line that says what a press did; the editor has other ones, which are empty or say something else. */
function said(page: Page, key: keyof typeof en): Locator {
  return page.getByRole('status').filter({ hasText: en[key] });
}

/** The way to the question before a page is published: in the title, and on a phone at the foot. */
function publishLink(page: Page): Locator {
  return page
    .getByRole('link', { name: en['content.button.publish'], exact: true })
    .filter({ visible: true });
}

/** Opens the question and answers it: the page goes on the site now. */
async function publish(page: Page, key: PageKey): Promise<void> {
  await follow(page, publishLink(page), `${PAGES_PATH}/${key}`);
  const question = page.getByRole('dialog', {
    name: say('website.publish.title', { page: en[`content.page.${key}`] }),
    exact: true,
  });
  await expect(question).toBeVisible();
  const press = question.getByRole('button', { name: en['content.button.publish'], exact: true });
  expect((await submit(page, press)).status()).toBe(303);
  await expect(page).toHaveURL((url) => url.searchParams.get('done') === 'publish');
  await expect(said(page, 'content.done.publish')).toBeVisible();
  await expect(publishLink(page)).toHaveCount(0);
}

test.describe(`the page editor (page-editor) ${HOME_TAG}`, () => {
  test.use({ javaScriptEnabled: false });

  test.beforeAll(async () => {
    assignment = await grantEditor();
    await remember(FLOW_PAGE);
    await remember(SHOTS_PAGE);
  });

  test.afterAll(async () => {
    await putBack(FLOW_PAGE);
    await putBack(SHOTS_PAGE);
    if (assignment !== undefined) await revokeEditor(assignment);
  });

  test('an Editor adds a part, publishes it, and puts the earlier version back and publishes it', async ({
    page,
    blockedRequests,
  }, testInfo) => {
    const start = await current(FLOW_PAGE);
    if (start === null) throw new Error('The page has no current revision to start from');
    const earlier = start.number;
    const count = start.blocks.length;
    const editorPath = `${PAGES_PATH}/${FLOW_PAGE}`;
    const name = en[`content.page.${FLOW_PAGE}`];

    await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.flow));
    await enrolSam(page);
    await signIn(page, SAM, PAGES_PATH);

    // The list of pages, first of the place Website, and the way to the page's editor.
    await expect(
      page.getByRole('heading', { level: 1, name: en['panel.place.website'] }),
    ).toBeVisible();
    await follow(
      page,
      page
        .getByRole('navigation', { name: en['website.pages'], exact: true })
        .getByRole('link', { name: new RegExp(`^${name}`, 'u') }),
      editorPath,
    );
    await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
    await expect(parts(page)).toHaveCount(count);

    // Nothing waits to be published. The first change opens a draft of what is on the site: here a part is added.
    await expect(publishLink(page)).toHaveCount(0);
    await openRow(page, page.locator('#add'));
    const add = page
      .locator('#add')
      .getByRole('button', { name: en['content.type.questions'], exact: true });
    expect((await submit(page, add)).status()).toBe(303);
    await expect(page).toHaveURL((url) => url.searchParams.get('done') === 'add');
    await expect(said(page, 'content.done.add')).toBeVisible();
    // The question before typed words are left belongs to the script, which is off.
    await expect(page.locator('.pe-leave')).toHaveCount(0);

    // Its English fields: the heading, and the first question with its answer. The added part is open, with the least
    // count of items its list needs to publish, each with empty fields.
    const added = fields(page, en['content.type.questions']);
    const first = added.getByRole('group', {
      name: say('content.item.question', { number: 1 }),
      exact: true,
    });
    const heading = say('website.optional', { field: en['content.field.heading'] });
    await typeInto(page, added.getByLabel(heading, { exact: true }), ADDED.heading);
    await openRow(page, first.locator('> details'));
    await typeInto(
      page,
      first.getByLabel(en['content.field.question'], { exact: true }),
      ADDED.question,
    );
    await typeInto(
      page,
      first.getByLabel(en['content.field.answer'], { exact: true }),
      ADDED.answer,
    );
    const save = added.getByRole('button', { name: en['content.button.save'], exact: true });
    expect((await submit(page, save)).status()).toBe(303);
    await expect(page).toHaveURL((url) => url.searchParams.get('done') === 'save');
    await expect(page.locator('[data-stamp]')).toContainText(en['website.saved']);

    // Each of the three texts is in English only: Romanian lacks them, each in words beside the field's label, with the
    // English it is written from under the label.
    await follow(
      page,
      page
        .getByRole('navigation', { name: en['website.language'], exact: true })
        .locator('a[lang="ro"]'),
      editorPath,
    );
    await expect(page).toHaveURL((url) => url.searchParams.get('text') === 'ro');
    const romanian = fields(page, ADDED.heading);
    await expect(romanian.getByText(en['website.missing'], { exact: true })).toHaveCount(3);
    await expect(
      page.getByRole('link', { name: en['website.nextMissing'], exact: true }),
    ).toBeVisible();
    await openRow(
      page,
      romanian.getByRole('group', { name: ADDED.question, exact: true }).locator('> details'),
    );
    const question = romanian.getByRole('textbox', {
      name: new RegExp(`^${en['content.field.question']}`, 'u'),
    });
    await expect(question).toHaveValue('');
    await expect(question).toHaveAccessibleName(new RegExp(en['website.missing'], 'u'));
    await expect(question).toHaveAccessibleDescription(new RegExp(ADDED.question, 'u'));

    // The page is a press away on a phone. In Romanian it shows the English in the place of what is missing.
    await follow(
      page,
      page.getByRole('link', { name: en['website.toPage'], exact: true }),
      editorPath,
    );
    await expect(page).toHaveURL((url) => url.searchParams.get('show') === 'page');
    const frame = page.getByRole('main').locator('iframe');
    await expect(frame).toBeVisible();
    const source = await frame.getAttribute('src');
    expect(new URL(source ?? '', APP_ORIGIN).pathname).toBe(canvasPath(FLOW_PAGE));
    await page.goto(new URL(source ?? '', APP_ORIGIN).href);
    await expectNoScript(page);
    await expect(page.getByText(ADDED.heading, { exact: true })).toBeVisible();
    await expect(page.getByText(ADDED.question, { exact: true })).toBeVisible();

    // Back in the editor, the draft is published, once the question is answered.
    await page.goto(`${APP_ORIGIN}${editorPath}`);
    await expect(page.locator('main .rw-btn--primary').filter({ visible: true })).toHaveCount(1);
    await publish(page, FLOW_PAGE);
    const published = await current(FLOW_PAGE);
    expect(published?.number).toBe(earlier + 1);
    expect(published?.blocks.map((block) => block.type)).toEqual([
      ...start.blocks.map((block) => block.type),
      'questions',
    ]);

    // The versions have the one on the site first; the earlier one is looked at, and put back as a draft.
    await follow(
      page,
      page.getByRole('link', { name: en['website.versions'], exact: true }),
      editorPath,
    );
    const versions = page.locator('.wb-versions > li');
    await expect(versions.first()).toContainText(en['website.version.onSite']);
    await follow(page, versions.nth(1).getByRole('link'), editorPath);
    await expect(page).toHaveURL((url) => url.searchParams.get('version') === String(earlier));
    const back = page.getByRole('button', { name: en['website.restore.button'], exact: true });
    expect((await submit(page, back)).status()).toBe(303);
    await expect(page).toHaveURL(
      (url) => url.pathname === editorPath && url.searchParams.get('done') === 'restore',
    );
    await expect(said(page, 'content.done.restore')).toBeVisible();
    await expect(parts(page)).toHaveCount(count);
    await expect(part(page, ADDED.heading)).toHaveCount(0);

    // And published again: the current revision holds the earlier revision's blocks.
    await publish(page, FLOW_PAGE);
    const restored = await current(FLOW_PAGE);
    expect(restored?.number).toBe(earlier + 2);
    expect(restored?.blocks).toEqual(start.blocks);
    expect(blockedRequests).toEqual([]);
  });

  test('every screen of the editor fits each review width', async ({
    page,
    blockedRequests,
  }, testInfo) => {
    const shots = process.env['PAGE_EDITOR_SHOTS'] !== undefined;
    if (shots) await mkdir(SHOTS_DIR, { recursive: true });
    // The donate block holds a picture, whose fields are the check boxes of the editor.
    const { hero: shapes } = await homeRecord();
    await writeDraft(
      SHOTS_PAGE,
      SHOTS_BLOCKS.map((block) =>
        block.type === 'donate'
          ? { ...block, picture: { asset: shapes.id, alt: { en: 'Example shapes' } } }
          : block,
      ),
    );
    const editorPath = `${PAGES_PATH}/${SHOTS_PAGE}`;

    await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.screens));
    await enrolSam(page);
    await signIn(page, SAM, PAGES_PATH);

    // Each screen with the count of its primaries: "Publish" while a draft waits, and the one of a question alone while
    // it is asked. Beside the list stands Home, whose draft another test may have left.
    const screens = [
      ['list', PAGES_PATH, undefined],
      ['parts', editorPath, 1],
      ['steps', `${editorPath}?part=bshotsstep1`, 1],
      ['donate', `${editorPath}?part=bshotsdona1`, 1],
      ['people', `${editorPath}?part=bshotspeop1`, 1],
      ['call', `${editorPath}?part=bshotscall1`, 1],
      ['romanian', `${editorPath}?part=bshotsstep1&text=ro`, 1],
      ['page', `${editorPath}?show=page`, 1],
      ['versions', `${editorPath}?show=versions`, 0],
      ['publish', `${editorPath}?show=publish`, 1],
      ['discard', `${editorPath}?show=discard`, 0],
    ] as const;
    /** The screens whose fields are in a list of items. */
    const listed = ['steps', 'people', 'romanian'];

    /**
     * The screen rules of ruling 50 on `screen`: a control at fault has the danger colour for its border (the refused
     * save draws one); the name of the part is larger than that of an item, which is at least the size of a legend.
     */
    async function expectScreenRules(screen: string, width: number): Promise<void> {
      const at = `${screen} at ${String(width)}`;
      const rules = await screenRules(page);
      if (screen === 'refused') {
        expect(rules.invalid.length, `the controls at fault of ${at}`).toBeGreaterThan(0);
      }
      for (const control of rules.invalid) {
        expect(control.dangerValue, `the danger colour of ${at}`).not.toBe('');
        expect(control.borders, `the border of a control at fault of ${at}`).toEqual(
          Array.from({ length: 4 }, () => control.danger),
        );
      }
      if (listed.includes(screen)) {
        expect(rules.itemLegends.length, `the items of ${at}`).toBeGreaterThan(0);
      }
      if (screen === 'donate') {
        expect(rules.fieldLegends.length, `the fields' legends of ${at}`).toBeGreaterThan(0);
      }
      for (const size of [...rules.itemLegends, ...rules.fieldLegends]) {
        expect(Math.min(...rules.headings), `the name of the part, ${at}`).toBeGreaterThan(size);
      }
      for (const size of rules.fieldLegends) {
        expect(
          Math.min(...rules.itemLegends, Infinity),
          `an item's name against a legend, ${at}`,
        ).toBeGreaterThanOrEqual(size);
      }
    }

    /**
     * Checks that nothing widens the page past the viewport, that every select reaches the 44-point target, and that the
     * screen draws as many primaries as it has (ruling 37), and the screen rules of ruling 50, and saves its picture
     * when asked.
     */
    async function review(
      screen: string,
      width: number,
      primaries: number | undefined,
    ): Promise<void> {
      const asked = (await page.getByRole('dialog').count()) > 0;
      const shown = page
        .locator(asked ? 'dialog .rw-btn--primary' : 'main .rw-btn--primary')
        .filter({ visible: true });
      if (primaries === undefined) expect(await shown.count()).toBeLessThanOrEqual(1);
      else
        await expect(shown, `the primaries of ${screen} at ${String(width)}`).toHaveCount(
          primaries,
        );
      // An item is a row, closed: every one is opened, so that what it holds is measured too.
      await page.locator('main .wb-edit details').evaluateAll((rows) => {
        for (const row of rows) if (row instanceof HTMLDetailsElement) row.open = true;
      });
      await expectScreenRules(screen, width);
      const selects = await page
        .locator('main select')
        .filter({ visible: true })
        .evaluateAll((elements) =>
          elements.map((element) => element.getBoundingClientRect().height),
        );
      if (screen === 'people' || screen === 'call') {
        expect(selects.length, `the selects of ${screen}`).toBeGreaterThan(0);
      }
      for (const height of selects) {
        expect(height, `a select of ${screen} at ${String(width)}`).toBeGreaterThanOrEqual(44);
      }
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
      for (const [screen, path, primaries] of screens) {
        const response = await page.goto(`${APP_ORIGIN}${path}`);
        expect(response?.status(), `${screen} at ${String(width)}`).toBe(200);
        await review(screen, width, primaries);
      }

      // The error state of a form (§9, item 11): a save whose headline the store refuses as markup is drawn again with
      // 422, the fault beside the field and in the line above the fields, the values posted kept, and nothing stored
      // (ruling 32).
      await page.goto(`${APP_ORIGIN}${editorPath}?part=bshotshero1`);
      const opening = page.locator('#fields');
      const headline = opening.getByLabel(en['content.field.headline'], { exact: true });
      await typeInto(page, headline, '<b>Example</b>');
      const refused = await submit(
        page,
        opening.getByRole('button', { name: en['content.button.save'], exact: true }),
      );
      expect(refused.status(), `the refused save at ${String(width)}`).toBe(422);
      await expect(headline).toHaveValue('<b>Example</b>');
      await expect(headline).toHaveAttribute('aria-invalid', 'true');
      await expect(headline).toHaveAccessibleDescription(
        new RegExp(en['content.fault.markup'], 'u'),
      );
      await expect(page.getByRole('alert')).toContainText(en['content.refused.invalid']);
      await review('refused', width, 1);
    }
    expect(blockedRequests).toEqual([]);
  });

  /**
   * The fields a part has beside its texts, reached and set with the keyboard: a step's day is picked, a person's button
   * is given a subject of the contact form, and a donate block takes a picture. What was not changed is stored as it was.
   */
  test('an Editor picks the day of a step, the subject of a person’s button and the picture of a donate block', async ({
    page,
    blockedRequests,
  }, testInfo) => {
    const person = { name: 'Example Person', role: { en: 'Team leader' } };
    const words = { en: 'Before the summer', ro: 'Înainte de vară' };
    const steps = (date: { en: string; ro?: string; es?: string } | undefined): Block => ({
      key: 'bfieldstep1',
      type: 'steps',
      items: [
        { label: { en: 'Apply' }, date: words },
        { label: { en: 'Meet your team' }, ...(date === undefined ? {} : { date }) },
        { label: { en: 'Go' } },
      ],
    });
    const donate = {
      key: 'bfielddona1',
      type: 'donate',
      sentence: { en: 'Every camp is paid for by people who give.' },
    } as const satisfies Block;
    await writeDraft(SHOTS_PAGE, [
      steps(undefined),
      { key: 'bfieldpeop1', type: 'people', people: [person] },
      donate,
    ]);
    const editorPath = `${PAGES_PATH}/${SHOTS_PAGE}`;
    const drafted = async (): Promise<Block[]> =>
      (await withHomeAdmin((client) => getDraft(client, SHOTS_PAGE)))?.blocks ?? [];

    await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.fields));
    await enrolSam(page);
    await signIn(page, SAM, editorPath);

    const open = page.locator('#fields');
    const save = open.getByRole('button', { name: en['content.button.save'], exact: true });
    const all = page.getByRole('link', { name: en['website.allParts'], exact: true });

    // The day of the second step: "No day" until another is chosen, whose field is then drawn.
    await follow(page, part(page, en['content.type.steps']), editorPath);
    const second = open.getByRole('group', { name: 'Meet your team', exact: true });
    await openRow(page, second.locator('> details'));
    const when = second.getByRole('group', { name: en['content.field.date'], exact: true });
    const day = second.getByLabel(en['content.field.day'], { exact: true });
    const none = when.getByRole('radio', { name: en['content.when.none'], exact: true });
    await expect(none).toBeChecked();
    await expect(day).toBeHidden();
    await keyTo(page, none);
    for (let press = 0; press < 4; press += 1) await page.keyboard.press('ArrowRight');
    await expect(
      when.getByRole('radio', { name: en['content.when.day'], exact: true }),
    ).toBeChecked();
    await expect(day).toBeVisible();
    await enterDate(page, day, '2027-06-19');
    expect((await submit(page, save)).status()).toBe(303);
    expect((await drafted())[0]).toEqual(
      steps({ en: '19 June 2027', ro: '19 iunie 2027', es: '19 de junio de 2027' }),
    );

    // The person's button: the subjects the contact form offers, by the words it shows.
    await follow(page, all, editorPath);
    await follow(page, part(page, en['content.type.people']), editorPath);
    const member = open.getByRole('group', { name: person.name, exact: true });
    await openRow(page, member.locator('> details'));
    const contact = member.getByLabel(en['content.field.contact'], { exact: true });
    await expect(contact).toHaveValue('');
    await choose(page, contact, 'Write to the director', 'director');
    expect((await submit(page, save)).status()).toBe(303);
    expect((await drafted())[1]).toMatchObject({ people: [{ ...person, contact: 'director' }] });

    // The picture of the donate block, by the upload every picture of a block has.
    await follow(page, all, editorPath);
    await follow(page, part(page, en['content.type.donate']), editorPath);
    const image = await sharp({
      create: { width: 640, height: 480, channels: 3, background: { r: 250, g: 150, b: 50 } },
    })
      .png()
      .toBuffer();
    const file = open.locator('input[type="file"]');
    await expect(file).toHaveAccessibleName(new RegExp(`^${en['content.field.picture']}`, 'u'));
    await file.setInputFiles({ name: 'example.png', mimeType: 'image/png', buffer: image });
    const send = open.getByRole('button', { name: en['content.button.upload'], exact: true });
    expect((await submit(page, send)).status()).toBe(303);
    await expect(page).toHaveURL((url) => url.searchParams.get('done') === 'upload');
    const pictured = (await drafted())[2];
    expect(pictured).toMatchObject({ ...donate, picture: { alt: { en: '' } } });

    // A save of the part with nothing changed keeps its picture.
    expect((await submit(page, save)).status()).toBe(303);
    expect((await drafted())[2]).toEqual(pictured);
    expect(blockedRequests).toEqual([]);
  });

  /**
   * The rules of the page in the frame (rulings 41 and 50) that only a drawn page shows, at 375 points: a picture held to
   * the column, the markers of a rich text's list, the monogram of a person without a picture on a tile of 80 points, a
   * call to action of 44 points. It is opened by itself here: in the frame the runner's browser lets nothing be measured.
   */
  test('the page in the frame holds its pictures to the column, marks a list and draws the monogram on a tile', async ({
    page,
    blockedRequests,
  }, testInfo) => {
    const { hero } = await homeRecord();
    await writeDraft(SHOTS_PAGE, [
      {
        key: 'bsheethero1',
        type: 'hero',
        headline: { en: 'Example rules with a picture' },
        picture: { asset: hero.id, alt: { en: 'Example shapes on an orange ground' } },
      },
      {
        key: 'bsheettext1',
        type: 'rich_text',
        body: { en: 'What to bring:\n\n- A sleeping bag\n- A water bottle' },
      },
      {
        key: 'bsheetpeop1',
        type: 'people',
        heading: { en: 'Who to ask' },
        people: [{ name: 'Example Person', role: { en: 'Team leader' } }],
      },
      {
        key: 'bsheetcall1',
        type: 'call_to_action',
        line: { en: 'Other ways to help' },
        action: { kind: 'link', label: { en: 'Give' }, href: '/give' },
      },
    ]);

    await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.sheet));
    await enrolSam(page);
    await signIn(page, SAM, PAGES_PATH);

    await page.setViewportSize({ width: 375, height: 667 });
    const canvas = await page.goto(`${APP_ORIGIN}${canvasPath(SHOTS_PAGE)}`);
    expect(canvas?.status()).toBe(200);
    await expectNoScript(page);

    // The hero's picture is 2560 pixels wide: within the column, it is drawn no wider than the blocks.
    const column = await page.locator('.cv-page').evaluate((element) => {
      const box = element.getBoundingClientRect();
      return { left: box.left, right: box.right };
    });
    const pictures = await page.locator('.cv-page img').evaluateAll((elements) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect();
        return { left: box.left, right: box.right };
      }),
    );
    expect(pictures.length, 'the pictures the page draws').toBeGreaterThan(0);
    for (const picture of pictures) {
      expect(picture.left, 'the left edge of a picture').toBeGreaterThanOrEqual(column.left - 0.5);
      expect(picture.right, 'the right edge of a picture').toBeLessThanOrEqual(column.right + 0.5);
    }

    // The list of the rich text is marked.
    const markers = await page
      .locator('.cv-page ul.list-disc')
      .evaluateAll((elements) =>
        elements.map((element) => getComputedStyle(element).listStyleType),
      );
    expect(markers).toEqual(['disc']);

    // The person without a picture: the monogram on a tile of 80 points.
    const tiles = await page
      .locator(".cv-page li > span[aria-hidden='true']:not([data-icon])")
      .evaluateAll((elements) =>
        elements.map((element) => {
          const box = element.getBoundingClientRect();
          return { width: box.width, height: box.height };
        }),
      );
    expect(tiles).toHaveLength(1);
    for (const tile of tiles) {
      expect(tile.width, 'the width of the monogram').toBeCloseTo(80, 0);
      expect(tile.height, 'the height of the monogram').toBeCloseTo(80, 0);
    }

    // The call to action: a button of 44 points.
    const calls = await page
      .locator('.cv-page a.rw-btn')
      .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
    expect(calls.length, 'the calls to action of the page').toBeGreaterThan(0);
    for (const height of calls) {
      expect(height, 'the height of a call to action').toBeGreaterThanOrEqual(44);
    }
    expect(blockedRequests).toEqual([]);
  });
});
