import type { APIRequestContext, Locator, Page } from '@playwright/test';

import type { Block } from '@platform/content/blocks';
import { readSchedule } from '@platform/content/schedule';
import { currentRevision, getDraft, openDraft, saveDraft } from '@platform/content/store';
import { SEED_PEOPLE } from '@platform/db/seed/data';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { a11yViolations } from '../support/a11y.ts';
import { setFactorEntries } from '../support/fake-factors.ts';
import { expect, test } from '../support/fixtures.ts';
import { withHomeAdmin } from '../support/home-fixture.ts';
import { publishContent } from '../support/pages-fixture.ts';
import { watchRefusals } from '../support/policy.ts';
import {
  clientHeaders,
  FACTORS_ORIGIN,
  type FakeAccount,
  FAKE_IDP,
  HOME_TAG,
  WEB_HOME_ORIGIN,
} from '../support/servers.ts';
import {
  endProviderSessions,
  follow,
  keyTo,
  signIn,
  submit,
  typeInto,
} from '../support/staff-browser.ts';

// docs/slices/P1-04.md, docs/slices/P2-10.md and docs/slices/P1-22.md, 3.8: what the page editor does not let happen, with
// its script on. What is typed is saved by itself; another person's change to another part of the page is taken in, and
// one to the same part is never written over: both are shown, and one is chosen. A draft is thrown away only after a
// question, and the site keeps its revision; nothing of a draft is public before it is published, and one without its
// English is not published; a page that waits for its day is not saved by itself, and loses that day when it changes.
// What is typed there is asked about before it is left, by a link, by another form, by Back and by loading the page
// again (repair 8); and words typed without a signal stay, and are saved once it is back.
//
// Tagged `@home`: the tests write the home database. Signed in as Ana, the System Admin of the seed, on the page
// `terms`; each test starts from one published block and a draft of it, and every revision made here is taken
// away after the test. What a person does in the editor otherwise is page-editor.spec.ts's.

function account(id: string): FakeAccount {
  const found = FAKE_IDP.users.find((user) => user.id === id);
  if (found === undefined) throw new Error(`No stand-in account ${id}`);
  return found;
}

const ANA = account('user-ana');

function personOf(sub: string): string {
  const found = SEED_PEOPLE.find((person) => person.accountSub === sub);
  if (found === undefined) throw new Error(`The seed links no person to ${sub}`);
  return found.id;
}

/** Whoever saves the draft while Ana has it open. */
const OTHER_PERSON = personOf('user-sam');

const KEY = 'terms';
const PATH = `/website/${KEY}`;
/** The page with its parts, and with the part of the questions open. */
const EDITOR = `${PATH}?lang=en`;
const PART = `${PATH}?part=be2eeditor1&lang=en`;
const PUBLIC = `${WEB_HOME_ORIGIN}/${KEY}?lang=en`;
const DRAFT_HEADING = 'Example questions, as drafted';
const PUBLIC_HEADING = 'Example questions, as published';
const QUESTION = 'Is this an example?';

const CLIENT = {
  typing: 114,
  frame: 129,
  clash: 248,
  discard: 249,
  publish: 250,
  schedule: 251,
  leaving: 116,
  loading: 118,
  signal: 120,
  ended: 122,
} as const;

/** One part of questions under `heading`. */
function questions(heading: string): Block[] {
  return [
    {
      key: 'be2eeditor1',
      type: 'questions',
      heading: { en: heading },
      items: [
        {
          question: { en: QUESTION },
          answer: { en: 'Yes, written for a browser test.' },
        },
      ],
    },
  ];
}

/** A second part, for the tests in which two are changed or moved. */
const NOTE: Block = {
  key: 'be2eeditor2',
  type: 'rich_text',
  body: { en: 'Example words under the questions.' },
};

let revisionBefore = 0;

/** Takes away every revision of the page made after the tests began, its draft and its schedule with them. */
async function putBack(): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query('begin');
    try {
      // The guard refuses to remove a published revision: it is off for this statement and on again, `always`,
      // as the migration leaves it.
      await client.query('alter table page_revision disable trigger page_revision_guard_row');
      await client.query(
        `delete from page_revision r using page p
          where p.id = r.page_id and p.key = $1 and (r.status = 'draft' or r.number > $2)`,
        [KEY, revisionBefore],
      );
      await client.query('alter table page_revision enable always trigger page_revision_guard_row');
      await client.query('commit');
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    }
  });
}

/** Saves `blocks` as the draft of the page in the name of another person, opening one when there is none. */
async function saveAsOther(blocks: readonly Block[]): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query('begin');
    try {
      const draft = await openDraft(client, { key: KEY, personId: OTHER_PERSON });
      await saveDraft(client, {
        key: KEY,
        blocks,
        expected: draft.version,
        personId: OTHER_PERSON,
      });
      await client.query('commit');
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    }
  });
}

/** The heading of the block of questions in the draft, or null without a draft. */
async function draftHeading(): Promise<string | null> {
  const draft = await withHomeAdmin((client) => getDraft(client, KEY));
  const block = draft?.blocks[0];
  return block?.type === 'questions' ? (block.heading?.en ?? '') : null;
}

/** Signs Ana in, with an authenticator enrolled an hour before, at `path`. */
async function asAna(
  page: Page,
  request: APIRequestContext,
  client: number,
  path = PART,
): Promise<void> {
  await page.context().setExtraHTTPHeaders(clientHeaders(client));
  await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, [
    { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
  ]);
  await signIn(page, ANA, path);
}

/** The fields of the part that is open. */
function fields(page: Page): Locator {
  return page.locator('#fields');
}

/** The English heading of the questions. */
function headingField(page: Page): Locator {
  const name = en['website.optional'].replace('{field}', en['content.field.heading']);
  return fields(page).getByLabel(name, { exact: true });
}

/** The English of the part's one question; its item, the first of the list, is drawn open. */
function questionField(page: Page): Locator {
  return fields(page)
    .getByLabel(en['content.field.question'], { exact: true })
    .filter({ visible: true })
    .first();
}

/** The line of the title that says when the page was saved. */
function stamp(page: Page): Locator {
  return page.locator('[data-stamp]');
}

/** The line that says what a press did. */
function said(page: Page, key: keyof typeof en): Locator {
  return page.getByRole('status').filter({ hasText: en[key] });
}

function button(scope: Page | Locator, key: keyof typeof en): Locator {
  return scope.getByRole('button', { name: en[key], exact: true });
}

function link(scope: Page | Locator, key: keyof typeof en): Locator {
  return scope.getByRole('link', { name: en[key], exact: true }).filter({ visible: true });
}

function question(page: Page, name: string): Locator {
  return page.getByRole('dialog', { name, exact: true });
}

/** Opens the question before the page is published. */
async function askPublish(page: Page): Promise<Locator> {
  await follow(page, link(page, 'content.button.publish'), PATH);
  const sheet = question(
    page,
    en['website.publish.title'].replace('{page}', en[`content.page.${KEY}`]),
  );
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Gives the page a day, two days from now, in the question before it is published; the moment, to the minute. */
async function giveDay(page: Page): Promise<string> {
  const sheet = await askPublish(page);
  const now = sheet.getByRole('radio', { name: en['website.publish.now'], exact: true });
  await keyTo(page, now);
  await page.keyboard.press('ArrowDown');
  await expect(
    sheet.getByRole('radio', { name: en['website.publish.day'], exact: true }),
  ).toBeChecked();
  // The control takes the hour of whoever types it, which is the runner's zone here.
  const at = new Date(Date.now() + 2 * 86_400_000);
  const typed = await page.evaluate(
    (moment) => new Date(moment - new Date(moment).getTimezoneOffset() * 60_000).toISOString(),
    at.getTime(),
  );
  await sheet
    .getByLabel(en['website.publish.at'], { exact: true })
    .fill(typed.slice(0, 'YYYY-MM-DDTHH:MM'.length));
  await submit(page, button(sheet, 'content.button.publish'));
  await expect(said(page, 'content.done.schedule')).toBeVisible();
  return at.toISOString().slice(0, 'YYYY-MM-DDTHH:MM'.length);
}

/** The question before the typed words of the questions are left, once it is open. */
function leaving(page: Page, name = DRAFT_HEADING): Locator {
  return question(page, en['content.leave.title'].replace('{part}', name));
}

/** Presses one of the three answers of the question with the keyboard. */
async function answer(
  page: Page,
  key: 'content.leave.drop' | 'content.leave.keep' | 'content.button.save',
): Promise<void> {
  await press(page, button(leaving(page), key));
}

/** Reaches a control with the keyboard and presses Enter on it. */
async function press(page: Page, control: Locator): Promise<void> {
  await keyTo(page, control);
  await page.keyboard.press('Enter');
}

test.describe('what the page editor refuses and asks', { tag: HOME_TAG }, () => {
  test.beforeAll(async () => {
    const found = await withHomeAdmin((client) => currentRevision(client, KEY));
    revisionBefore = found?.number ?? 0;
  });

  test.beforeEach(async ({ request }) => {
    await endProviderSessions(request);
    await putBack();
    await publishContent(KEY, questions(PUBLIC_HEADING));
    await saveAsOther(questions(DRAFT_HEADING));
  });

  test.afterEach(async ({ request }) => {
    await putBack();
    await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, []);
    await endProviderSessions(request);
  });

  test('what is typed is saved by itself, beside another person’s change to another part', async ({
    page,
    request,
  }) => {
    await saveAsOther([...questions(DRAFT_HEADING), NOTE]);
    await asAna(page, request, CLIENT.typing);
    await typeInto(page, headingField(page), 'Typed and kept');
    await expect.poll(draftHeading).toBe('Typed and kept');
    await expect(stamp(page)).toHaveText(
      new RegExp(`^\\s*${en['website.saved']} \\d\\d:\\d\\d\\s*$`),
    );

    // The other part is saved by somebody else meanwhile: the next save of this one leaves it as they wrote it.
    const theirs = { ...NOTE, body: { en: 'Changed by another hand.' } };
    await saveAsOther([...questions('Typed and kept'), theirs]);
    await typeInto(page, headingField(page), 'Typed after the other');
    await expect.poll(draftHeading).toBe('Typed after the other');
    const draft = await withHomeAdmin((client) => getDraft(client, KEY));
    expect(draft?.blocks[1]).toEqual(theirs);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  // docs/hardening.md, "The page in our own frame": the page as visitors will see it, which our own editor alone may
  // frame, and which runs no script, opens no connection and posts no form.
  test('the page stands in a frame that our own editor alone may draw, and follows what is typed', async ({
    page,
    request,
  }) => {
    await asAna(page, request, CLIENT.frame, EDITOR);
    const refusals = await watchRefusals(page);
    const editor = await page.goto(new URL(EDITOR, page.url()).href);
    const ofEditor = editor?.headers()['content-security-policy'] ?? '';
    expect(ofEditor).toContain("frame-ancestors 'none'");
    expect(ofEditor).toContain("frame-src 'self'");

    const frame = page.getByRole('main').locator('iframe');
    const source = new URL((await frame.getAttribute('src')) ?? '', page.url());
    expect(source.pathname).toBe(`/admin/pages/${KEY}/canvas`);
    const canvas = await page.request.get(source.href);
    expect(canvas.status()).toBe(200);
    const policy = canvas.headers()['content-security-policy'] ?? '';
    for (const directive of [
      "frame-ancestors 'self'",
      "script-src 'none'",
      "connect-src 'none'",
      "form-action 'none'",
      "frame-src 'none'",
    ]) {
      expect(policy).toContain(directive);
    }
    expect(await canvas.text()).not.toContain('<script');

    // Read through the document that holds it: the frame itself runs nothing.
    const shown = (): Promise<string> =>
      frame.evaluate(
        (element) =>
          (element as HTMLIFrameElement).contentDocument?.querySelector('.cv-page')?.textContent ??
          '',
      );
    await expect.poll(shown).toContain(DRAFT_HEADING);

    // A press on a part of the page opens its fields, and what is typed in them shows there once it is saved.
    await frame.evaluate((element) => {
      (element as HTMLIFrameElement).contentDocument
        ?.querySelector<HTMLAnchorElement>('a.cv-press')
        ?.click();
    });
    await expect(page).toHaveURL((url) => url.searchParams.get('part') === 'be2eeditor1');
    await typeInto(page, headingField(page), 'Seen on the page');
    await expect.poll(shown).toContain('Seen on the page');
    expect(refusals).toEqual([]);
  });

  test('two texts of one part are shown beside each other, and one is chosen', async ({
    page,
    request,
  }) => {
    await asAna(page, request, CLIENT.clash);
    const choice = page.getByRole('alert', { name: en['website.clash.title'], exact: true });
    const theirs = 'Saved by another hand';
    const meet = async (mine: string): Promise<void> => {
      await saveAsOther(questions(theirs));
      await typeInto(page, headingField(page), mine);
      await expect(choice).toBeVisible();
      await expect(choice).toContainText(mine);
      await expect(choice).toContainText(theirs);
      expect(await draftHeading()).toBe(theirs);
    };

    await meet('Written over the other');
    expect(await a11yViolations(page)).toEqual([]);
    await submit(page, button(choice, 'website.clash.keepYours'));
    await expect(choice).toHaveCount(0);
    await expect(headingField(page)).toHaveValue('Written over the other');
    expect(await draftHeading()).toBe('Written over the other');

    await meet('Written once more');
    await follow(page, link(choice, 'website.clash.keepTheirs'), PATH);
    await expect(choice).toHaveCount(0);
    await expect(headingField(page)).toHaveValue(theirs);
    expect(await draftHeading()).toBe(theirs);
  });

  test('a draft is thrown away only once the question is answered, and the site keeps its page', async ({
    page,
    request,
  }) => {
    await asAna(page, request, CLIENT.discard, EDITOR);
    const sheet = question(page, en['website.discard.title']);
    const ask = async (): Promise<void> => {
      await follow(page, link(page, 'website.discard'), PATH);
      await expect(sheet).toBeVisible();
      expect(await draftHeading()).toBe(DRAFT_HEADING);
    };

    await ask();
    await follow(page, link(sheet, 'website.restore.keep'), PATH);
    await expect(sheet).toHaveCount(0);
    expect(await draftHeading()).toBe(DRAFT_HEADING);

    await ask();
    await submit(page, button(sheet, 'website.discard.button'));
    await expect(said(page, 'content.done.discard')).toBeVisible();
    expect(await draftHeading()).toBeNull();

    await page.goto(PUBLIC);
    await expect(page.getByRole('heading', { name: PUBLIC_HEADING, exact: true })).toBeVisible();
  });

  test('nothing of a draft is public before it is published, and one without its English is not published', async ({
    page,
    context,
    request,
  }) => {
    await asAna(page, request, CLIENT.publish);
    const site = await context.newPage();
    const onSite = async (heading: string, text: string): Promise<void> => {
      await site.goto(PUBLIC);
      // The one heading of the part, whichever revision it is of.
      const title = site.getByRole('heading', { name: /^Example questions/ });
      await expect(title).toHaveText([heading]);
      await expect(site.getByRole('main')).toContainText(text);
    };
    const drafted = async (): Promise<string | null> => {
      const draft = await withHomeAdmin((client) => getDraft(client, KEY));
      const block = draft?.blocks[0];
      return block?.type === 'questions' ? (block.items[0]?.question.en ?? '') : null;
    };

    // A draft may lack a text while it is written; the site may not.
    await typeInto(page, questionField(page), '');
    await expect.poll(drafted).toBe('');
    const refused = await submit(page, button(await askPublish(page), 'content.button.publish'));
    expect(refused.status()).toBe(422);
    const alert = page.getByRole('alert');
    await expect(alert).toContainText(en['content.refused.invalid']);
    await onSite(PUBLIC_HEADING, QUESTION);

    // The line of the fault leads to the field.
    await press(page, alert.getByRole('link').first());
    await expect(questionField(page)).toHaveAttribute('aria-invalid', 'true');
    const written = 'What does this draft add?';
    await typeInto(page, questionField(page), written);
    await expect.poll(drafted).toBe(written);
    await onSite(PUBLIC_HEADING, QUESTION);

    const sheet = await askPublish(page);
    expect((await submit(page, button(sheet, 'content.button.publish'))).status()).toBe(303);
    await expect(said(page, 'content.done.publish')).toBeVisible();
    await onSite(DRAFT_HEADING, written);
  });

  test('a draft changed after it was given a day loses that day, and the editor says so', async ({
    page,
    request,
  }) => {
    const schedule = () => withHomeAdmin((client) => readSchedule(client, KEY));
    const waits = page.locator('.wb-waits');
    await asAna(page, request, CLIENT.schedule, EDITOR);

    const at = await giveDay(page);
    await expect(waits).toContainText(en['website.goesOut']);
    await expect(waits).toContainText(en['website.waits']);
    const made = await schedule();
    expect(made?.holds).toBe(true);
    expect(made?.publishAt.toISOString().slice(0, at.length)).toBe(at);

    await saveAsOther(questions('Changed after the day was given'));
    await page.goto(new URL(EDITOR, page.url()).href);
    await expect(waits).toContainText(en['website.gone']);
    expect((await schedule())?.holds).toBe(false);

    // Given a day again, the draft as it is now is what goes out; then the person thinks better of it.
    await giveDay(page);
    await expect(waits).toContainText(en['website.goesOut']);
    expect((await schedule())?.holds).toBe(true);
    await submit(page, button(page, 'website.unschedule'));
    await expect(said(page, 'content.done.unschedule')).toBeVisible();
    await expect(waits).toHaveCount(0);
    expect(await schedule()).toBeNull();
    expect(await draftHeading()).toBe('Changed after the day was given');
  });

  test('a page that waits for its day is not saved by itself, and a link, a form and Back ask before typed words are left', async ({
    page,
    request,
  }) => {
    await saveAsOther([...questions(DRAFT_HEADING), NOTE]);
    await asAna(page, request, CLIENT.leaving, EDITOR);
    await giveDay(page);
    await page.goto(new URL(PART, page.url()).href);
    await expect(page.locator('.wb-waits')).toContainText(en['website.waits']);
    const all = link(page, 'website.allParts');
    const typed = 'Typed and not saved';
    await typeInto(page, headingField(page), typed);

    // A link: the question, whose quiet button and Escape leave everything as it was. Nothing was saved by a pause.
    await press(page, all);
    await expect(leaving(page)).toBeVisible();
    expect(await a11yViolations(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(leaving(page)).toBeHidden();
    await press(page, all);
    await answer(page, 'content.leave.keep');
    await expect(leaving(page)).toBeHidden();
    await expect(headingField(page)).toHaveValue(typed);
    expect(await draftHeading()).toBe(DRAFT_HEADING);

    // Back: the page asks, and a press of it while it asks does not leave either.
    const back = () =>
      page.evaluate(() => {
        history.back();
      });
    await back();
    await expect(leaving(page)).toBeVisible();
    await back();
    await expect(leaving(page)).toBeVisible();
    await answer(page, 'content.leave.keep');
    await expect(headingField(page)).toHaveValue(typed);

    // Another form of the same part: it is moved, and what was typed is not in it.
    await press(page, button(page, 'content.button.down'));
    await answer(page, 'content.leave.drop');
    await expect(said(page, 'content.done.move')).toBeVisible();
    const moved = await withHomeAdmin((client) => getDraft(client, KEY));
    expect(moved?.blocks).toMatchObject([{ key: NOTE.key }, { heading: { en: DRAFT_HEADING } }]);

    // Saved from the question: the words are stored, and the day is gone with the change.
    await giveDay(page);
    await page.goto(new URL(PART, page.url()).href);
    await typeInto(page, headingField(page), 'Saved on the way');
    await press(page, all);
    await answer(page, 'content.button.save');
    await expect(page).toHaveURL((url) => url.searchParams.get('done') === 'save');
    const saved = await withHomeAdmin((client) => getDraft(client, KEY));
    expect(saved?.blocks[1]).toMatchObject({ heading: { en: 'Saved on the way' } });
    expect((await withHomeAdmin((client) => readSchedule(client, KEY)))?.holds ?? false).toBe(
      false,
    );
  });

  test('the browser asks before the page is loaded again over typed words, and over nothing else', async ({
    page,
    request,
  }) => {
    await asAna(page, request, CLIENT.loading, EDITOR);
    await giveDay(page);
    await page.goto(new URL(PART, page.url()).href);
    const asked: string[] = [];
    page.on('dialog', (dialog) => {
      asked.push(dialog.type());
      void dialog.dismiss();
    });
    const load = () =>
      page.evaluate(() => {
        setTimeout(() => {
          location.reload();
        }, 0);
      });

    await typeInto(page, headingField(page), 'Typed before the reload');
    await load();
    await expect.poll(() => asked).toEqual(['beforeunload']);
    await expect(headingField(page)).toHaveValue('Typed before the reload');

    // Written back as it was, there is nothing to lose: the page loads again without a word.
    await typeInto(page, headingField(page), DRAFT_HEADING);
    await Promise.all([page.waitForEvent('load'), load()]);
    expect(asked).toEqual(['beforeunload']);
  });

  test('words typed without a signal stay, and are saved once it is back', async ({
    page,
    request,
    context,
  }) => {
    await asAna(page, request, CLIENT.signal);
    const typed = 'Typed without a signal';
    await context.setOffline(true);
    await typeInto(page, headingField(page), typed);
    await expect(fields(page).getByRole('alert')).toContainText(en['website.stays']);
    await expect(headingField(page)).toHaveValue(typed);
    expect(await draftHeading()).toBe(DRAFT_HEADING);

    await context.setOffline(false);
    await expect.poll(draftHeading).toBe(typed);
    await expect(fields(page).getByRole('alert')).toHaveCount(0);
  });

  test('words typed after the session ended stay, and are saved once the person signed in again', async ({
    page,
    request,
    context,
  }) => {
    await asAna(page, request, CLIENT.ended);
    const session = await context.cookies();
    await context.clearCookies();
    const typed = 'Typed after the session ended';
    await typeInto(page, headingField(page), typed);
    const told = fields(page).getByRole('alert');
    await expect(told).toContainText(en['website.ended']);
    await expect(told.getByRole('link', { name: en['refusedPage.recent.link'] })).toHaveAttribute(
      'target',
      '_blank',
    );
    await expect(headingField(page)).toHaveValue(typed);
    expect(await draftHeading()).toBe(DRAFT_HEADING);

    // Signed in again in another tab, which gives this browser its session back.
    await context.addCookies(session);
    await told.getByRole('button', { name: en['website.again'], exact: true }).click();
    await expect.poll(draftHeading).toBe(typed);
    await expect(told).toHaveCount(0);
  });
});
