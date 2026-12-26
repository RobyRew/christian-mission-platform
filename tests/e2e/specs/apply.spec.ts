import { mkdir } from 'node:fs/promises';

import type { Locator, Page, TestInfo } from '@playwright/test';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { es } from '../../../packages/i18n/src/messages/es.ts';
import { ro } from '../../../packages/i18n/src/messages/ro.ts';
import { a11yViolations, settled } from '../support/a11y.ts';
import {
  applicant,
  applicationOf,
  APPLICATIONS_PATH,
  type ApplyLocale,
  APPLY_PATH,
  BORN,
  codeMailedTo,
  control,
  field,
  fillChurch,
  fillGuardian,
  fillRest,
  fillSafety,
  fillYou,
  footprint,
  freeAccount,
  mailsTo,
  NOTHING,
  openForm,
  otherThan,
  press,
  suspend,
  unhurried,
  withLowestAge,
} from '../support/apply-fixture.ts';
import { expect, test } from '../support/fixtures.ts';
import { ensureGuardianKeys } from '../support/guardian-fixture.ts';
import { HOME_SEASON } from '../support/home-fixture.ts';
import { APP_ORIGIN, clientHeaders, FAKE_IDP, HOME_TAG, IDP_ORIGIN } from '../support/servers.ts';
import { endProviderSessions } from '../support/staff-browser.ts';

// docs/slices/P1-19.md, "The flow" and its rules, in a browser at a phone's and a wide screen's size, with the
// built `app` on the home database:
//
// (a) someone without an account is told of the answers that are missing and led to them, sends, reads the code in
//     the queued message, types a wrong one and then the right one; the database holds no person, no address and no
//     application before that (rule 3), nor does the device keep a draft after it (rule 2);
// (b) a birth date under 18 brings the guardian's section, and the guardian is written to;
// (c) a tab closed and opened again has the answers back, but the health, pastor, guardian and emergency ones;
// (d) coming back by email and code, changing an answer, and withdrawing;
// (e) an account without an email signs in and ties itself to the person;
// (f) the form without a script;
// (g) axe-core on each state these tests reach, with nothing wider than the page and nothing at fault under the bar;
// (h) what the script chooses for the person, and what they take back; and
// (i) what the season promises, said once beside the form, and the refusal of someone younger than it takes: at the
//     birth date, before an address is proven, with nothing kept in the database or on the device
//     (docs/slices/P1-22.md, P-297).
//
// Tagged `@home`: the tests write in the home database, so they run in the invocation of one worker. Each names a
// client of its own, for the limits by network address. `APPLY_SHOTS` names a folder that takes a picture of each
// state in the languages of `LOOKS`.

const SIZES = [
  { name: 'phone', width: 390, height: 844, wide: false },
  { name: 'wide', width: 1440, height: 900, wide: true },
] as const;
type Size = (typeof SIZES)[number];

// A control that is not there fails its own step, not the whole test's time.
test.use({ actionTimeout: 15_000, navigationTimeout: 30_000 });

const WORDS = { en, ro } as const;
const KIT = FAKE_IDP.users.find((user) => user.id === 'user-kit');
if (KIT === undefined) throw new Error('The stand-in has no account without an email');

const SHOTS = process.env['APPLY_SHOTS'];

/** The first of the clients of a test's posts, one for each size and attempt. */
const CLIENT = {
  a: 191,
  b: 195,
  c: 199,
  d: 203,
  e: 207,
  f: 211,
  g: 215,
  h: 219,
  i: 223,
  j: 227,
  k: 131,
} as const;

async function asClient(
  page: Page,
  test: keyof typeof CLIENT,
  size: Size,
  testInfo: TestInfo,
): Promise<void> {
  const client = CLIENT[test] + (size.wide ? 2 : 0) + testInfo.retry;
  await page.context().setExtraHTTPHeaders(clientHeaders(client));
}

/**
 * axe-core on a page of a browser that runs no script, where it cannot run itself: the page as it stands is
 * given to a page that does, at the same address and without its own scripts.
 */
async function unscriptedViolations(
  page: Page,
): Promise<Awaited<ReturnType<typeof a11yViolations>>> {
  const browser = page.context().browser();
  if (browser === null) throw new Error('The page has no browser');
  const url = page.url().split('#')[0] ?? '';
  const body = (await page.content()).replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
  const context = await browser.newContext({
    // The runner gives a new context the test's own options, this one among them.
    javaScriptEnabled: true,
    viewport: page.viewportSize(),
    reducedMotion: 'reduce',
  });
  try {
    const copy = await context.newPage();
    await copy.route(
      (asked) => asked.href === url,
      (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body }),
    );
    await copy.goto(url);
    // The bar over the foot of the page is put at its end: a field that happens to lie half under it, and that a
    // scroll brings out, would be measured by the half that shows.
    await copy.addStyleTag({ content: '.one-bar { position: static !important; }' });
    await settled(copy);
    return await a11yViolations(copy);
  } finally {
    await context.close();
  }
}

/** Puts the bar over the foot of the page at the end of the form, or back; its policy refuses a style sheet. */
async function placeBar(page: Page, position: 'static' | ''): Promise<void> {
  await page.locator('.one-bar').evaluateAll((bars, value) => {
    for (const bar of bars) (bar as HTMLElement).style.position = value;
  }, position);
}

/** Holds what a page is measured for, and takes its picture when a folder is named. */
async function look(
  page: Page,
  name: string,
  a: { size: Size; locale?: ApplyLocale; unscripted?: boolean },
): Promise<void> {
  if (a.unscripted === true) {
    expect(await unscriptedViolations(page), name).toEqual([]);
  } else {
    await settled(page);
    // As in `unscriptedViolations`: a field that happens to lie half under the bar is measured whole.
    await placeBar(page, 'static');
    expect(await a11yViolations(page), name).toEqual([]);
    await placeBar(page, '');
  }
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over, `${name}: nothing is wider than the page`).toBeLessThanOrEqual(0);
  if (SHOTS === undefined) return;
  await mkdir(SHOTS, { recursive: true });
  const file = `${SHOTS}/${name}-${a.size.name}-${a.locale ?? 'en'}`;
  await page.screenshot({ path: `${file}.png` });
  await page.screenshot({ path: `${file}-whole.png`, fullPage: true });
}

/** The control that has the focus is on the screen, and nothing that floats lies over it. */
async function expectSeen(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const element = document.activeElement;
        if (element === null || element === document.body) return 'no focus';
        const box = element.getBoundingClientRect();
        const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
        const top = document.elementFromPoint(middle.x, middle.y);
        const near = element.closest('label') ?? element;
        const seen = top !== null && (near.contains(top) || top.contains(element));
        return seen ? 'seen' : `under ${top?.className ?? 'nothing'}`;
      }),
    )
    .toBe('seen');
}

/**
 * The page of an application is one column at every width: the parts of its sheet start and end together, and its title
 * starts where they do.
 */
async function expectOneColumn(page: Page): Promise<void> {
  const edges = (parts: Element[]): string[] =>
    parts.map((part) => {
      const { left, right } = part.getBoundingClientRect();
      return `${String(Math.round(left))} to ${String(Math.round(right))}`;
    });
  const sheet = await page.locator('.own-sheet > :not(.own-sky)').evaluateAll(edges);
  expect(sheet.length).toBeGreaterThan(2);
  expect([...new Set(sheet)]).toHaveLength(1);
  const [title = ''] = await page.locator('.own-title').evaluateAll(edges);
  expect(title.split(' to ')[0]).toBe(sheet[0]?.split(' to ')[0]);
}

/** On the narrowest phone, with the text at twice its size and every row open, nothing is wider than the page. */
async function expectLargeTextFits(page: Page): Promise<void> {
  const before = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 640 });
  const over = await page.evaluate(() => {
    const root = document.documentElement;
    const closed = [...document.querySelectorAll<HTMLDetailsElement>('.own details:not([open])')];
    for (const row of closed) row.open = true;
    root.style.fontSize = '200%';
    const wider = root.scrollWidth - root.clientWidth;
    root.style.fontSize = '';
    for (const row of closed) row.open = false;
    return wider;
  });
  expect(over).toBeLessThanOrEqual(0);
  if (before !== null) await page.setViewportSize(before);
}

function send(page: Page): Locator {
  return page.locator('[data-send]');
}

/**
 * Types the code of the message: with a script the sixth digit sends it. Where the `fetch` before it failed, the
 * server drew the card of the code, and its two seconds begin there: a person is in their messages meanwhile.
 */
async function typeCode(page: Page, code: string): Promise<void> {
  await unhurried(page);
  await control(page, 'code').pressSequentially(code);
}

/** Someone new fills everything in, sends and proves the address: the page after sending. */
async function apply(
  page: Page,
  name: string,
  locale: ApplyLocale = 'en',
): Promise<ReturnType<typeof applicant>> {
  const who = applicant(name);
  await openForm(page, locale);
  await fillYou(page, who);
  await fillChurch(page);
  await fillSafety(page);
  await fillRest(page);
  await send(page).click();
  await expect(control(page, 'code')).toBeFocused();
  await typeCode(page, await codeMailedTo(who.email));
  await page.waitForURL((url) => url.searchParams.has('sent'));
  return who;
}

for (const size of SIZES) {
  test.describe(`applying with no account first, ${size.name} (P1-19) ${HOME_TAG}`, () => {
    test.use({
      viewport: { width: size.width, height: size.height },
      ...(size.wide ? { isMobile: false, hasTouch: false, deviceScaleFactor: 1 } : {}),
    });

    test.beforeAll(async () => {
      await ensureGuardianKeys();
    });

    for (const locale of ['en', 'ro'] as const) {
      const t = WORDS[locale];
      test(`(a, g) a missing answer, a wrong code, the right one, and the page after sending, in ${locale}`, async ({
        page,
        blockedRequests,
      }, testInfo) => {
        test.setTimeout(180_000);
        await asClient(page, locale === 'en' ? 'a' : 'g', size, testInfo);
        const who = applicant('Vera');
        await openForm(page, locale);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await look(page, '1-opens', { size, locale });

        // The help of a field opens beside it by its button, and Escape closes it.
        const help = field(page, 'email').locator('[data-info]');
        await help.click();
        await expect(page.getByText(t['applyOne.help.email'])).toBeVisible();
        await expect(help).toHaveAttribute('aria-expanded', 'true');
        await page.keyboard.press('Escape');
        await expect(page.getByText(t['applyOne.help.email'])).toBeHidden();

        await fillYou(page, who);
        await expect(control(page, 'phoneCountry')).toHaveValue('RO');
        await expect(control(page, 'country')).toHaveValue('RO');
        await fillSafety(page);
        await fillRest(page);
        await look(page, '2-half-filled', { size, locale });

        // Sent without the church's part: the fields are named, and a press on one leads to it.
        await send(page).click();
        const summary = page.locator('[data-summary]');
        await expect(summary).toBeVisible();
        await expect(summary.getByRole('heading')).toBeFocused();
        await expect(field(page, 'church').locator('[data-fault]')).toHaveText(
          t['apply.error.required'],
        );
        await expect(control(page, 'church')).toHaveAttribute('aria-invalid', 'true');
        await look(page, '3-faults', { size, locale });
        await summary.getByRole('link', { name: t['applyOne.field.church'] }).click();
        await expect(control(page, 'church')).toBeFocused();
        await expectSeen(page);
        expect(await footprint(who)).toEqual(NOTHING);

        await fillChurch(page);
        await expect(field(page, 'church').locator('[data-fault]')).toHaveText('');
        await send(page).click();
        await expect(page.locator('[data-codebox]')).toBeVisible();
        await expect(page.locator('[data-code-email]')).toHaveText(who.email);
        await expect(control(page, 'code')).toBeFocused();
        await expectSeen(page);
        await look(page, '4-code', { size, locale });

        // The message carries the code; a wrong one is said beside the field, and the next may be typed.
        const code = await codeMailedTo(who.email);
        await typeCode(page, otherThan(code));
        await expect(field(page, 'code').locator('[data-fault]')).toHaveText(
          t['applyOne.code.wrong'],
        );
        await expect(control(page, 'code')).toBeFocused();
        await expect(control(page, 'code')).toHaveValue('');
        await look(page, '5-code-wrong', { size, locale });
        expect(await footprint(who)).toEqual(NOTHING);

        await typeCode(page, code);
        await page.waitForURL((url) => url.searchParams.has('sent'));
        // The page after sending is the page of the application, with one line that says what happened.
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(
          t['applicationPage.state.sent'],
        );
        await expect(page.locator('.own').getByRole('status')).toHaveText(
          t['applicationPage.done.sent'],
        );
        await look(page, '6-sent', { size, locale });
        expect(await footprint(who)).toEqual({
          people: 1,
          contacts: 1,
          applications: ['submitted'],
        });
        expect(await mailsTo(who.email, 'application.received')).toBe(1);
        // Nothing of the form stays on the device.
        expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
        // Neither the address nor an answer is in an address of the browser.
        expect(page.url()).not.toContain(who.email.split('@')[0] ?? '');

        // Opened again from its own address, without the line.
        await page.goto(`${APP_ORIGIN}${APPLY_PATH}?lang=${locale}`);
        await expect(page.locator('[data-status="submitted"]')).toBeVisible();
        await expect(page.locator('.own').getByRole('status')).toHaveCount(0);
        await expectOneColumn(page);
        await look(page, '7-status', { size, locale });
        expect(blockedRequests).toEqual([]);
      });
    }

    test("(b, g) a birth date under 18 brings the guardian's section, and the guardian is written to", async ({
      page,
    }, testInfo) => {
      test.setTimeout(120_000);
      await asClient(page, 'b', size, testInfo);
      const locale = 'ro';
      const who = applicant('Mina', BORN.minor);
      const parent = applicant('Gina');
      await openForm(page, locale);
      const guardian = page.locator('#section-guardian');
      await expect(guardian).toBeHidden();
      await fillYou(page, who);
      await control(page, 'city').press('Tab');
      await expect(guardian).toBeVisible();
      await expect(page.locator('[data-say]')).toHaveText(ro['applyOne.say.guardian']);

      // An adult's date takes the section away, and its fields are then no part of the post.
      await control(page, 'birthDate.year').fill(BORN.adult);
      await control(page, 'birthDate.year').blur();
      await expect(guardian).toBeHidden();
      await expect(control(page, 'guardian.name')).toBeDisabled();
      await control(page, 'birthDate.year').fill(BORN.minor);
      await control(page, 'birthDate.year').blur();
      await expect(guardian).toBeVisible();

      await fillChurch(page);
      await fillSafety(page);
      await fillRest(page);
      // Sent without the guardian: the person is led to the part that came.
      await send(page).click();
      const missing = page.locator('[data-summary]').getByRole('link').first();
      await expect(missing).toHaveText(
        `${ro['applyOne.section.guardian']}: ${ro['applyOne.field.name']}`,
      );
      await missing.click();
      await expect(control(page, 'guardian.name')).toBeFocused();
      await expectSeen(page);
      await fillGuardian(page, parent.email);
      await guardian.scrollIntoViewIfNeeded();
      await look(page, '8-guardian', { size, locale });

      await send(page).click();
      await expect(page.locator('[data-codebox]')).toBeVisible();
      expect(await mailsTo(parent.email, 'guardian.consent_request')).toBe(0);
      await typeCode(page, await codeMailedTo(who.email));
      await page.waitForURL((url) => url.searchParams.has('sent'));
      // Under 18 the page after sending is that of who waits for a parent: when they were asked, and "Ask again".
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        ro['applicationPage.state.parent'],
      );
      await expect(
        page.getByRole('button', { name: ro['applicationPage.guardian.ask'], exact: true }),
      ).toBeVisible();
      await look(page, '9-sent-minor', { size, locale });
      expect((await applicationOf(who)).minor).toBe(true);
      expect(await mailsTo(parent.email, 'guardian.consent_request')).toBe(1);
    });

    test('(g, i) someone younger than the season takes is told at the birth date, and nothing of them is kept', async ({
      page,
    }, testInfo) => {
      test.setTimeout(120_000);
      await asClient(page, 'k', size, testInfo);
      const locale = 'ro';
      const who = applicant('Ilinca', BORN.minor);
      const key = `apply:${HOME_SEASON.slug}`;
      const kept = (): Promise<string | null> =>
        page.evaluate((name) => localStorage.getItem(name), key);
      await withLowestAge(async () => {
        await openForm(page, locale);
        // The card of a wide screen; a phone has the same facts behind "Details" of the strip over the form.
        const facts = page.locator(size.wide ? '.one-season-body' : '.one-strip');
        if (!size.wide) await facts.locator('summary').click();
        const said = (await facts.innerText()).replace(/\s+/g, ' ');
        for (const fact of ['De la 16 ani', '10 iunie 2027', '30 iunie 2027', '20 iulie 2027']) {
          expect(said.split(fact).length - 1, fact).toBe(1);
        }

        await fillYou(page, who);
        await expect.poll(kept).not.toBeNull();
        // The church's part is empty as well, and the birth date is still the one thing said.
        await send(page).click();
        const sentence = 'Misiunea este pentru cei de la 16 ani în sus.';
        const summary = page.locator('[data-summary]');
        await expect(summary.getByRole('heading')).toHaveText(sentence);
        await expect(summary.getByRole('heading')).toBeFocused();
        await expect(summary.getByRole('link')).toHaveCount(1);
        // What a screen reader was told of the sending is taken back with the answer.
        await expect(page.locator('[data-say]')).toHaveText('');
        await expect(field(page, 'birthDate').locator('[data-fault]')).toHaveText(sentence);
        await expect(field(page, 'church').locator('[data-fault]')).toHaveText('');
        await expect(page.locator('[data-codebox]')).toBeHidden();
        expect(await kept()).toBeNull();
        await look(page, '20-too-young', { size, locale });

        // Leaving the field as it is keeps the sentence, and typing elsewhere keeps nothing on the device.
        await summary.getByRole('link').click();
        await expect(control(page, 'birthDate.day')).toBeFocused();
        await expectSeen(page);
        await control(page, 'city').fill('Another Example Town');
        await expect(field(page, 'birthDate').locator('[data-fault]')).toHaveText(sentence);
        await page.waitForTimeout(1_000);
        expect(await kept()).toBeNull();
        expect(await footprint(who)).toEqual(NOTHING);
        expect(await mailsTo(who.email, 'applicant.code')).toBe(0);

        // Another birth date is another answer: the form goes on, and the device keeps it again.
        await control(page, 'birthDate.year').fill(BORN.adult);
        await control(page, 'birthDate.year').blur();
        await expect(field(page, 'birthDate').locator('[data-fault]')).toHaveText('');
        await expect.poll(kept).not.toBeNull();
      });
    });

    test('(c, g) a tab closed and opened again has the answers back, but the ones never kept', async ({
      page,
      context,
    }, testInfo) => {
      test.setTimeout(120_000);
      await asClient(page, 'c', size, testInfo);
      const who = applicant('Dana', BORN.minor);
      await openForm(page);
      await fillYou(page, who);
      await fillChurch(page);
      await fillSafety(page);
      await fillGuardian(page, applicant('Gina').email);
      await press(page, 'hasDependents', 'yes');
      await control(page, 'dependents.0.name').fill('Bo Example');
      await field(page, 'dependents.0.age').locator('[data-step="1"]').click({ clickCount: 3 });
      await press(page, 'dependents.0.tshirtSize', '2-4');
      const key = `apply:${HOME_SEASON.slug}`;
      await expect
        .poll(() => page.evaluate((name) => localStorage.getItem(name), key))
        .toContain('hasDependents');
      const kept = (await page.evaluate((name) => localStorage.getItem(name), key)) ?? '';
      for (const never of [
        'Bo Example',
        'Example Church',
        'Pavel',
        'pastor',
        'Eva',
        '700000002',
        'walnuts',
        'Gina',
        'gina.',
      ]) {
        expect(kept, never).not.toContain(never);
      }
      expect(kept).not.toMatch(/medical|church|guardian|emergency|dependents|consents/);
      await page.close();

      const again = await context.newPage();
      await openForm(again);
      await expect(control(again, 'givenName')).toHaveValue(who.givenName);
      await expect(control(again, 'email')).toHaveValue(who.email);
      await expect(control(again, 'birthDate.year')).toHaveValue(BORN.minor);
      await expect(control(again, 'country')).toHaveValue('RO');
      await expect(again.locator('input[name="languages"][value="ro"]')).toBeChecked();
      await expect(again.locator('input[name="tshirtSize"][value="m"]')).toBeChecked();
      // That children come is known again, and nothing of them.
      await expect(control(again, 'dependents.0.name')).toBeVisible();
      // The date came back, so its section did: with nothing in it.
      await expect(again.locator('#section-guardian')).toBeVisible();
      for (const name of [
        'church',
        'dependents.0.name',
        'dependents.0.age',
        'pastor.name',
        'pastor.reach',
        'emergency.name',
        'emergency.phone',
        'medical.needs',
        'guardian.name',
        'guardian.reach',
      ]) {
        await expect(control(again, name), name).toHaveValue('');
      }
      await expect(again.locator('input[name="medical.hasNeeds"]:checked')).toHaveCount(0);
      await look(again, '10-back-again', { size });

      // "Clear the form" empties the page and the device, and its undoing brings both back.
      const clear = again.locator('[data-clear]');
      await clear.click();
      await expect(control(again, 'givenName')).toHaveValue('');
      expect(await again.evaluate((name) => localStorage.getItem(name), key)).toBeNull();
      await expect(clear).toHaveText(en['applyOne.undo']);
      await clear.click();
      await expect(control(again, 'givenName')).toHaveValue(who.givenName);
      await clear.click();
      await again.reload();
      await expect(control(again, 'givenName')).toHaveValue('');
      expect(await footprint(who)).toEqual(NOTHING);
    });

    test('(h) the answers that are chosen: the code of the language, the size of an age, what is taken back', async ({
      page,
    }, testInfo) => {
      test.setTimeout(90_000);
      await asClient(page, 'c', size, testInfo);
      await openForm(page, 'es');
      // A number typed the way people write it is read in the country of the language, or of the residence.
      await expect(control(page, 'phoneCountry')).toHaveValue('ES');
      await control(page, 'country').selectOption('RO');
      await expect(control(page, 'phoneCountry')).toHaveValue('RO');
      await control(page, 'phone').fill('0722 123 456');
      await control(page, 'phone').blur();
      await expect(field(page, 'phone').locator('[data-fault]')).toHaveText('');
      await expect(control(page, 'emergency.phoneCountry')).toHaveValue('RO');
      // Without one it is said where the person is, and the section is not complete.
      await control(page, 'phoneCountry').selectOption('');
      await control(page, 'phone').focus();
      await control(page, 'phone').blur();
      await expect(field(page, 'phone').locator('[data-fault]')).toHaveText(
        es['applyOne.fault.code'],
      );

      // The size of a child follows the age, and one it has not is not asked for.
      await press(page, 'hasDependents', 'yes');
      const sizes = page.locator('[data-child="1"] [data-sizes]');
      const chosen = page.locator('input[name="dependents.0.tshirtSize"]:checked');
      await expect(sizes).toBeHidden();
      await control(page, 'dependents.0.age').fill('1');
      await expect(sizes).toBeHidden();
      await control(page, 'dependents.0.age').fill('5');
      await expect(chosen).toHaveValue('5-6');
      await press(page, 'dependents.0.tshirtSize', '7-8');
      await control(page, 'dependents.0.age').fill('6');
      await expect(chosen).toHaveValue('7-8');
      const line = await sizes
        .locator('label:visible')
        .evaluateAll((all) => all.map((label) => Math.round(label.getBoundingClientRect().top)));
      expect([...new Set(line)]).toHaveLength(1);
      await look(page, '21-child', { size, locale: 'es' });
      await control(page, 'dependents.0.age').fill('16');
      await expect(chosen).toHaveCount(0);
      await expect(sizes.locator('label:visible')).toHaveText(
        ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'],
        { useInnerText: true },
      );

      // A child taken off the list leaves the focus on what is there to add the next.
      const add = page.locator('details[data-child] > summary:visible');
      await add.click();
      await add.click();
      await page.locator('[data-child="2"] [data-remove]').click();
      await expect(add).toHaveCount(1);
      await expect(add).toBeFocused();

      // An optional answer is taken back by a second press, and "none" stands alone.
      await page.locator('.one-more > summary').click();
      await press(page, 'tripsBefore', 'one');
      await page
        .locator('label', { has: page.locator('[name="tripsBefore"][value="one"]') })
        .click();
      await expect(page.locator('[name="tripsBefore"]:checked')).toHaveCount(0);
      await press(page, 'experienceKinds', 'none');
      await press(page, 'experienceKinds', 'church');
      await expect(page.locator('[name="experienceKinds"]:checked')).toHaveCount(1);
      await press(page, 'experienceKinds', 'none');
      await expect(page.locator('[name="experienceKinds"]:checked')).toHaveValue('none');
      // One that is asked for is not taken back.
      await press(page, 'medical.hasNeeds', 'no');
      await press(page, 'medical.hasNeeds', 'no');
    });

    test('(g) the first question is on the first screen, and a text of twice the size stays in the page', async ({
      page,
    }, testInfo) => {
      await asClient(page, 'j', size, testInfo);
      const first = (): Promise<number> =>
        control(page, 'givenName').evaluate((input) => input.getBoundingClientRect().bottom);
      if (size.wide) {
        // A laptop's window: the sections beside the form are all in it.
        await page.setViewportSize({ width: 1366, height: 768 });
        await openForm(page);
        const last = page.locator('.one-season nav li:not([hidden])').last();
        const foot = (): Promise<number> =>
          last.evaluate((item) => item.getBoundingClientRect().bottom);
        expect(await foot()).toBeLessThanOrEqual(768);
        await control(page, 'consents.privacy').scrollIntoViewIfNeeded();
        expect(await foot()).toBeLessThanOrEqual(768);
        return;
      }
      for (const [width, height] of [
        [390, 844],
        [360, 640],
      ] as const) {
        await page.setViewportSize({ width, height });
        await openForm(page, 'ro');
        // In the site's own font, wider than the one an Apple device draws with.
        await page.evaluate(async () => {
          document.documentElement.style.setProperty('--g-font', "'Inter Variable'");
          await document.fonts.load("16px 'Inter Variable'");
          await document.fonts.ready;
        });
        const bar = await page
          .locator('.one-bar')
          .evaluate((element) => element.getBoundingClientRect().top);
        expect(await first(), String(width)).toBeLessThanOrEqual(bar);
        await look(page, `21-first-screen-${String(width)}`, { size, locale: 'ro' });
      }
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '32px';
      });
      await press(page, 'hasDependents', 'yes');
      await page.locator('.one-more > summary').click();
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 700 });
        const over = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(over, String(width)).toBeLessThanOrEqual(0);
        await expect(page.locator('.one-bar')).toHaveCSS('position', 'static');
        await look(page, `22-large-text-${String(width)}`, { size, locale: 'ro' });
      }
    });

    test('(c) a post whose fetch fails goes by itself, and "Clear the form" empties the page drawn again', async ({
      page,
    }, testInfo) => {
      await asClient(page, 'j', size, testInfo);
      const who = applicant('Raul', BORN.minor);
      await openForm(page);
      await fillYou(page, who);
      const address = `${APP_ORIGIN}${APPLY_PATH}`;
      await page.route(
        (url) => url.href.startsWith(address),
        (route) => (route.request().resourceType() === 'fetch' ? route.abort() : route.continue()),
      );
      const drawn = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' && response.request().isNavigationRequest(),
      );
      await send(page).click();
      expect((await drawn).status()).toBe(422);
      await expect(page.locator('[data-summary]').getByRole('heading')).toBeFocused();
      await expect(control(page, 'givenName')).toHaveValue(who.givenName);
      await expect(page.locator('#section-guardian')).toBeVisible();

      await page.locator('[data-clear]').click();
      await expect(control(page, 'givenName')).toHaveValue('');
      await expect(control(page, 'birthDate.year')).toHaveValue('');
      await expect(page.locator('input[name="languages"]:checked')).toHaveCount(0);
      await expect(page.locator('#section-guardian')).toBeHidden();
      await expect(control(page, 'guardian.name')).toBeDisabled();
      expect(await footprint(who)).toEqual(NOTHING);
    });

    test('(d, g) coming back by email and code, changing an answer, and withdrawing', async ({
      page,
    }, testInfo) => {
      test.setTimeout(180_000);
      await asClient(page, 'd', size, testInfo);
      const locale = 'ro';
      const who = await apply(page, 'Iris', locale);

      // This device is left: the page asks for the address again.
      await page.goto(`${APP_ORIGIN}${APPLICATIONS_PATH}?lang=${locale}`);
      await page.getByRole('button', { name: ro['applyOne.enter.leave'] }).click();
      await expect(page.getByRole('heading', { name: ro['applyOne.enter.title'] })).toBeVisible();
      await page.goto(`${APP_ORIGIN}${APPLICATIONS_PATH}?lang=${locale}`);
      await look(page, '11-coming-back', { size, locale });

      const ask = page.getByRole('button', { name: ro['applyOne.enter.send'], exact: true });
      await unhurried(page);
      await ask.click();
      await expect(field(page, 'email').locator('[data-fault]')).toHaveText(
        ro['apply.error.required'],
      );
      await control(page, 'email').fill(who.email);
      const before = await codeMailedTo(who.email);
      await ask.click();
      await expect(control(page, 'code')).toBeFocused();
      await look(page, '12-coming-back-code', { size, locale });
      // Enter with the code half typed asks for no other code: the one of the message stays good.
      const code = await codeMailedTo(who.email, before);
      const asked = await mailsTo(who.email, 'applicant.code');
      await typeCode(page, code.slice(0, 5));
      await control(page, 'code').press('Enter');
      await expect(field(page, 'code').locator('[data-fault]')).toHaveText(
        ro['applyOne.code.wrong'],
      );
      expect(await mailsTo(who.email, 'applicant.code')).toBe(asked);
      await typeCode(page, code);
      // Their only application is opened at once, and not a list with one line.
      await page.waitForURL((url) => url.pathname === APPLY_PATH);
      await expect(page.locator('[data-status="submitted"]')).toBeVisible();
      await look(page, '13-opened', { size, locale });
      await expectLargeTextFits(page);

      // The same page changes what was sent; what is sealed is not drawn back.
      await page.getByRole('link', { name: ro['applyOne.edit'] }).click();
      await expect(control(page, 'givenName')).toHaveValue(who.givenName);
      await expect(control(page, 'email')).toHaveCount(0);
      await expect(page.getByText(ro['applyOne.given']).first()).toBeVisible();
      await expect(page.locator('body')).not.toContainText('Pavel');
      await look(page, '14-editing', { size, locale });
      await control(page, 'city').fill('Another Example Town');
      await unhurried(page);
      await send(page).click();
      await page.waitForURL((url) => url.searchParams.has('saved'));
      await expect(page.getByText(ro['applicationPage.done.saved'])).toBeVisible();
      expect((await applicationOf(who)).core).toMatchObject({ city: 'Another Example Town' });
      expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);

      // Withdrawn after a question.
      await unhurried(page);
      await page.getByRole('button', { name: ro['applicationPage.withdraw'], exact: true }).click();
      await expect(
        page.getByRole('heading', { name: ro['applicationPage.withdraw.question'] }),
      ).toBeFocused();
      await expectOneColumn(page);
      await look(page, '15-withdrawing', { size, locale });
      expect((await footprint(who)).applications).toEqual(['submitted']);
      await unhurried(page);
      await page.getByRole('button', { name: ro['applicationPage.withdraw.confirm'] }).click();
      await expect(page.locator('[data-status="withdrawn"]')).toBeVisible();
      await look(page, '16-withdrawn', { size, locale });
      expect((await footprint(who)).applications).toEqual(['withdrawn']);
    });

    test('(d) an address that has applied is asked for its code as any other, and its second form opens the first', async ({
      page,
    }, testInfo) => {
      test.setTimeout(120_000);
      await asClient(page, 'h', size, testInfo);
      const who = await apply(page, 'Nela');
      await page.context().clearCookies();
      const before = await codeMailedTo(who.email);
      await openForm(page);
      await fillYou(page, who);
      await fillChurch(page);
      await fillSafety(page);
      await fillRest(page);
      await send(page).click();
      await expect(page.locator('[data-code-email]')).toHaveText(who.email);
      await expect(page.locator('[data-notice]')).toBeHidden();
      await typeCode(page, await codeMailedTo(who.email, before));
      await expect(page.locator('[data-status="submitted"]')).toBeVisible();
      expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
      expect(await footprint(who)).toEqual({
        people: 1,
        contacts: 1,
        applications: ['submitted'],
      });
    });

    test('(d) a suspended person is told so once the code is right, and not that the code has ended', async ({
      page,
    }, testInfo) => {
      test.setTimeout(120_000);
      await asClient(page, 'i', size, testInfo);
      const who = await apply(page, 'Olga');
      const before = await codeMailedTo(who.email);
      await suspend(who);
      await page.goto(`${APP_ORIGIN}${APPLICATIONS_PATH}`);
      await control(page, 'email').fill(who.email);
      await unhurried(page);
      await page.getByRole('button', { name: en['applyOne.enter.send'] }).click();
      await expect(control(page, 'code')).toBeFocused();
      const code = await codeMailedTo(who.email, before);
      await typeCode(page, code);
      const notice = page.locator('[data-notice]');
      await expect(notice).toHaveText(en['applyOne.notice.suspended']);

      await openForm(page);
      await fillYou(page, who);
      await fillChurch(page);
      await fillSafety(page);
      await fillRest(page);
      await send(page).click();
      await expect(page.locator('[data-codebox]')).toBeVisible();
      await expect(notice).toBeHidden();
      await typeCode(page, await codeMailedTo(who.email, code));
      await expect(notice).toContainText(en['applyOne.notice.suspended']);
      await expect(notice.getByRole('link', { name: en['applyPage.contact'] })).toBeVisible();
      await expect(control(page, 'givenName')).toHaveValue(who.givenName);
      expect((await footprint(who)).applications).toEqual(['submitted']);
    });

    test('(e, g) an account without an email signs in and ties itself to the person', async ({
      page,
      request,
    }, testInfo) => {
      test.setTimeout(120_000);
      await asClient(page, 'e', size, testInfo);
      await freeAccount(KIT.id);
      await endProviderSessions(request);
      try {
        const who = await apply(page, 'Tess');
        await page.getByRole('link', { name: en['applyOne.account.title'] }).click();
        await expect(page).toHaveURL((url) => url.origin === IDP_ORIGIN);
        await page.getByRole('link', { name: KIT.username }).click();
        await page.waitForURL(
          (url) => url.origin === APP_ORIGIN && url.pathname === APPLICATIONS_PATH,
        );
        expect((await applicationOf(who)).account).toBeNull();
        const tie = page.getByRole('button', {
          name: en['applyOne.account.tie'].replace('{handle}', KIT.username),
        });
        await expect(tie).toBeVisible();
        await look(page, '17-tie', { size });
        // The account is nobody yet, so the application the pass opens is not drawn as theirs: not here, and not
        // on the season's page, which offers the same button above an empty form. Pressed there at the wide size,
        // and as soon as it is drawn, which nothing to fill in makes no sign of a machine.
        await expect(page.locator('.one-list a')).toHaveCount(0);
        if (size.wide) {
          await page.goto(`${APP_ORIGIN}${APPLY_PATH}`);
          await expect(control(page, 'givenName')).toHaveValue('');
          await expect(page.locator('body')).not.toContainText(who.givenName);
          await look(page, '20-tie-above-the-form', { size });
        }
        await tie.click();
        // The person is known now, so the browser is at their own Today, whose title is the state of the application
        // (docs/slices/P1-23.md, sections 2 and 7); what they wrote opens from there.
        await expect(page).toHaveURL(
          (url) =>
            url.origin === APP_ORIGIN && url.pathname === '/' && !url.searchParams.has('error'),
        );
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(en['portal.next.sent']);
        await expect(tie).toHaveCount(0);
        expect((await applicationOf(who)).account).toBe(KIT.id);
        await page.getByRole('link', { name: en['portal.home.open'], exact: true }).click();
        await expect(page).toHaveURL((url) => url.pathname === APPLY_PATH);
        await expect(page.locator('[data-status="submitted"]')).toBeVisible();
        await expect(tie).toHaveCount(0);
        // The pass ended with the tie: signed out, the browser is asked for an address again.
        await page.context().clearCookies({ name: 'sid' });
        await page.goto(`${APP_ORIGIN}${APPLICATIONS_PATH}`);
        await expect(page.getByRole('heading', { name: en['applyOne.enter.title'] })).toBeVisible();
      } finally {
        await freeAccount(KIT.id);
        await endProviderSessions(request);
      }
    });
  });

  test.describe(`the form without a script, ${size.name} (P1-19, rule 1) ${HOME_TAG}`, () => {
    test.use({
      javaScriptEnabled: false,
      viewport: { width: size.width, height: size.height },
      ...(size.wide ? { isMobile: false, hasTouch: false, deviceScaleFactor: 1 } : {}),
    });

    test.beforeAll(async () => {
      await ensureGuardianKeys();
    });

    test('(f, g) the same posts, the page drawn again with what was typed', async ({
      page,
    }, testInfo) => {
      test.setTimeout(180_000);
      await asClient(page, 'f', size, testInfo);
      const who = applicant('Lea', BORN.minor);
      const parent = applicant('Gina');
      await openForm(page);
      await fillYou(page, who, 'RO');
      await control(page, 'phoneCountry').selectOption('RO');
      await fillSafety(page);
      await fillRest(page);
      await send(page).click();

      // The faults, and the guardian's part that the birth date brought.
      await expect(page.locator('[data-summary]')).toBeVisible();
      await expect(control(page, 'givenName')).toHaveValue(who.givenName);
      await expect(control(page, 'medical.needs')).toHaveValue('An invented allergy to walnuts');
      await expect(page.locator('#section-guardian')).toBeVisible();
      // Each field is named as the script names it: two of one section are told apart.
      const named = await page.locator('[data-summary] a').allTextContents();
      expect(named).toContain(`${en['applyOne.section.guardian']}: ${en['applyOne.field.name']}`);
      expect(new Set(named).size).toBe(named.length);
      await look(page, '18-no-script-faults', { size, unscripted: true });
      await page
        .locator('[data-summary]')
        .getByRole('link', { name: en['applyOne.field.church'] })
        .click();
      await expect(page).toHaveURL((url) => url.hash === '#one-church');
      await fillChurch(page);
      await fillGuardian(page, parent.email);
      await unhurried(page);
      await send(page).click();

      await expect(page.locator('[data-code-email]')).toHaveText(who.email);
      // The link to a field left its fragment in the address: the page of the code is not opened there.
      expect(new URL(page.url()).hash).toBe('');
      await look(page, '19-no-script-code', { size, unscripted: true });
      expect(await footprint(who)).toEqual(NOTHING);
      const code = await codeMailedTo(who.email);
      const confirm = page.getByRole('button', { name: en['applyOne.code.confirm'] });
      await control(page, 'code').fill(otherThan(code));
      await unhurried(page);
      await confirm.click();
      await expect(field(page, 'code').locator('[data-fault]')).toHaveText(
        en['applyOne.code.wrong'],
      );
      await control(page, 'code').fill(code);
      await unhurried(page);
      await confirm.click();
      await page.waitForURL((url) => url.searchParams.has('sent'));
      expect(await footprint(who)).toEqual({
        people: 1,
        contacts: 1,
        applications: ['submitted'],
      });
      expect(await mailsTo(parent.email, 'guardian.consent_request')).toBe(1);

      // Coming back, its change and its withdrawal are posts of the same kind.
      await page.goto(`${APP_ORIGIN}${APPLY_PATH}?edit=1`);
      await control(page, 'city').fill('Another Example Town');
      await unhurried(page);
      await send(page).click();
      await page.waitForURL((url) => url.searchParams.has('saved'));
      expect((await applicationOf(who)).core).toMatchObject({ city: 'Another Example Town' });
      await page.goto(`${APP_ORIGIN}${APPLICATIONS_PATH}`);
      await page.getByRole('button', { name: en['applyOne.enter.leave'] }).click();
      await control(page, 'email').fill(who.email);
      await unhurried(page);
      await page.getByRole('button', { name: en['applyOne.enter.send'] }).click();
      await control(page, 'code').fill(await codeMailedTo(who.email, code));
      await unhurried(page);
      await page.getByRole('button', { name: en['door.continue'], exact: true }).click();
      await page.waitForURL((url) => url.pathname === APPLY_PATH);
      await expect(page.locator('[data-status="submitted"]')).toBeVisible();
    });
  });
}
