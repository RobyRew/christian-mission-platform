import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { Locator, Page, TestInfo } from '@playwright/test';

import { SEED_ASSIGNMENTS, SEED_PEOPLE } from '@platform/db/seed/data';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { es } from '../../../packages/i18n/src/messages/es.ts';
import { ro } from '../../../packages/i18n/src/messages/ro.ts';
import { a11yViolations } from '../support/a11y.ts';
import { setFactorEntries } from '../support/fake-factors.ts';
import { expect, test } from '../support/fixtures.ts';
import { HOME_SEASON, setFeaturedState, withHomeAdmin } from '../support/home-fixture.ts';
import {
  BARE_RESOURCE,
  CURRENT_SEASON,
  DRAFT_RESOURCE,
  FULL_RESOURCE,
  generatedPdf,
  removeEditorResources,
  removeResources,
  tagWithSeason,
  touchResource,
  withNoResources,
  writeEditorResources,
} from '../support/resources-fixture.ts';
import {
  APP_ORIGIN,
  clientHeaders,
  FACTORS_ORIGIN,
  FAKE_IDP,
  HOME_TAG,
  WEB_HOME_ORIGIN,
} from '../support/servers.ts';
import {
  choose,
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

// docs/slices/P1-08.md, part 2, acceptance test 32: an Editor creates a lesson, uploads a generated PDF for
// Romanian, sets an English link, tags the seeded season, publishes it, finds it on the public page and opens
// its file, withdraws it, and finds it gone with its file answering 404; then deletes it, after the question,
// which leaves the resources as they were. In WebKit on a phone, with script turned off in the browser and
// every control reached and pressed with the keyboard (ruling 24).
//
// The tests after it draw each screen at the review widths of docs/plan/05-design.md §10, in English,
// Romanian and Spanish, and check the rules of ruling 24 and of §9 that a page can be measured for; with
// `RESOURCE_EDITOR_SHOTS` set they also save a picture of each for the design pass (gate 8).
//
// The person is Sam of the seed, whose account the stand-in provider holds. The seed makes him the
// Coordinator of the seeded season only, which does not hold `content.manage` for the organisation, so the
// tests give him the Editor's role for their run and revoke it after the last. The stand-in of the factor
// list answers a TOTP entry for him, made before his sign-in (docs/slices/P0-02c.md, decision 21).
//
// Tagged `@home`: the tests write the home database, in the invocation of one worker. The rows they add are
// their own (support/resources-fixture.ts) and are taken away after the last test.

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

const LIST_PATH = '/admin/resources';
const NEW_PATH = `${LIST_PATH}/new`;
/** The published materials, every one of them: a part of Get ready. */
const PUBLIC_PAGE = `${WEB_HOME_ORIGIN}/rules?kind=all`;

/** The address of the English link the first test sets; nothing opens it. */
const LINK = 'https://example.org/resources/browser-test-lesson-en';

/** The size of the PDF the first test uploads: one no other fixture generates, so its hash is its own. */
const UPLOAD_BYTES = 3_200;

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
const SHOTS_DIR = fileURLToPath(new URL('../test-results/resource-editor-shots/', import.meta.url));

/**
 * The test clients of the sign-in's limit (docs/slices/P0-02c.md, decision 26), one per test and attempt,
 * so that a retried test spends no tokens of the first attempt (support/servers.ts, `clientHeaders`).
 */
const CLIENT = { flow: 181, en: 183, ro: 185, es: 187 } as const;

function clientOf(testInfo: TestInfo, base: number): Record<string, string> {
  return clientHeaders(base + testInfo.retry);
}

type Messages = Readonly<Record<keyof typeof en, string>>;

/** The id of the assignment the tests give Sam for their run. */
let assignment: string | undefined;

/** The resources the first test made, taken away after the run when the test did not delete them. */
const made: string[] = [];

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
      [id, SAM_PERSON, ADMIN_PERSON, 'Example: the resource editor’s browser test'],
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

/** Answers a TOTP entry for Sam, made an hour before the sign-in that follows. */
async function enrolSam(page: Page): Promise<void> {
  await setFactorEntries(page.request, FACTORS_ORIGIN, SAM.id, [
    { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
  ]);
}

/** A message with its parameters filled in. */
function fill(text: string, values: Record<string, string>): string {
  return Object.entries(values).reduce(
    (filled, [name, value]) => filled.replaceAll(`{${name}}`, value),
    text,
  );
}

/** The status line of `?done` (ruling 21). */
function statusLine(page: Page): Locator {
  return page.getByRole('status');
}

/** The part of a resource's page that holds the item of a language, by the language's name. */
function itemPart(page: Page, language: 'en' | 'ro' | 'es', words: Messages = en): Locator {
  return page.locator('details#resource-items').getByRole('group', {
    name: words[`resources.admin.language.${language}`],
    exact: true,
  });
}

/** The field of one language of a text in three languages, by the text's legend. */
function textField(page: Page, legend: string, language: string): Locator {
  return page
    .getByRole('group', { name: legend, exact: true })
    .getByLabel(new RegExp(`^${language}`, 'u'));
}

/**
 * Presses a button with the keyboard and checks that the post is answered 303 and that the page it leads
 * to, at `path`, says in its status line that `action` was done.
 */
async function act(
  page: Page,
  button: Locator,
  action:
    'create' | 'upload' | 'link.set' | 'seasons' | 'publish' | 'unpublish' | 'delete' | 'move',
  path: string | RegExp,
): Promise<void> {
  expect((await submit(page, button)).status(), action).toBe(303);
  await expect(page).toHaveURL(
    (url) =>
      (typeof path === 'string' ? url.pathname === path : path.test(url.pathname)) &&
      url.searchParams.get('done') === action,
  );
  await expect(statusLine(page)).toHaveText(en[`resources.admin.done.${action}`]);
  await expectNoScript(page);
}

/** The one primary action of the page is `control`. */
async function expectPrimary(page: Page, control: Locator): Promise<void> {
  await expect(page.locator('main .rw-btn--primary')).toHaveCount(1);
  await expect(control).toHaveClass(/rw-btn--primary/u);
}

test.describe(`the resource editor (resource-editor) ${HOME_TAG}`, () => {
  test.beforeAll(async () => {
    await setFeaturedState(HOME_SEASON.state);
    assignment = await grantEditor();
  });

  test.afterAll(async () => {
    await removeResources(made);
    await removeEditorResources();
    if (assignment !== undefined) await revokeEditor(assignment);
  });

  test.describe('with script turned off', () => {
    test.use({ javaScriptEnabled: false });

    test('an Editor creates a lesson, gives it a PDF, a link and a season, publishes it, withdraws it and deletes it', async ({
      page,
      request,
      blockedRequests,
    }, testInfo) => {
      const suffix = randomBytes(3).toString('hex');
      const title = { en: `Example lesson ${suffix}`, ro: `Lecție exemplu ${suffix}` };
      const body = Buffer.from(generatedPdf(UPLOAD_BYTES));

      await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.flow));
      await enrolSam(page);
      await signIn(page, SAM, LIST_PATH);

      // The list is the place Materials (docs/slices/P1-23.md, section 4), and the way to a new resource its one
      // primary action.
      await expect(
        page.getByRole('heading', { level: 1, name: en['panel.tab.materials'], exact: true }),
      ).toBeVisible();
      await expectNoScript(page);
      const start = page.getByRole('link', { name: en['resources.admin.button.new'] });
      await expectPrimary(page, start);
      await follow(page, start, NEW_PATH);

      // Its kind, and its title in English and Romanian.
      await expectNoScript(page);
      await choose(
        page,
        page.getByLabel(en['resources.admin.field.kind'], { exact: true }),
        en['resources.admin.kind.lesson'],
        'lesson',
      );
      const legend = en['resources.admin.field.title'];
      await typeInto(page, textField(page, legend, en['resources.admin.language.en']), title.en);
      await openTranslations(page, page.getByRole('group', { name: legend, exact: true }));
      await typeInto(page, textField(page, legend, en['resources.admin.language.ro']), title.ro);
      const create = page.getByRole('button', { name: en['resources.admin.button.create'] });
      await expectPrimary(page, create);
      await act(page, create, 'create', /^\/admin\/resources\/[0-9a-f-]{36}$/u);
      const path = new URL(page.url()).pathname;
      const id = path.split('/').at(-1);
      if (id === undefined)
        throw new Error('The page of the new resource has no id in its address');
      made.push(id);
      await expect(page.getByRole('heading', { level: 1, name: title.en })).toBeVisible();

      // Without an item it cannot be published: the page says what to add, and draws no "Publish".
      const publish = page.getByRole('button', { name: en['resources.admin.button.publish'] });
      await expect(page.getByText(en['resources.admin.publication.needsItem'])).toBeVisible();
      await expect(publish).toHaveCount(0);

      // The PDF of Romanian. The file field is reached with the keyboard; the file is given by the runner, in
      // place of the platform's picker, which is outside the page.
      await openRow(page, page.locator('details#item-ro'));
      const file = itemPart(page, 'ro').getByLabel(en['resources.admin.field.file']);
      await keyTo(page, file);
      await file.setInputFiles({
        name: 'example-lesson.pdf',
        mimeType: 'application/pdf',
        buffer: body,
      });
      await act(
        page,
        itemPart(page, 'ro').getByRole('button', { name: en['resources.admin.button.upload'] }),
        'upload',
        path,
      );
      await openRow(page, page.locator('details#item-ro'));
      await expect(
        itemPart(page, 'ro').getByRole('link', {
          name: fill(en['resources.public.pdf'], {
            language: en['resources.admin.language.ro'],
            size: '3 kB',
          }),
        }),
      ).toBeVisible();

      // The link of English.
      await openRow(page, page.locator('details#item-en'));
      await typeInto(
        page,
        itemPart(page, 'en').getByLabel(en['resources.admin.field.url'], { exact: true }),
        LINK,
      );
      await act(
        page,
        itemPart(page, 'en').getByRole('button', { name: en['resources.admin.button.link'] }),
        'link.set',
        path,
      );
      await openRow(page, page.locator('details#item-en'));
      await expect(
        itemPart(page, 'en').getByRole('link', { name: LINK, exact: true }),
      ).toHaveAttribute('href', LINK);

      // The seeded season.
      const season = page.getByRole('checkbox', { name: CURRENT_SEASON.name.en, exact: true });
      await openRow(page, page.locator('details#seasons'));
      await keyTo(page, season);
      await page.keyboard.press('Space');
      await expect(season).toBeChecked();
      await act(
        page,
        page.getByRole('button', { name: en['resources.admin.button.seasons'] }),
        'seasons',
        path,
      );
      await openRow(page, page.locator('details#seasons'));
      await expect(season).toBeChecked();

      // Published: "Publish" is the one primary action until it is pressed.
      await expectPrimary(page, publish);
      await act(page, publish, 'publish', path);

      // On the public page, whose season is the featured one: its English link as the row's title, and its
      // Romanian PDF beside it, whose file is opened with the keyboard and holds the bytes uploaded.
      await page.goto(PUBLIC_PAGE);
      const card = page.getByRole('article', { name: title.en, exact: true });
      await expect(card).toBeVisible();
      await expect(page.locator('p:has(+ [data-season-menu])')).toContainText(
        CURRENT_SEASON.name.en,
      );
      const opened = card.getByRole('link', { name: title.en, exact: true });
      await expect(opened).toHaveAttribute('href', LINK);
      await expect(opened).toHaveAccessibleDescription(
        fill(en['resources.public.openIn'], { language: en['resources.public.language.en'] }),
      );
      const pdf = card.getByRole('link', {
        name: fill(en['resources.public.downloadIn'], {
          language: en['resources.public.language.ro'],
          size: '3 kB',
        }),
      });
      const href = await pdf.getAttribute('href');
      if (href === null) throw new Error('The public PDF has no address');
      expect(href).toMatch(/^\/files\/[^/]+\.pdf$/u);
      await keyTo(page, pdf);
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.keyboard.press('Enter'),
      ]);
      // The name as each engine offers it: WebKit on a Mac decomposes its accents, as the platform writes a
      // file's name, and WebKit on Linux writes an underscore for a space.
      expect(download.suggestedFilename().normalize('NFC').replaceAll('_', ' ')).toBe(
        `${title.ro} (RO).pdf`,
      );
      expect((await readFile(await download.path())).equals(body)).toBe(true);
      const open = await request.get(`${WEB_HOME_ORIGIN}${href}`);
      expect(open.status()).toBe(200);
      expect(open.headers()['content-type']).toBe('application/pdf');

      // Withdrawn: gone from the public page, its file with it.
      await page.goto(`${APP_ORIGIN}${path}`);
      await act(
        page,
        page.getByRole('button', { name: en['resources.admin.button.unpublish'] }),
        'unpublish',
        path,
      );
      const gone = await page.goto(PUBLIC_PAGE);
      expect(gone?.status()).toBe(200);
      await expect(page.getByRole('heading', { name: title.en, exact: true })).toHaveCount(0);
      expect((await request.get(`${WEB_HOME_ORIGIN}${href}`)).status()).toBe(404);

      // Deleted: the first post changes nothing and draws the question, the second removes it and leads to
      // the list, which no longer holds it.
      await page.goto(`${APP_ORIGIN}${path}`);
      const remove = en['resources.admin.button.delete'];
      const erase = page.getByRole('button', { name: remove });
      await openRow(page, page.locator('details.mk-fold').filter({ hasText: remove }));
      const asked = await submit(page, erase);
      expect(asked.status()).toBe(200);
      await expectNoScript(page);
      const question = page.getByRole('alert');
      await expect(question).toContainText(
        fill(en['resources.admin.confirm.delete'], { name: title.en }),
      );
      await act(page, question.getByRole('button', { name: remove }), 'delete', LIST_PATH);
      await expect(page.getByRole('link', { name: title.en, exact: true })).toHaveCount(0);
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
      // Eighteen screens, each at six widths.
      test.setTimeout(300_000);
      const shots = process.env['RESOURCE_EDITOR_SHOTS'] !== undefined;
      if (shots) await mkdir(SHOTS_DIR, { recursive: true });
      await writeEditorResources();

      await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT[lang]));
      await enrolSam(page);
      await signIn(page, SAM, LIST_PATH);

      /** Opens a page of the editor in the test's language, on the smallest screen. */
      async function open(path: string, query = '', status = 200): Promise<void> {
        await page.setViewportSize({ width: 375, height: 667 });
        const parameters = new URLSearchParams(query);
        parameters.set('lang', lang);
        const response = await page.goto(`${APP_ORIGIN}${path}?${parameters.toString()}`);
        expect(response?.status(), path).toBe(status);
        await expect(page.locator('html')).toHaveAttribute('lang', lang);
        await openEvery();
      }

      /** Opens every row and fold of the page, so that what each holds is used and measured. */
      async function openEvery(): Promise<void> {
        await page.locator('main :is(.mk-part > details, details.mk-fold)').evaluateAll((rows) => {
          for (const row of rows) if (row instanceof HTMLDetailsElement) row.open = true;
        });
      }

      /**
       * Draws the open page at each review width, with no script, as many primaries as the screen has, every
       * control at 44 points or more, nothing wider than the screen, nothing in a cell of a table that
       * reaches into the next cell, no chosen option wider than its select, a control at fault in the danger
       * colour, and no rule of WCAG 2.2 AA broken at the narrowest and the widest; saves its picture when
       * asked.
       */
      async function review(screen: string, primaries: number): Promise<void> {
        await expectNoScript(page);
        await openEvery();
        await expect(page.locator('main .rw-btn--primary'), screen).toHaveCount(primaries);
        for (const [width, height] of WIDTHS) {
          const at = `${screen} at ${String(width)}`;
          await page.setViewportSize({ width, height });
          // Below 768 pixels the panel's toolbar holds the filters in a sheet behind its button: it is
          // opened, so that its selects are measured as a person sees them.
          const opener = page.locator('main .pk-toolbar-open');
          const sheet = page.locator('main .pk-filters');
          if (
            (await opener.isVisible()) &&
            !(await sheet.evaluate((element) => element.matches(':popover-open')))
          ) {
            await opener.click();
          }
          // From 768 pixels the filters are a row of the page. A sheet left open from the phone's width would
          // stay in the top layer, over the list, until it is dismissed: it is closed, as a tap beside it does.
          if (width >= 768) {
            await sheet.evaluateAll((elements) => {
              for (const element of elements) {
                if (element instanceof HTMLElement && element.matches(':popover-open')) {
                  element.hidePopover();
                }
              }
            });
          }
          const measured = await page.evaluate(() => {
            const controls = document.querySelectorAll(
              // The page's own controls: the panel's frame around it (its trail, its tabs) is the panel's. A
              // tick box or a radio button is pressed by its row (`.se-check`), which is what is measured.
              'main .pn-page :is(a, button, select, textarea, .se-check, input:not([type="hidden"], [type="checkbox"], [type="radio"]))',
            );
            const cells = [...document.querySelectorAll('main :is(th, td)')];
            // The words of a select's chosen option, measured in a probe set as the select is; the filters'
            // sheet of a phone is opened before (below).
            const cut = [...document.querySelectorAll<HTMLSelectElement>('main select')].filter(
              (select) => {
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
              },
            );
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
              overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              // A control that is not drawn, as the closed sheet's button beside the filters' row of a
              // wide screen, is no target.
              small: [...controls]
                .filter((control) => control.getClientRects().length > 0)
                .filter((control) => control.getBoundingClientRect().height < 43.5)
                .map((control) => control.outerHTML.slice(0, 160)),
            };
          });
          expect(measured.overflow, at).toBeLessThanOrEqual(0);
          expect(measured.cut, `the options cut by their select of ${at}`).toEqual([]);
          expect(measured.wide, `the cells whose content is wider of ${at}`).toEqual([]);
          expect(measured.small, `the controls under 44 points of ${at}`).toEqual([]);
          const rules = await screenRules(page);
          for (const control of rules.invalid) {
            expect(control.borders, `the border of a control at fault of ${at}`).toEqual(
              Array.from({ length: 4 }, () => control.danger),
            );
          }
          if (width === 375 || width === 1440) {
            expect(await a11yViolations(page), at).toEqual([]);
          }
          if (shots) {
            await page.screenshot({
              path: `${SHOTS_DIR}${screen}-${lang}-${String(width)}.png`,
              fullPage: true,
            });
          }
        }
      }

      const full = `${LIST_PATH}/${FULL_RESOURCE.id}`;
      const draft = `${LIST_PATH}/${DRAFT_RESOURCE.id}`;
      const bare = `${LIST_PATH}/${BARE_RESOURCE.id}`;
      const button = (key: keyof typeof en & `resources.admin.button.${string}`): Locator =>
        page.getByRole('button', { name: words[key], exact: true });

      // The list: every resource, a filter on, a filter nothing matches, after an action, and empty.
      await open(LIST_PATH);
      await review('list', 1);
      await open(LIST_PATH, `season=${HOME_SEASON.id}`);
      await expect(page.getByText(words['resources.admin.list.noMoves'])).toBeVisible();
      await review('list-filtered', 1);
      await open(LIST_PATH, 'kind=planning&published=yes');
      await expect(page.getByText(words['resources.admin.list.nothing'])).toBeVisible();
      await review('list-nothing', 1);
      await open(LIST_PATH, 'done=delete');
      await expect(statusLine(page)).toHaveText(words['resources.admin.done.delete']);
      await review('list-done', 1);
      await withNoResources(async () => {
        await open(LIST_PATH);
        await expect(page.getByText(words['resources.admin.list.empty'])).toBeVisible();
        await review('list-empty', 1);
      });

      // A new resource: empty, and refused with the faults beside the fields and the values kept.
      await open(NEW_PATH);
      await review('new', 1);
      await page
        .getByLabel(words['resources.admin.field.kind'], { exact: true })
        .selectOption('song');
      const refusedTitle = page.locator('#resource-title-en');
      await refusedTitle.fill('<b>Example</b>');
      await openTranslations(
        page,
        page
          .locator('fieldset.se-translated')
          .filter({ has: page.locator('#resource-description-ro') }),
      );
      await page.locator('#resource-description-ro').fill('Un cântec exemplu pentru seară.');
      expect((await submit(page, button('resources.admin.button.create'))).status()).toBe(422);
      await expect(refusedTitle).toHaveValue('<b>Example</b>');
      await expect(refusedTitle).toHaveAttribute('aria-invalid', 'true');
      await expect(page.getByRole('alert')).toContainText(words['resources.admin.refused.invalid']);
      await review('new-refused', 1);

      // A resource: published with everything, with only a draft season, and without an item.
      await open(full);
      await review('published', 1);
      await open(draft);
      await expect(page.getByText(words['resources.admin.publication.needsSeason'])).toBeVisible();
      await review('draft-season', 1);
      await open(bare);
      await expect(page.getByText(words['resources.admin.publication.needsItem'])).toBeVisible();
      await review('bare', 1);
      await open(bare, 'done=create');
      await review('created', 1);
      await open(bare, 'error=upload.type');
      await expect(statusLine(page)).toHaveText(words['resources.admin.error.type']);
      await review('upload-refused', 1);

      // A link of an address that is not accepted, refused beside its field.
      await open(bare);
      const part = itemPart(page, 'es', words);
      const address = part.getByLabel(words['resources.admin.field.url'], { exact: true });
      await address.fill('http://example.org/song');
      const set = part.getByRole('button', { name: words['resources.admin.button.link'] });
      expect((await submit(page, set)).status()).toBe(422);
      await expect(address).toHaveValue('http://example.org/song');
      await expect(address).toHaveAttribute('aria-invalid', 'true');
      await review('link-refused', 1);

      // A publication refused for the season, whose tag went after the page was drawn (ruling 30 draws no
      // "Publish" without it), and a save against a version that is no longer the newest.
      await tagWithSeason(DRAFT_RESOURCE.id, true);
      await open(draft);
      await tagWithSeason(DRAFT_RESOURCE.id, false);
      expect((await submit(page, button('resources.admin.button.publish'))).status()).toBe(409);
      await review('publish-refused', 1);
      await open(draft);
      await touchResource(DRAFT_RESOURCE.id);
      expect((await submit(page, button('resources.admin.button.save'))).status()).toBe(409);
      await expect(page.getByRole('alert')).toContainText(words['resources.admin.refused.stale']);
      await review('stale', 1);

      // The two questions, and the page of an address that names no resource.
      await open(full);
      expect((await submit(page, button('resources.admin.button.removePdf'))).status()).toBe(200);
      await expect(page.getByRole('alert')).toBeVisible();
      await review('remove-question', 1);
      await open(bare);
      expect((await submit(page, button('resources.admin.button.delete'))).status()).toBe(200);
      await expect(page.getByRole('alert')).toBeVisible();
      await review('delete-question', 1);
      await open(`${LIST_PATH}/${randomUUID()}`, '', 404);
      await review('missing', 0);
      expect(blockedRequests).toEqual([]);
    });
  }
});
