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
  enterDate,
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

// docs/slices/P1-04.md, part 2, acceptance test 37: an Editor opens a draft of a page, adds a block, fills
// its English fields, sees the markers for Romanian and Spanish, previews it, publishes it, restores the
// earlier revision from the history and publishes that, in WebKit on a phone, with script turned off in the
// browser and every control reached and pressed with the keyboard (decision 24, ruling 37). The second
// test draws each screen of the editor at the review widths of docs/plan/05-design.md §10 and checks the
// rules of ruling 37 that a page can be measured for; with `PAGE_EDITOR_SHOTS` set it also saves a picture
// of each for the design pass (gate 8).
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

const PAGES_PATH = '/admin/pages';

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

/** The block the first test adds, in English only. */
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
      { label: { en: 'Age', ro: 'Vârsta' }, value: { en: 'Over 16', ro: 'Peste 16 ani' } },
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

/** The heading of a block's card: its type and its place. */
function blockHeading(type: Block['type'], place: number): string {
  return say('content.block.heading', { type: en[`content.type.${type}`], place });
}

/** A block's card, by the heading of its type and place. */
function card(page: Page, type: Block['type'], place: number): Locator {
  return page.getByRole('region', { name: blockHeading(type, place), exact: true });
}

/**
 * The editor of a draft has a script, the one that asks before typed text is left (docs/slices/P1-22.md, repair 8). It
 * is turned off here: no question is on the page, and each block says that it is saved before another is opened.
 */
async function expectLeavingScript(page: Page): Promise<void> {
  await expect(page.locator('main script')).toHaveCount(1);
  await expect(page.locator('.pe-leave')).toHaveCount(0);
  const blocks = page.locator('section.pe-block');
  await expect(blocks.getByText(en['content.leave.alone'], { exact: true })).toHaveCount(
    await blocks.count(),
  );
}

/**
 * Opens the views of the page with the keyboard: its editor, its preview and its history stand on the line of the title,
 * and on a phone behind one button with the name of the page drawn (docs/slices/P1-23.md, section 3, "Views").
 */
async function openViews(page: Page): Promise<void> {
  await keyTo(page, page.locator('button.sh-views-button'));
  await page.keyboard.press('Enter');
}

/** The status line of `?done` (ruling 32). */
function statusLine(page: Page): Locator {
  return page.getByRole('status');
}

/** A text in three languages, by its legend, inside `scope`. */
function translated(scope: Locator, legend: string): Locator {
  return scope.getByRole('group', { name: legend, exact: true });
}

/** The English field of a text in three languages. */
function english(group: Locator): Locator {
  return group.getByLabel(en['content.language.en'], { exact: true });
}

/**
 * Reaches a select with the keyboard and chooses the option whose label is `label` by typing it, as a
 * person does on a focused menu; the value it then holds is checked.
 */
async function choose(page: Page, select: Locator, label: string, value: string): Promise<void> {
  await keyTo(page, select);
  await page.keyboard.type(label);
  await expect(select).toHaveValue(value);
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

  test('an Editor adds a block, publishes it, and restores and publishes the earlier revision', async ({
    page,
    blockedRequests,
  }, testInfo) => {
    const start = await current(FLOW_PAGE);
    if (start === null) throw new Error('The page has no current revision to start from');
    const earlier = start.number;
    const count = start.blocks.length;
    const last = start.blocks.at(-1);
    if (last === undefined) throw new Error('The page’s current revision holds no block');
    const editorPath = `${PAGES_PATH}/${FLOW_PAGE}`;
    const historyPath = `${editorPath}/history`;

    await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.flow));
    await enrolSam(page);
    await signIn(page, SAM, PAGES_PATH);

    // The list of pages, first of the place Website, and the way to the page's editor.
    await expect(
      page.getByRole('heading', { level: 1, name: en['panel.place.website'] }),
    ).toBeVisible();
    await expectNoScript(page);
    await follow(
      page,
      page
        .getByRole('main')
        .getByRole('link', { name: en[`content.page.${FLOW_PAGE}`], exact: true }),
      editorPath,
    );

    // Without a draft, "Edit this page" is the one primary action; it opens a draft of the current revision.
    await expectNoScript(page);
    const currentLine = say('content.editor.current', { number: earlier, time: '' });
    await expect(page.getByText(currentLine.slice(0, currentLine.indexOf(',') + 1))).toBeVisible();
    const open = page.getByRole('button', { name: en['content.button.open'] });
    await expect(page.locator('main .rw-btn--primary')).toHaveCount(1);
    await expect(open).toHaveClass(/rw-btn--primary/u);
    expect((await submit(page, open)).status()).toBe(303);
    await expect(page).toHaveURL((url) => url.searchParams.get('done') === 'open');
    await expect(statusLine(page)).toHaveText(en['content.done.open']);
    await expect(page.locator('section.pe-block')).toHaveCount(count);

    // A block of questions, added after the last block.
    const lastCard = card(page, last.type, count);
    await openRow(page, lastCard.locator('> details'));
    await openRow(page, lastCard.locator('details.mk-fold').last());
    await choose(
      page,
      lastCard.getByLabel(en['content.add.after']),
      en['content.type.questions'],
      'questions',
    );
    expect(
      (
        await submit(page, lastCard.getByRole('button', { name: en['content.button.add'] }))
      ).status(),
    ).toBe(303);
    await expect(page).toHaveURL((url) => url.searchParams.get('done') === 'add');
    await expect(statusLine(page)).toHaveText(en['content.done.add']);
    await expectLeavingScript(page);

    // Its English fields: the heading, and the first question with its answer.
    const added = card(page, 'questions', count + 1);
    await expect(added).toBeVisible();
    // An added block holds the least count of items its list needs to publish, each with empty fields.
    const firstItem = added.getByRole('group', {
      name: say('content.item.question', { number: 1 }),
      exact: true,
    });
    await typeInto(page, english(translated(added, en['content.field.heading'])), ADDED.heading);
    await openRow(page, firstItem.locator('> details'));
    await typeInto(
      page,
      english(translated(firstItem, en['content.field.question'])),
      ADDED.question,
    );
    await typeInto(page, english(translated(firstItem, en['content.field.answer'])), ADDED.answer);
    expect(
      (await submit(page, added.getByRole('button', { name: en['content.button.save'] }))).status(),
    ).toBe(303);
    await expect(page).toHaveURL((url) => url.searchParams.get('done') === 'save');
    await expect(statusLine(page)).toHaveText(en['content.done.save']);

    // The markers: each of the three texts is in English only, so Romanian and Spanish are missing from
    // each, in words beside the field's label.
    const saved = card(page, 'questions', count + 1);
    const romanian = say('content.marker.missing', { language: en['content.language.ro'] });
    const spanish = say('content.marker.missing', { language: en['content.language.es'] });
    await expect(saved.getByText(romanian, { exact: true })).toHaveCount(3);
    await expect(saved.getByText(spanish, { exact: true })).toHaveCount(3);
    await openRow(page, saved.locator('> details'));
    const storedItem = saved.getByRole('group', {
      name: say('content.item.question', { number: 1 }),
      exact: true,
    });
    await openRow(page, storedItem.locator('> details'));
    const question = translated(storedItem, en['content.field.question']);
    await expect(english(question)).toHaveValue(ADDED.question);
    await openTranslations(page, question);
    await expect(
      question.getByLabel(new RegExp(`^${en['content.language.ro']}`, 'u')),
    ).toHaveAccessibleName(new RegExp(romanian, 'u'));

    // While a block is open its own Save stands in the place of the page's bar: the row is closed again, and
    // the bar with the preview is back.
    const row = saved.locator('> details');
    await keyTo(page, row.locator('> summary'));
    await page.keyboard.press('Enter');
    await expect(row).not.toHaveAttribute('open');

    // The preview of the draft in English shows the block; in Romanian it shows the English in its place.
    await follow(
      page,
      page.locator('.pk-savebar').getByRole('link', { name: en['content.editor.preview'] }),
      `${editorPath}/preview`,
    );
    await expectNoScript(page);
    // The band's own word: the panel names the tab and the trail's last step "Preview" too.
    await expect(page.locator('main .pv-band .pv-tag')).toHaveText(en['content.preview.tag']);
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: say('content.preview.title', { page: en[`content.page.${FLOW_PAGE}`] }),
      }),
    ).toBeVisible();
    await expect(page.getByText(ADDED.heading, { exact: true })).toBeVisible();
    await expect(page.getByText(ADDED.question, { exact: true })).toBeVisible();
    // The band is drawn in the preview's language, so its links to the other languages are found by the
    // language they lead to.
    await follow(page, page.locator('main nav a[hreflang="ro"]'), `${editorPath}/preview`);
    await expect(page).toHaveURL((url) => url.searchParams.get('lang') === 'ro');
    await expect(page.getByText(ADDED.question, { exact: true })).toBeVisible();
    await expectNoScript(page);
    await follow(page, page.locator('main nav a[hreflang="en"]'), `${editorPath}/preview`);
    await expect(page).toHaveURL((url) => url.searchParams.get('lang') === 'en');

    // Back in the editor, the draft is published.
    await follow(
      page,
      page.getByRole('main').getByRole('link', { name: say('content.back.editor') }),
      editorPath,
    );
    const publish = page.getByRole('button', { name: en['content.button.publish'] });
    await expect(page.locator('main .rw-btn--primary').filter({ visible: true })).toHaveCount(1);
    await expect(publish).toHaveClass(/rw-btn--primary/u);
    expect((await submit(page, publish)).status()).toBe(303);
    await expect(page).toHaveURL((url) => url.searchParams.get('done') === 'publish');
    await expect(statusLine(page)).toHaveText(en['content.done.publish']);
    const published = await current(FLOW_PAGE);
    expect(published?.number).toBe(earlier + 1);
    expect(published?.blocks.map((block) => block.type)).toEqual([
      ...start.blocks.map((block) => block.type),
      'questions',
    ]);
    await expect(page.getByRole('button', { name: en['content.button.open'] })).toBeVisible();

    // The history lists the new revision first; the earlier one is restored into a new draft.
    await openViews(page);
    await follow(
      page,
      page
        .getByRole('main')
        .getByRole('navigation', { name: en['panel.views'], exact: true })
        .getByRole('link', { name: en['panel.page.history'], exact: true }),
      historyPath,
    );
    await expectNoScript(page);
    // Below 600 pixels the row of column names is hidden, so the first row of revisions is the first row
    // that holds a revision's number.
    const rows = page.getByRole('row').filter({ has: page.getByRole('rowheader') });
    await expect(rows.first().getByRole('rowheader')).toHaveText(
      say('content.history.currentNumber', { number: earlier + 1 }),
    );
    const revision = rows.filter({
      has: page.getByRole('rowheader', {
        name: say('content.history.number', { number: earlier }),
        exact: true,
      }),
    });
    await expect(revision).toHaveCount(1);
    expect(
      (
        await submit(page, revision.getByRole('button', { name: en['content.button.restore'] }))
      ).status(),
    ).toBe(303);
    await expect(page).toHaveURL(
      (url) => url.pathname === editorPath && url.searchParams.get('done') === 'restore',
    );
    await expect(statusLine(page)).toHaveText(en['content.done.restore']);
    await expectLeavingScript(page);
    await expect(page.locator('section.pe-block')).toHaveCount(count);
    await expect(card(page, 'questions', count + 1)).toHaveCount(0);

    // And published again: the current revision holds the earlier revision's blocks.
    expect(
      (
        await submit(page, page.getByRole('button', { name: en['content.button.publish'] }))
      ).status(),
    ).toBe(303);
    await expect(page).toHaveURL((url) => url.searchParams.get('done') === 'publish');
    await expect(statusLine(page)).toHaveText(en['content.done.publish']);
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
    const found = await current(SHOTS_PAGE);
    if (found === null) throw new Error('The page has no current revision to preview');
    const editorPath = `${PAGES_PATH}/${SHOTS_PAGE}`;

    await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.screens));
    await enrolSam(page);
    await signIn(page, SAM, PAGES_PATH);

    const screens = [
      ['list', PAGES_PATH, 0],
      ['editor', editorPath, 1],
      ['preview', `${editorPath}/preview?revision=draft&lang=ro`, 0],
      ['revision', `${editorPath}/preview?revision=${String(found.number)}&lang=en`, 0],
      ['history', `${editorPath}/history`, 0],
    ] as const;

    /**
     * The screen rules of ruling 50 on `screen`: a control at fault has the danger colour for its border
     * (the refused save draws one); a block's heading is larger than an item's legend, which is at least
     * the size of a field's legend; at 1280 a label with the marker of a missing translation is as tall
     * as the label beside it without one; a cell of the list or the history sits in the middle of its row;
     * the label of "remove when saved" is set at the size of the other labels.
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
      if (screen === 'editor' || screen === 'refused') {
        expect(rules.itemLegends.length, `the items of ${at}`).toBeGreaterThan(0);
        expect(rules.fieldLegends.length, `the fields' legends of ${at}`).toBeGreaterThan(0);
        expect(
          Math.min(...rules.headings),
          `a block's heading against an item's legend, ${at}`,
        ).toBeGreaterThan(Math.max(...rules.itemLegends));
        expect(
          Math.min(...rules.itemLegends),
          `an item's legend against a field's legend, ${at}`,
        ).toBeGreaterThanOrEqual(Math.max(...rules.fieldLegends));
        expect(rules.checks.length, `the check boxes of ${at}`).toBeGreaterThan(0);
        if (width === 1280) {
          expect(rules.markedLabels.length, `the labels with a marker of ${at}`).toBeGreaterThan(0);
        }
      }
      if (width === 1280) {
        for (const { marked, plain } of rules.markedLabels) {
          expect(marked, `a label with a marker against one without, ${at}`).toBeCloseTo(plain, 1);
        }
      }
      if (screen === 'list' || screen === 'history') {
        expect(rules.cells.length, `the cells of ${at}`).toBeGreaterThan(0);
      }
      for (const align of rules.cells) expect(align, `a cell of ${at}`).toBe('middle');
      const [label] = rules.labels;
      for (const check of rules.checks) {
        expect(check, `the label of a check box against a field's label, ${at}`).toBe(label);
      }
    }

    /**
     * Checks that nothing widens the page past the viewport, that every select reaches the 44-point
     * target, and that the screen draws as many primaries as it has (ruling 37: "Publish" on the editor
     * with a draft, none on a screen without an action of its own), and the screen rules of ruling 50, and
     * saves its picture when asked.
     */
    async function review(screen: string, width: number, primaries: number): Promise<void> {
      if (screen === 'editor' || screen === 'refused') await expectLeavingScript(page);
      else await expectNoScript(page);
      // The primaries are those of the screen as it opens, its rows closed: an open block has its own Save as
      // the primary one, and the page's Publish leaves meanwhile. A preview draws the page as the site does,
      // with the page's own primary action (its call to action): only the editor's frame and band are counted.
      await expect(
        page.locator('main .rw-btn--primary:not(.pv-page *)').filter({ visible: true }),
        `the primaries of ${screen} at ${String(width)}`,
      ).toHaveCount(primaries);
      // A block and an item are rows, closed: every one is opened, so that what it holds is measured too.
      await page.locator('main section.pe-block details').evaluateAll((rows) => {
        for (const row of rows) if (row instanceof HTMLDetailsElement) row.open = true;
      });
      await expectScreenRules(screen, width);
      const selects = await page
        .locator('main select')
        .evaluateAll((elements) =>
          elements.map((element) => element.getBoundingClientRect().height),
        );
      for (const height of selects) {
        expect(height, `a select of ${screen} at ${String(width)}`).toBeGreaterThanOrEqual(44);
      }
      // A table becomes cards, and a field its column, rather than widening the page.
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

      // The error state of a form (§9, item 11): a save whose headline the store refuses as markup is
      // drawn again with 422, the fault beside the field and in the line above the blocks, the values
      // posted kept, and nothing stored (ruling 32).
      await page.goto(`${APP_ORIGIN}${editorPath}`);
      const hero = card(page, 'hero', 1);
      const headline = english(translated(hero, en['content.field.headline']));
      await openRow(page, hero.locator('> details'));
      await typeInto(page, headline, '<b>Example</b>');
      const refused = await submit(
        page,
        hero.getByRole('button', { name: en['content.button.save'] }),
      );
      expect(refused.status(), `the refused save at ${String(width)}`).toBe(422);
      const kept = english(translated(card(page, 'hero', 1), en['content.field.headline']));
      await expect(kept).toHaveValue('<b>Example</b>');
      await expect(kept).toHaveAttribute('aria-invalid', 'true');
      await expect(kept).toHaveAccessibleDescription(new RegExp(en['content.fault.markup'], 'u'));
      await expect(page.getByRole('alert')).toContainText(en['content.refused.invalid']);
      await review('refused', width, 1);
    }
    expect(blockedRequests).toEqual([]);
  });

  /**
   * The fields a block has beside its texts, reached and set with the keyboard: a step's day is picked, a
   * person's button is given a subject of the contact form, and a donate block takes a picture. What was not
   * changed is stored as it was.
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
    await expectLeavingScript(page);

    // The day of the second step: "No day" until another is chosen, whose field is then drawn.
    const stepsCard = card(page, 'steps', 1);
    await openRow(page, stepsCard.locator('> details'));
    const second = stepsCard.getByRole('group', {
      name: say('content.item.step', { number: 2 }),
      exact: true,
    });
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
    const save = (scope: Locator) => scope.getByRole('button', { name: en['content.button.save'] });
    expect((await submit(page, save(stepsCard))).status()).toBe(303);
    expect((await drafted())[0]).toEqual(
      steps({ en: '19 June 2027', ro: '19 iunie 2027', es: '19 de junio de 2027' }),
    );

    // The person's button: the subjects the contact form offers, by the words it shows.
    const peopleCard = card(page, 'people', 2);
    await openRow(page, peopleCard.locator('> details'));
    const member = peopleCard.getByRole('group', {
      name: say('content.item.person', { number: 1 }),
      exact: true,
    });
    await openRow(page, member.locator('> details'));
    const contact = member.getByLabel(en['content.field.contact'], { exact: true });
    await expect(contact).toHaveValue('');
    await choose(page, contact, 'Write to the director', 'director');
    expect((await submit(page, save(peopleCard))).status()).toBe(303);
    expect((await drafted())[1]).toMatchObject({ people: [{ ...person, contact: 'director' }] });

    // The picture of the donate block, by the upload every picture of a block has.
    const donateCard = card(page, 'donate', 3);
    await openRow(page, donateCard.locator('> details'));
    const image = await sharp({
      create: { width: 640, height: 480, channels: 3, background: { r: 250, g: 150, b: 50 } },
    })
      .png()
      .toBuffer();
    await donateCard
      .getByLabel(en['content.picture.file'], { exact: true })
      .setInputFiles({ name: 'example.png', mimeType: 'image/png', buffer: image });
    expect(
      (
        await submit(page, donateCard.getByRole('button', { name: en['content.button.upload'] }))
      ).status(),
    ).toBe(303);
    await expect(page).toHaveURL((url) => url.searchParams.get('done') === 'upload');
    const pictured = (await drafted())[2];
    expect(pictured).toMatchObject({ ...donate, picture: { alt: { en: '' } } });

    // A save of the block with nothing changed keeps its picture.
    const again = card(page, 'donate', 3);
    await openRow(page, again.locator('> details'));
    expect((await submit(page, save(again))).status()).toBe(303);
    expect((await drafted())[2]).toEqual(pictured);
    expect(blockedRequests).toEqual([]);
  });

  /**
   * The rules of the preview's sheet (ruling 41 and 50) and of the history's cards (ruling 37) that only a
   * drawn page shows, at 375 points: a picture held to the column, the markers of a rich text's list, the
   * monogram of a person without a picture on a tile of 80 points, a call to action of 44 points; and the
   * history's revisions as cards, its row of column names hidden, which at 1280 points is a table.
   */
  test('the preview holds its pictures to the column, marks a list, draws the monogram on a tile, and the history is cards below 600 pixels', async ({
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
    const editorPath = `${PAGES_PATH}/${SHOTS_PAGE}`;

    await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.sheet));
    await enrolSam(page);
    await signIn(page, SAM, PAGES_PATH);

    await page.setViewportSize({ width: 375, height: 667 });
    const preview = await page.goto(`${APP_ORIGIN}${editorPath}/preview?revision=draft&lang=en`);
    expect(preview?.status()).toBe(200);
    await expectNoScript(page);

    // The hero's picture is 2560 pixels wide: within the column, it is drawn no wider than the blocks.
    const column = await page.locator('.pv-page').evaluate((element) => {
      const box = element.getBoundingClientRect();
      return { left: box.left, right: box.right };
    });
    const pictures = await page.locator('.pv-page img').evaluateAll((elements) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect();
        return { left: box.left, right: box.right };
      }),
    );
    expect(pictures.length, 'the pictures the preview draws').toBeGreaterThan(0);
    for (const picture of pictures) {
      expect(picture.left, 'the left edge of a picture').toBeGreaterThanOrEqual(column.left - 0.5);
      expect(picture.right, 'the right edge of a picture').toBeLessThanOrEqual(column.right + 0.5);
    }

    // The list of the rich text is marked.
    const markers = await page
      .locator('.pv-page ul.list-disc')
      .evaluateAll((elements) =>
        elements.map((element) => getComputedStyle(element).listStyleType),
      );
    expect(markers).toEqual(['disc']);

    // The person without a picture: the monogram on a tile of 80 points.
    const tiles = await page
      .locator(".pv-page li > span[aria-hidden='true']:not([data-icon])")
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
      .locator('.pv-page a.rw-btn')
      .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
    expect(calls.length, 'the calls to action of the preview').toBeGreaterThan(0);
    for (const height of calls) {
      expect(height, 'the height of a call to action').toBeGreaterThanOrEqual(44);
    }

    // The history below 600 pixels: each revision a row of lines, a name and its value, the column names hidden.
    const history = await page.goto(`${APP_ORIGIN}${editorPath}/history`);
    expect(history?.status()).toBe(200);
    const table = page.getByRole('main').locator('table');
    await expect(table.locator('thead')).toBeHidden();
    const cells = await table
      .locator('tbody td')
      .evaluateAll((elements) => elements.map((element) => getComputedStyle(element).display));
    expect(cells.length, 'the cells of the history').toBeGreaterThan(0);
    for (const display of cells) expect(display, 'a cell of a card').toBe('flex');

    // The control: at 1280 pixels the history is a table with its row of column names.
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(table.locator('thead')).toBeVisible();
    const wide = await table
      .locator('tbody td')
      .evaluateAll((elements) => elements.map((element) => getComputedStyle(element).display));
    for (const display of wide) expect(display, 'a cell of the table').toBe('table-cell');
    expect(blockedRequests).toEqual([]);
  });
});
