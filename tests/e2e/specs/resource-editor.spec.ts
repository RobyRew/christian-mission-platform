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
  follow,
  keyTo,
  openRow,
  openTranslations,
  screenRules,
  signIn,
  submit,
  typeInto,
} from '../support/staff-browser.ts';

// docs/slices/P1-08.md, part 2, acceptance test 32, at the place Materials (docs/slices/P1-23.md, section 4 and picture
// 34): an Editor starts with a file, a PDF in Romanian, which makes a lesson of the season in the frame; gives it its
// Romanian title and an English link, takes it out of the season and puts it back, publishes it, finds it on the public
// page and opens its file, withdraws it, and finds it gone with its file answering 404; then deletes it, after the
// question, which leaves the materials as they were. In WebKit on a phone, with script turned off in the browser and
// every control reached and pressed with the keyboard (ruling 24): the pages carry scripts that make the same acts
// quicker, and nothing of this test asks for one.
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

/** The place. Its posts keep the addresses they had, under `/admin/resources`. */
const PLACE = '/materials';
/** The strip that takes a file or a link, and the sheets of the two questions. */
const STRIP = '#material-new';
const DELETE_SHEET = 'material-delete-sheet';
const REMOVE_SHEET = 'item-en-remove-sheet';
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

/** The line that says what was just done (ruling 21; components/panel/DoneLine.astro). */
function doneLine(page: Page): Locator {
  return page.locator('#done-line');
}

/** The row of a material's page that holds the file or the link of a language. */
function itemRow(page: Page, language: 'en' | 'ro' | 'es'): Locator {
  return page.locator(`#item-${language}`);
}

/** Opens the sheet of a question by the button that names it, which the browser does without a script. */
async function openSheet(page: Page, id: string): Promise<Locator> {
  const sheet = page.locator(`#${id}`);
  await keyTo(page, page.locator(`main [popovertarget="${id}"]`).first());
  await page.keyboard.press('Space');
  await expect(sheet).toBeVisible();
  return sheet;
}

/** The field of one language of a text in three languages, by the text's legend. */
function textField(page: Page, legend: string, language: string): Locator {
  return page
    .getByRole('group', { name: legend, exact: true })
    .getByLabel(new RegExp(`^${language}`, 'u'));
}

/**
 * Presses a button with the keyboard and checks that the post is answered 303 and that the page it leads to, at
 * `path`, has `words` in the line that says what was done.
 */
async function act(
  page: Page,
  button: Locator,
  action: 'add' | 'save' | 'link.set' | 'seasons' | 'publish' | 'unpublish' | 'delete',
  path: string,
  words: string,
): Promise<void> {
  expect((await submit(page, button)).status(), action).toBe(303);
  await expect(page).toHaveURL(
    (url) => url.pathname === path && url.searchParams.get('done') === action,
  );
  await expect(doneLine(page)).toContainText(words);
}

/** The one primary action of the page is `control`. */
async function expectPrimary(page: Page, control: Locator): Promise<void> {
  await expect(page.locator('main .rw-btn--primary:visible')).toHaveCount(1);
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

    test('an Editor makes a lesson of a PDF, gives it a title, a link and a season, publishes it, withdraws it and deletes it', async ({
      page,
      request,
      blockedRequests,
    }, testInfo) => {
      const suffix = randomBytes(3).toString('hex');
      const title = { en: `Example lesson ${suffix}`, ro: `Lecție exemplu ${suffix}` };
      const body = Buffer.from(generatedPdf(UPLOAD_BYTES));

      await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT.flow));
      await enrolSam(page);
      await signIn(page, SAM, PLACE);

      // The one primary action of the place is Add, which opens the strip; there it is the strip's own.
      await expect(
        page.getByRole('heading', { level: 1, name: en['panel.tab.materials'], exact: true }),
      ).toBeVisible();
      const start = page.getByRole('link', { name: en['materials.add'], exact: true });
      await expectPrimary(page, start);
      await follow(page, start, PLACE);
      const strip = page.locator(STRIP);
      const add = strip.getByRole('button', { name: en['materials.add'], exact: true });
      await expectPrimary(page, add);

      // The PDF of a new lesson, in Romanian. The file field is reached with the keyboard; the file is given by the
      // runner, in place of the platform's picker, which is outside the page.
      const file = strip.locator('input[type="file"]');
      await keyTo(page, file);
      await file.setInputFiles({
        name: 'example-lesson_RO.pdf',
        mimeType: 'application/pdf',
        buffer: body,
      });
      // A new lesson is what the strip offers first.
      await expect(strip.getByLabel(en['materials.where'], { exact: true })).toHaveValue(
        'new.lesson',
      );
      await choose(
        page,
        strip.getByLabel(en['resources.admin.field.locale'], { exact: true }),
        en['resources.admin.language.ro'],
        'ro',
      );
      await typeInto(
        page,
        strip.getByLabel(en['resources.admin.field.title'], { exact: true }),
        title.en,
      );
      await act(page, add, 'add', PLACE, fill(en['materials.done.add'], { title: title.en }));
      await expect(doneLine(page)).toContainText(en['materials.done.unseen']);
      const id = new URL(page.url()).searchParams.get('row');
      if (id === null) throw new Error('The address after a new material does not name it');
      made.push(id);
      await expect(page.locator(`#material-${id}`)).toHaveAttribute(
        'href',
        new RegExp(`^${PLACE}/${id}`, 'u'),
      );

      // Its page, opened by address: the row may stand in the fold of a long list.
      const path = `${PLACE}/${id}`;
      await page.goto(`${APP_ORIGIN}${path}`);
      await expect(page.getByRole('heading', { level: 1, name: title.en })).toBeVisible();
      await expect(
        itemRow(page, 'ro').getByRole('link', {
          name: fill(en['resources.admin.item.pdf'], { size: '3 kB' }),
        }),
      ).toBeVisible();

      // Its title in Romanian.
      const legend = en['resources.admin.field.title'];
      const texts = page.locator('#texts');
      await openRow(page, texts.locator('> details'));
      await openTranslations(page, texts.getByRole('group', { name: legend, exact: true }));
      await typeInto(page, textField(page, legend, en['resources.admin.language.ro']), title.ro);
      await act(
        page,
        texts.getByRole('button', { name: en['materials.save'], exact: true }),
        'save',
        path,
        en['resources.admin.done.save'],
      );

      // The link of English.
      const english = itemRow(page, 'en');
      await openRow(page, english.locator('> details'));
      await typeInto(
        page,
        english.getByLabel(en['resources.admin.field.url'], { exact: true }),
        LINK,
      );
      await act(
        page,
        english.getByRole('button', { name: en['resources.admin.button.link'] }),
        'link.set',
        path,
        en['resources.admin.done.link.set'],
      );
      await expect(english.getByRole('link', { name: LINK, exact: true })).toHaveAttribute(
        'href',
        LINK,
      );

      // The season in the frame, which the strip gave it: one press takes it away, and then it is of every season; the
      // next gives it back.
      const season = page.getByRole('button', { name: CURRENT_SEASON.name.en, exact: true });
      const every = page.getByRole('button', { name: en['materials.everySeason'], exact: true });
      const saved = en['resources.admin.done.seasons'];
      await expect(season).toHaveAttribute('aria-pressed', 'true');
      await act(page, season, 'seasons', path, saved);
      await expect(season).toHaveAttribute('aria-pressed', 'false');
      await expect(every).toHaveAttribute('aria-pressed', 'true');
      await act(page, season, 'seasons', path, saved);
      await expect(season).toHaveAttribute('aria-pressed', 'true');
      await expect(every).toHaveAttribute('aria-pressed', 'false');

      // Published: "Publish" is the one primary action until it is pressed.
      const publish = page.getByRole('button', {
        name: en['resources.admin.button.publish'],
        exact: true,
      });
      await expectPrimary(page, publish);
      await act(
        page,
        publish,
        'publish',
        path,
        fill(en['materials.done.publish'], { title: title.en }),
      );
      await expect(publish).toHaveCount(0);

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
        fill(en['materials.done.unpublish'], { title: title.en }),
      );
      const gone = await page.goto(PUBLIC_PAGE);
      expect(gone?.status()).toBe(200);
      await expect(page.getByRole('heading', { name: title.en, exact: true })).toHaveCount(0);
      expect((await request.get(`${WEB_HOME_ORIGIN}${href}`)).status()).toBe(404);

      // Deleted: the button opens the question and posts nothing; its answer removes the lesson and leads to the list,
      // which no longer holds it.
      await page.goto(`${APP_ORIGIN}${path}`);
      const question = await openSheet(page, DELETE_SHEET);
      await expect(question).toContainText(
        fill(en['resources.admin.confirm.delete'], { name: title.en }),
      );
      await act(
        page,
        question.getByRole('button', { name: en['resources.admin.button.delete'], exact: true }),
        'delete',
        PLACE,
        en['resources.admin.done.delete'],
      );
      await expect(page.locator(`#material-${id}`)).toHaveCount(0);

      // A song without a file: its title in the strip, and then its words on its page, which opens at them.
      await follow(page, start, PLACE);
      await choose(
        page,
        strip.getByLabel(en['materials.where'], { exact: true }),
        en['materials.new.song'],
        'new.song',
      );
      await typeInto(
        page,
        strip.getByLabel(en['resources.admin.field.title'], { exact: true }),
        `Example song ${suffix}`,
      );
      expect((await submit(page, add)).status()).toBe(303);
      const words = page.locator('#song-en-lyrics');
      await expect(words).toBeVisible();
      made.push(new URL(page.url()).pathname.slice(PLACE.length + 1));
      await typeInto(page, words, 'Example words of a song');
      const keep = page
        .locator('#song-en')
        .getByRole('button', { name: en['resources.admin.button.lyrics'], exact: true });
      expect((await submit(page, keep)).status()).toBe(303);
      await expect(doneLine(page)).toHaveText(en['resources.admin.done.lyrics.set']);
      expect(blockedRequests).toEqual([]);
    });
  });

  // With script turned on in the browser, which the rules of WCAG are measured by (support/a11y.ts).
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
      // Twenty-one screens, each at six widths.
      test.setTimeout(350_000);
      const shots = process.env['RESOURCE_EDITOR_SHOTS'] !== undefined;
      if (shots) await mkdir(SHOTS_DIR, { recursive: true });
      await writeEditorResources();

      await page.context().setExtraHTTPHeaders(clientOf(testInfo, CLIENT[lang]));
      await enrolSam(page);
      await signIn(page, SAM, PLACE);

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
        await page.locator('main .pn-page details').evaluateAll((rows) => {
          for (const row of rows) if (row instanceof HTMLDetailsElement) row.open = true;
        });
      }

      /**
       * Draws the open page at each review width, with as many primaries as the screen has, every control pressed in a
       * height of 44 points or more, nothing wider than the screen, no chosen option wider than its select, a control
       * at fault in the danger colour, and no rule of WCAG 2.2 AA broken at the narrowest and the widest; saves its
       * picture when asked.
       */
      async function review(screen: string, primaries: number): Promise<void> {
        await openEvery();
        await expect(page.locator('main .rw-btn--primary:visible'), screen).toHaveCount(primaries);
        for (const [width, height] of WIDTHS) {
          const at = `${screen} at ${String(width)}`;
          await page.setViewportSize({ width, height });
          const measured = await page.evaluate(() => {
            const controls = document.querySelectorAll(
              // The page's own controls: the frame around it (its title, its season, its places) is the app's.
              'main .pn-page :is(a, button, summary, select, textarea, input:not([type="hidden"], [type="checkbox"], [type="radio"]))',
            );
            // A control that is not drawn, as the button that prints without its script, is no target; nor is one a
            // keyboard does not reach and nobody sees.
            const drawn = [...controls].filter(
              (control) => control.getClientRects().length > 0 && !control.matches('.pn-hidden'),
            );
            // A title, a letter of a language or a small button takes the press in the box its `::after` draws around
            // it, which is taller than its words.
            const pressed = (control: Element): number =>
              Math.max(
                control.getBoundingClientRect().height,
                parseFloat(getComputedStyle(control, '::after').height) || 0,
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
            // The title of a material is as long as the office made it: the strip says it whole in the line under the file.
            const said = document.querySelector('[data-strip-line]')?.textContent ?? '';
            return {
              cut: cut
                .map((select) => select.selectedOptions[0])
                .filter((option) => !said.includes(option?.dataset['title'] ?? option?.text ?? ''))
                .map((option) => option?.text),
              overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              small: drawn
                .filter((control) => pressed(control) < 43.5)
                .map((control) => control.outerHTML.slice(0, 160)),
            };
          });
          expect.soft(measured.overflow, at).toBeLessThanOrEqual(0);
          expect.soft(measured.cut, `the options cut by their select of ${at}`).toEqual([]);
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
          if (shots) {
            await page.screenshot({
              path: `${SHOTS_DIR}${screen}-${lang}-${String(width)}.png`,
              fullPage: true,
            });
          }
        }
      }

      const full = `${PLACE}/${FULL_RESOURCE.id}`;
      const draft = `${PLACE}/${DRAFT_RESOURCE.id}`;
      const bare = `${PLACE}/${BARE_RESOURCE.id}`;
      const button = (key: 'resources.admin.button.publish' | 'materials.save'): Locator =>
        page.getByRole('button', { name: words[key], exact: true });
      const nameOf = (title: { en: string; ro?: string; es?: string }): string =>
        title[lang] ?? title.en;

      // The season's list; every year's, whole, with nothing under its chips, and after an action, with its Undo and
      // without; and the place while there is no material at all, which shows the strip.
      await open(PLACE);
      await expect(
        page.getByRole('heading', {
          level: 2,
          name: new RegExp(`^${words['materials.songs']}`, 'u'),
        }),
      ).toBeVisible();
      await review('list', 1);
      await open(PLACE, 'all=1');
      await expect(page.locator(`#material-${BARE_RESOURCE.id}`)).toBeVisible();
      await review('list-years', 1);
      await open(PLACE, 'all=1&kind=planning&published=yes');
      await expect(page.getByText(words['materials.nothing'])).toBeVisible();
      await review('list-nothing', 1);
      await open(PLACE, `all=1&done=publish&row=${FULL_RESOURCE.id}`);
      await expect(doneLine(page)).toHaveText(
        fill(words['materials.done.publish'], { title: nameOf(FULL_RESOURCE.title) }),
      );
      await expect(page.getByRole('button', { name: words['panel.undo'] })).toBeVisible();
      await review('list-undo', 1);
      await open(PLACE, 'done=delete');
      await expect(doneLine(page)).toHaveText(words['resources.admin.done.delete']);
      await review('list-done', 1);
      await withNoResources(async () => {
        await open(PLACE);
        await expect(page.getByText(words['materials.empty'])).toBeVisible();
        await review('list-empty', 1);
      });

      // The strip: for a file, for the file a material misses, for a link, and refused with the fault said under the
      // address and the values kept.
      const strip = page.locator(STRIP);
      await open(PLACE, 'add=1');
      await review('strip', 1);
      await open(PLACE, `all=1&add=1&to=${FULL_RESOURCE.id}&locale=es`);
      await expect(strip.locator('select[name="locale"]')).toHaveValue('es');
      await review('strip-missing', 1);
      await open(PLACE, 'add=link');
      await review('strip-link', 1);
      // A file let go over the page while the strip is open for a link takes the place of the link.
      await strip.locator('input[name="url"]').fill(LINK);
      const taken = await page.evaluate(() => {
        const files = new DataTransfer();
        files.items.add(new File(['example'], 'A-day-by-the-lake_RO.pdf'));
        const press = { dataTransfer: files, bubbles: true, cancelable: true };
        document.body.dispatchEvent(new DragEvent('dragover', press));
        const drop = new DragEvent('drop', press);
        document.body.dispatchEvent(drop);
        return drop.defaultPrevented;
      });
      expect(taken).toBe(true);
      await expect(strip.locator('input[name="url"]')).toHaveCount(0);
      await expect(strip.locator('input[type="file"]')).toBeEnabled();
      await expect(strip.getByText('A-day-by-the-lake_RO.pdf')).toBeVisible();
      await expect(strip.locator('select[name="locale"]')).toHaveValue('ro');
      await open(PLACE, 'add=link');
      const refusedTitle = strip.locator('input[name="title"]');
      await strip.locator('input[name="url"]').fill(LINK);
      await refusedTitle.fill('<b>Example</b>');
      const send = strip.getByRole('button', { name: words['materials.add'], exact: true });
      expect((await submit(page, send)).status()).toBe(422);
      await expect(refusedTitle).toHaveValue('<b>Example</b>');
      await expect(refusedTitle).toHaveAttribute('aria-invalid', 'true');
      await expect(strip.getByRole('alert')).toHaveText(words['resources.admin.fault.markup']);
      await review('strip-refused', 1);

      // A material: published with everything, with only a draft season, and without a file. "Publish" is drawn where
      // the store would take it, and nothing else of the page is primary.
      await open(full);
      await review('published', 0);
      // The same one as its readers have it, by the way at the title's end.
      await page.getByRole('link', { name: words['record.read'], exact: true }).click();
      await expect(page).toHaveURL(/[?&]read=1/);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(nameOf(FULL_RESOURCE.title));
      await review('read', 0);
      await open(draft);
      await expect(page.getByText(words['materials.row.draft'])).toBeVisible();
      await review('draft-season', 0);
      await open(bare);
      await expect(page.getByText(words['materials.needsWords'])).toBeVisible();
      await review('bare', 0);
      await open(bare, 'error=upload.type');
      await expect(page.getByRole('alert')).toHaveText(words['resources.admin.error.type']);
      await review('upload-refused', 0);

      // A link of an address that is not accepted, refused beside its field.
      await open(bare);
      const row = itemRow(page, 'es');
      const address = row.getByLabel(words['resources.admin.field.url'], { exact: true });
      await address.fill('http://example.org/song');
      const set = row.getByRole('button', { name: words['resources.admin.button.link'] });
      expect((await submit(page, set)).status()).toBe(422);
      await expect(address).toHaveValue('http://example.org/song');
      await expect(address).toHaveAttribute('aria-invalid', 'true');
      await review('link-refused', 0);

      // A publication refused for the season, whose tag went after the page was drawn (ruling 30 draws no
      // "Publish" without it), and a save against a version that is no longer the newest.
      await tagWithSeason(DRAFT_RESOURCE.id, true);
      await open(draft);
      await review('publishable', 1);
      await tagWithSeason(DRAFT_RESOURCE.id, false);
      expect((await submit(page, button('resources.admin.button.publish'))).status()).toBe(409);
      await review('publish-refused', 0);
      await open(draft);
      await touchResource(DRAFT_RESOURCE.id);
      expect((await submit(page, button('materials.save'))).status()).toBe(409);
      await expect(page.getByRole('alert')).toContainText(words['resources.admin.refused.stale']);
      await review('stale', 0);

      // The two questions, each in the sheet its button opens, and the page of an address that names no material.
      await open(full);
      await expect(await openSheet(page, REMOVE_SHEET)).toContainText(words['materials.fileGone']);
      await review('remove-question', 0);
      await open(bare);
      await expect(await openSheet(page, DELETE_SHEET)).toContainText(words['materials.allGone']);
      await review('delete-question', 0);
      await open(`${PLACE}/${randomUUID()}`, '', 404);
      await review('missing', 0);
      expect(blockedRequests).toEqual([]);
    });
  }
});
