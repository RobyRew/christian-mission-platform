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
  keyTo,
  openRow,
  signIn,
  submit,
  typeInto,
} from '../support/staff-browser.ts';

// docs/slices/P1-04.md and docs/slices/P2-10.md: what the page editor does not let happen. A save does not
// write over what another person saved in the meantime; a draft is discarded only after a question, and the
// site keeps its revision; nothing of a draft is public before it is published, and one without its English is
// not published; and a draft changed after it was scheduled loses that schedule until it is scheduled again.
// And docs/slices/P1-22.md, repair 8: one part of the page is open at a time, and what was typed in it is asked about
// before it is left for another part, by a link, by another form, by Back and by loading the page again; and a save
// pressed without a signal leaves the page and what was typed where they are.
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
const EDITOR = `/admin/pages/${KEY}?lang=en`;
const PUBLIC = `${WEB_HOME_ORIGIN}/${KEY}?lang=en`;
const DRAFT_HEADING = 'Example questions, as drafted';
const PUBLIC_HEADING = 'Example questions, as published';
const QUESTION = 'Is this an example?';

const CLIENT = {
  stale: 248,
  discard: 249,
  publish: 250,
  schedule: 251,
  parts: 114,
  leaving: 116,
  loading: 118,
  signal: 120,
} as const;

/** One block of questions under `heading`. */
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

/** A second block, for the tests that go from one part of the page to another. */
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

/** Signs Ana in, with an authenticator enrolled an hour before, on the page's editor. */
async function asAna(page: Page, request: APIRequestContext, client: number): Promise<void> {
  await page.context().setExtraHTTPHeaders(clientHeaders(client));
  await setFactorEntries(request, FACTORS_ORIGIN, ANA.id, [
    { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
  ]);
  await signIn(page, ANA, EDITOR);
}

/** The heading of a block's card: its type and its place. */
function blockHeading(type: Block['type'], place: number): string {
  return en['content.block.heading']
    .replace('{type}', en[`content.type.${type}`])
    .replace('{place}', String(place));
}

/** The card of a block, that of the questions unless another is named. */
function card(page: Page, type: Block['type'] = 'questions', place = 1): Locator {
  return page.getByRole('region', { name: blockHeading(type, place), exact: true });
}

/** The English heading of the block, in its open card. */
async function headingField(page: Page): Promise<Locator> {
  await openRow(page, card(page).locator('> details'));
  return card(page)
    .getByRole('group', { name: en['content.field.heading'], exact: true })
    .getByLabel(en['content.language.en'], { exact: true });
}

/** The English of the block's one question, in its open item. */
async function questionField(page: Page): Promise<Locator> {
  await openRow(page, card(page).locator('> details'));
  const item = card(page).getByRole('group', {
    name: en['content.item.question'].replace('{number}', '1'),
    exact: true,
  });
  await openRow(page, item.locator('> details'));
  return item
    .getByRole('group', { name: en['content.field.question'], exact: true })
    .getByLabel(en['content.language.en'], { exact: true });
}

/** Types `text` into a field of the block and saves the block; gives the status the post is answered with. */
async function saveInto(page: Page, field: Locator, text: string): Promise<number> {
  await typeInto(page, field, text);
  const save = card(page).getByRole('button', { name: en['content.button.save'], exact: true });
  return (await submit(page, save)).status();
}

/** The question before the typed text of the block of questions is left, once it is open. */
function leaving(page: Page): Locator {
  const name = en['content.leave.title'].replace('{part}', blockHeading('questions', 1));
  return page.getByRole('dialog', { name, exact: true });
}

/** Presses one of the three answers of the question with the keyboard. */
async function answer(
  page: Page,
  key: 'content.leave.drop' | 'content.leave.keep' | 'content.button.save',
): Promise<void> {
  await press(page, leaving(page).getByRole('button', { name: en[key], exact: true }));
}

/** Reaches a control with the keyboard and presses Enter on it. */
async function press(page: Page, control: Locator): Promise<void> {
  await keyTo(page, control);
  await page.keyboard.press('Enter');
}

function button(page: Page, key: 'publish' | 'schedule' | 'reschedule' | 'unschedule'): Locator {
  return page.getByRole('button', { name: en[`content.button.${key}`], exact: true });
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

  test('a save does not write over what another person saved in the meantime', async ({
    page,
    request,
  }) => {
    await asAna(page, request, CLIENT.stale);
    await typeInto(page, await headingField(page), 'Written over the other');

    const theirs = 'Saved by another hand';
    await saveAsOther(questions(theirs));
    const save = card(page).getByRole('button', { name: en['content.button.save'], exact: true });
    const refused = await submit(page, save);

    expect(refused.status()).toBe(409);
    await expect(page.getByRole('alert')).toContainText(en['content.refused.stale']);
    await expect(await headingField(page)).toHaveValue(theirs);
    expect(await draftHeading()).toBe(theirs);
    expect(await a11yViolations(page)).toEqual([]);

    // Made again on the draft as it is now, the change is saved.
    expect(await saveInto(page, await headingField(page), 'Agreed by both')).toBe(303);
    expect(await draftHeading()).toBe('Agreed by both');
  });

  test('a draft is discarded only once the question is answered, and the site keeps its page', async ({
    page,
    request,
  }) => {
    await asAna(page, request, CLIENT.discard);
    const question = page.getByRole('alert');
    const ask = async (): Promise<void> => {
      await openRow(page, page.locator('details#discard'));
      await submit(page, page.locator('#discard').getByRole('button'));
      await expect(question).toContainText(en['content.confirm.discard']);
      expect(await draftHeading()).toBe(DRAFT_HEADING);
    };

    await ask();
    await question.getByRole('link', { name: en['content.confirm.keep'], exact: true }).click();
    await expect(question).toHaveCount(0);
    await expect(await headingField(page)).toHaveValue(DRAFT_HEADING);

    await ask();
    await submit(page, question.getByRole('button', { name: en['content.button.discard'] }));
    await expect(page.getByRole('status')).toHaveText(en['content.done.discard']);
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
    const onSite = async (heading: string, question: string): Promise<void> => {
      await site.goto(PUBLIC);
      // The one heading of the block, whichever revision it is of.
      const title = site.getByRole('heading', { name: /^Example questions/ });
      await expect(title).toHaveText([heading]);
      await expect(site.getByRole('main')).toContainText(question);
    };

    // A draft may lack a text while it is written; the site may not.
    expect(await saveInto(page, await questionField(page), '')).toBe(303);
    const refused = await submit(page, button(page, 'publish'));
    expect(refused.status()).toBe(422);
    await expect(page.getByRole('alert')).toContainText(en['content.refused.invalid']);
    await expect(await questionField(page)).toHaveAttribute('aria-invalid', 'true');
    await onSite(PUBLIC_HEADING, QUESTION);

    const written = 'What does this draft add?';
    expect(await saveInto(page, await questionField(page), written)).toBe(303);
    await onSite(PUBLIC_HEADING, QUESTION);

    expect((await submit(page, button(page, 'publish'))).status()).toBe(303);
    await expect(page.getByRole('status')).toHaveText(en['content.done.publish']);
    await onSite(DRAFT_HEADING, written);
  });

  test('a draft changed after it was scheduled loses that schedule, and the editor says so', async ({
    page,
    request,
  }) => {
    const schedule = () => withHomeAdmin((client) => readSchedule(client, KEY));
    const part = page.locator('#schedule');
    const shown = page.locator('#schedule .mk-part-value');
    const onDay = en['content.schedule.at'].replace('{time}', '').trim();
    const voided = en['content.schedule.void'].slice(0, en['content.schedule.void'].indexOf('{'));
    await asAna(page, request, CLIENT.schedule);

    // Two days ahead, to the minute, as the control gives it.
    const at = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 16);
    await openRow(page, part);
    await page.getByLabel(en['content.schedule.label'], { exact: true }).fill(at);
    await submit(page, button(page, 'schedule'));
    await expect(page.getByRole('status')).toHaveText(en['content.done.schedule']);
    await expect(shown).toContainText(onDay);
    const made = await schedule();
    expect(made?.holds).toBe(true);
    expect(made?.publishAt.toISOString().slice(0, 16)).toBe(at);

    expect(await saveInto(page, await headingField(page), 'Changed after the schedule')).toBe(303);
    await expect(page.getByText(voided)).toBeVisible();
    await expect(shown).toHaveText(en['content.schedule.none']);
    expect((await schedule())?.holds).toBe(false);

    // Scheduled again, the draft as it is now is what the moment publishes; then the person thinks better of it.
    await openRow(page, part);
    await submit(page, button(page, 'reschedule'));
    await expect(page.getByText(voided)).toHaveCount(0);
    await expect(shown).toContainText(onDay);
    expect((await schedule())?.holds).toBe(true);
    await openRow(page, part);
    await submit(page, button(page, 'unschedule'));
    await expect(shown).toHaveText(en['content.schedule.none']);
    expect(await schedule()).toBeNull();
    expect(await draftHeading()).toBe('Changed after the schedule');
  });

  test('one part is open at a time, and typed text is asked about before another is opened', async ({
    page,
    request,
  }) => {
    await saveAsOther([...questions(DRAFT_HEADING), NOTE]);
    await asAna(page, request, CLIENT.parts);
    const first = card(page).locator('> details');
    const second = card(page, 'rich_text', 2).locator('> details');
    const toSecond = second.locator('> summary');

    // Nothing is typed: the one closes as the other opens.
    await openRow(page, first);
    await openRow(page, second);
    await expect(first).not.toHaveAttribute('open');
    await openRow(page, first);
    await expect(second).not.toHaveAttribute('open');

    // Something is typed: the question, whose quiet button and Escape leave everything as it was.
    const typed = 'Typed and not saved';
    await typeInto(page, await headingField(page), typed);
    await expect(card(page).getByText(en['content.leave.unsaved'], { exact: true })).toBeVisible();
    await press(page, toSecond);
    await expect(leaving(page)).toBeVisible();
    expect(await a11yViolations(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(leaving(page)).toBeHidden();
    await press(page, toSecond);
    await answer(page, 'content.leave.keep');
    await expect(leaving(page)).toBeHidden();
    await expect(second).not.toHaveAttribute('open');
    await expect(await headingField(page)).toHaveValue(typed);

    // Not saved: the other part opens, and the first is again as the draft has it.
    await press(page, toSecond);
    await answer(page, 'content.leave.drop');
    await expect(second).toHaveAttribute('open', '');
    await expect(first).not.toHaveAttribute('open');
    await expect(await headingField(page)).toHaveValue(DRAFT_HEADING);
    expect(await draftHeading()).toBe(DRAFT_HEADING);

    // Saved: the page goes on to the part that was pressed, with the focus on its row.
    await typeInto(page, await headingField(page), 'Saved on the way');
    await press(page, toSecond);
    await answer(page, 'content.button.save');
    await expect(page).toHaveURL((url) => url.searchParams.get('done') === 'save');
    await expect(second).toHaveAttribute('open', '');
    await expect(toSecond).toBeFocused();
    expect(await draftHeading()).toBe('Saved on the way');
  });

  test('a link, another form of the page and Back ask before typed text is left', async ({
    page,
    request,
  }) => {
    await saveAsOther([...questions(DRAFT_HEADING), NOTE]);
    await asAna(page, request, CLIENT.leaving);
    const onList = (url: URL): boolean => url.pathname === '/admin/pages';
    const list = page.locator('a.pn-back');

    // The way back to the list of pages: saved first, the person is then on the list.
    await typeInto(page, await headingField(page), 'Saved before the link');
    await press(page, list);
    await answer(page, 'content.button.save');
    await expect(page).toHaveURL(onList);
    expect(await draftHeading()).toBe('Saved before the link');

    // Back: the page asks, and a press of it while it asks does not leave either.
    await page.goto(new URL(EDITOR, page.url()).href);
    await typeInto(page, await headingField(page), 'Typed before Back');
    const back = () =>
      page.evaluate(() => {
        history.back();
      });
    await back();
    await expect(leaving(page)).toBeVisible();
    await back();
    await expect(leaving(page)).toBeVisible();
    await answer(page, 'content.leave.keep');
    await expect(await headingField(page)).toHaveValue('Typed before Back');
    await back();
    await answer(page, 'content.leave.drop');
    await expect(page).toHaveURL(onList);
    expect(await draftHeading()).toBe('Saved before the link');

    // Another form of the same part: the block is moved, and what was typed is not in it.
    await page.goto(new URL(EDITOR, page.url()).href);
    await typeInto(page, await headingField(page), 'Typed before the move');
    await openRow(page, card(page).locator('details.mk-fold').last());
    await press(page, card(page).getByRole('button', { name: en['content.button.down'] }));
    await answer(page, 'content.leave.drop');
    await expect(page.getByRole('status')).toHaveText(en['content.done.move']);
    const moved = await withHomeAdmin((client) => getDraft(client, KEY));
    expect(moved?.blocks).toMatchObject([
      { key: NOTE.key },
      { heading: { en: 'Saved before the link' } },
    ]);
  });

  test('the browser asks before the page is loaded again over typed text, and over nothing else', async ({
    page,
    request,
  }) => {
    await asAna(page, request, CLIENT.loading);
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

    await typeInto(page, await headingField(page), 'Typed before the reload');
    await load();
    await expect.poll(() => asked).toEqual(['beforeunload']);
    await expect(await headingField(page)).toHaveValue('Typed before the reload');

    // Written back as it was, there is nothing to lose: the page loads again without a word.
    await typeInto(page, await headingField(page), DRAFT_HEADING);
    await Promise.all([page.waitForEvent('load'), load()]);
    expect(asked).toEqual(['beforeunload']);
  });

  test('a save without a signal is not sent, and what was typed stays', async ({
    page,
    request,
    context,
  }) => {
    await asAna(page, request, CLIENT.signal);
    const typed = 'Typed without a signal';
    await typeInto(page, await headingField(page), typed);
    const save = card(page).getByRole('button', { name: en['content.button.save'], exact: true });

    await context.setOffline(true);
    await press(page, save);
    await expect(card(page).getByRole('alert')).toHaveText(en['complete.noAnswer']);
    await expect(await headingField(page)).toHaveValue(typed);
    expect(await draftHeading()).toBe(DRAFT_HEADING);

    // With the signal back the same press saves it.
    await context.setOffline(false);
    expect((await submit(page, save)).status()).toBe(303);
    expect(await draftHeading()).toBe(typed);
  });
});
