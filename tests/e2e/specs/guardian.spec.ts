import type { Locator, Page, Response } from '@playwright/test';

import { LIMITS } from '../../../packages/apply/src/core.ts';
import { newGuardianToken } from '../../../packages/apply/src/token.ts';
import { en } from '../../../packages/i18n/src/messages/en.ts';
import { es } from '../../../packages/i18n/src/messages/es.ts';
import { ro } from '../../../packages/i18n/src/messages/ro.ts';
import {
  type Colour,
  contrastRatio,
  parseColour,
} from '../../../packages/ui/scripts/lib/colour.ts';
import { a11yViolations, settled } from '../support/a11y.ts';
import { setFactorEntries } from '../support/fake-factors.ts';
import { expect, test } from '../support/fixtures.ts';
import {
  askedTwoDaysAgo,
  ensureGuardianKeys,
  type GuardianRequest,
  guardianRecord,
  issueGuardianRequest,
  seasonNameIn,
  tokenOfEmail,
} from '../support/guardian-fixture.ts';
import {
  APP_ORIGIN,
  clientHeaders,
  FACTORS_ORIGIN,
  FAKE_IDP,
  HOME_TAG,
} from '../support/servers.ts';
import { endProviderSessions, signIn } from '../support/staff-browser.ts';

// docs/slices/P1-12.md, part 2, acceptance tests 29 and 30 (decision 22, rulings 19 and 33 to 36): the
// guardian's page of `app`, reached by the link of the email, in WebKit on a phone. `app` runs on the seeded
// home database with an invented master key; the guardian's fixture makes the data keys and, for each test,
// a minor's application sent to the seeded season and a request for it, made through packages/apply's
// functions as a sending makes it, in the language the test names.
//
// Tagged `@home`: the tests write applications, requests and consents in the home database, so they run in
// the invocation of one worker.

/** The browser's own language: never a request's, so that the page's language tells whose it is. */
test.use({ locale: 'en-GB' });

/** The widths of the keyboard tests (docs/plan/05-design.md §10): the smallest phone and a laptop. */
const WIDTHS = [375, 1280] as const;

/** The review sizes of docs/plan/05-design.md §10, as tests/e2e/specs/contact.spec.ts reads them. */
const REVIEW_SIZES = [
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;

/**
 * The test clients of the post's limit (decision 22: 10 an hour per address), one per test, so that no test
 * spends another's tokens (support/servers.ts, `clientHeaders`).
 */
const CLIENT = { given: 121, declined: 123, sizes: 124, controls: 125, reminded: 126 } as const;

/**
 * A given name of Romanian names at the limit of the field (`LIMITS.givenName`, 100 characters), so that
 * the checks see the longest lines the page can be given.
 */
const LONGEST_NAME =
  'Ștefania-Alexandra-Ecaterina-Magdalena-Florentina-Gabriela-Antonia-Valentina-Cristiana-Mădălina-Oana';

/** `text` with `{name}` written as `name`, as the page writes a message's placeholder. */
function withName(text: string, name: string): string {
  return text.replaceAll('{name}', name);
}

/** The guardian's link of a request. */
function linkOf(request: GuardianRequest): string {
  return `${APP_ORIGIN}/guardian/${request.token}`;
}

/** Every address the page asked for, from the moment of the call. */
function watchAddresses(page: Page): string[] {
  const addresses: string[] = [];
  page.on('request', (request) => {
    addresses.push(request.url());
  });
  return addresses;
}

/** Moves the focus forward until `selector` holds it, as a keyboard user does; fails after 20 steps. */
async function tabTo(page: Page, selector: Locator, browserName: string): Promise<void> {
  // WebKit on macOS moves to buttons, boxes and links with Option and Tab, as Safari does by default.
  const next = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  for (let step = 0; step < 20; step += 1) {
    if (await selector.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press(next);
  }
  await expect(selector).toBeFocused();
}

/** The answer to the post the keyboard or the pointer sends with `press`. */
async function postBy(page: Page, press: () => Promise<void>): Promise<Response> {
  const [answer] = await Promise.all([
    page.waitForResponse(
      (response) => response.request().method() === 'POST' && response.url().startsWith(APP_ORIGIN),
    ),
    press(),
  ]);
  return answer;
}

/** Fails the test with the rules axe-core finds broken on the page once its cards have faded in. */
async function expectAccessible(page: Page): Promise<void> {
  await settled(page);
  expect(await a11yViolations(page)).toEqual([]);
}

/** Whether the page fits the width of the screen: nothing scrolls sideways. */
function fitsTheScreen(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}

/** At each review size: the page scrolls nothing sideways and axe-core finds no rule broken. */
async function expectEveryReviewSize(page: Page, view: string): Promise<void> {
  for (const size of REVIEW_SIZES) {
    await page.setViewportSize(size);
    // The form's cards fade in: read at seven tenths of it, their notes have too little contrast.
    await settled(page);
    const named = `${view} at ${String(size.width)}×${String(size.height)}`;
    expect(await fitsTheScreen(page), named).toBe(true);
    expect(await a11yViolations(page), named).toEqual([]);
  }
}

/** The words of a language, as packages/i18n gives them. */
type Words = Readonly<Record<keyof typeof en, string>>;

/** The four groups of answers of the form, found by their legends in `words`. */
function answersOf(main: Locator, words: Words) {
  return {
    processing: main.getByRole('group', { name: words['guardian.processing.title'] }),
    rules: main.getByRole('group', { name: words['guardian.rules.title'] }),
    photo: main.getByRole('group', { name: words['guardian.photo.title'] }),
    chat: main.getByRole('group', { name: words['guardian.chat.title'] }),
  };
}

/**
 * A colour as the browser computes it (`rgb(r, g, b)` or `rgba(r, g, b, a)`) or as a token writes it
 * (`#rrggbb`), read by the colour arithmetic of the contrast check of packages/ui.
 */
function colourOf(value: string): Colour {
  const functional = /^rgba?\(([^)]*)\)$/i.exec(value.trim());
  if (functional === null) return parseColour(value);
  const [r = '', g = '', b = '', a] = (functional[1] ?? '').split(/[\s,/]+/).filter(Boolean);
  return parseColour(a === undefined ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${a})`);
}

/** The values of the theme's custom properties on the root element, as the page computes them. */
async function tokensOf<N extends string>(
  page: Page,
  names: readonly N[],
): Promise<Record<N, Colour>> {
  const values = await page.evaluate(
    (asked) =>
      asked.map((name) => getComputedStyle(document.documentElement).getPropertyValue(name)),
    [...names],
  );
  return Object.fromEntries(
    names.map((name, index) => [name, colourOf(values[index] ?? '')]),
  ) as Record<N, Colour>;
}

interface ControlLook {
  type: string;
  checked: boolean;
  appearance: string;
  borderStyle: string;
  borderWidth: number;
  borderColor: string;
  background: string;
}

/**
 * How each checkbox and radio button of `main` is drawn, as the browser computes it once the transitions
 * under way have ended (a control just chosen changes its colours over a short transition). A box draws itself;
 * a radio button fills the chip around it, whose edge and ground are what a person sees.
 */
function controlsOf(main: Locator): Promise<ControlLook[]> {
  return main.locator('input[type="checkbox"], input[type="radio"]').evaluateAll(async (inputs) => {
    const drawn = (input: Element): Element =>
      input.getAttribute('type') === 'radio' ? (input.closest('label') ?? input) : input;
    await Promise.all(
      inputs.flatMap((input) =>
        drawn(input)
          .getAnimations()
          .map((animation) => animation.finished),
      ),
    );
    return inputs.map((input) => {
      const style = getComputedStyle(drawn(input));
      return {
        type: input.getAttribute('type') ?? '',
        checked: (input as HTMLInputElement).checked,
        appearance: getComputedStyle(input).getPropertyValue('appearance'),
        borderStyle: style.borderTopStyle,
        borderWidth: Number.parseFloat(style.borderTopWidth),
        borderColor: style.borderTopColor,
        background: style.backgroundColor,
      };
    });
  });
}

/** The fill and the label colour of a button, as the browser computes them. */
function buttonLook(button: Locator): Promise<{ fill: string; label: string; border: string }> {
  return button.evaluate((element) => {
    const style = getComputedStyle(element);
    return { fill: style.backgroundColor, label: style.color, border: style.borderTopColor };
  });
}

test.describe(`the guardian's page ${HOME_TAG}`, () => {
  // The tests write the home database's rows and run one after another in one worker.
  test.describe.configure({ mode: 'default' });

  test.beforeAll(async () => {
    await ensureGuardianKeys();
  });

  for (const width of WIDTHS) {
    // Acceptance tests 29 and 30.
    test(`at ${String(width)} pixels: the page in the request's language, a consent given with the keyboard, the thanks, then what the link says afterwards`, async ({
      page,
      browserName,
      blockedRequests,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.setExtraHTTPHeaders(clientHeaders(CLIENT.given + WIDTHS.indexOf(width)));
      const request = await issueGuardianRequest('ro', LONGEST_NAME);
      const season = await seasonNameIn('ro');
      const addresses = watchAddresses(page);

      const opened = await page.goto(linkOf(request));
      expect(opened?.status()).toBe(200);
      expect(opened?.headers()['cache-control']).toBe('no-store');
      await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
      const main = page.getByRole('main');
      await expect(main.getByRole('heading', { level: 1 })).toHaveText(ro['guardian.title']);
      await expect(main).toContainText(request.givenName);
      await expect(main).toContainText(season);
      // What the season promises stands over what is asked, each day and the age once (docs/slices/P1-22.md, P-297).
      const said = (await main.innerText()).replace(/\s+/g, ' ');
      for (const fact of ['De la 16 ani', '10 iunie 2027', '30 iunie 2027', '20 iulie 2027']) {
        expect(said.split(fact).length - 1, fact).toBe(1);
      }
      const answers = answersOf(main, ro);
      for (const group of Object.values(answers)) await expect(group).toHaveCount(1);
      await expect(page.locator('script')).toHaveCount(0);
      await expectAccessible(page);

      // Processing and rules ticked, photographs yes, chat no: all by the keyboard, from nothing chosen.
      const processing = answers.processing.getByRole('checkbox');
      const rules = answers.rules.getByRole('checkbox');
      const photoYes = answers.photo.getByRole('radio', { name: ro['forms.yes'], exact: true });
      const photoNo = answers.photo.getByRole('radio', { name: ro['forms.no'], exact: true });
      const chatNo = answers.chat.getByRole('radio', { name: ro['forms.no'], exact: true });
      const give = main.getByRole('button', { name: ro['guardian.give'] });

      await tabTo(page, processing, browserName);
      await page.keyboard.press('Space');
      await expect(processing).toBeChecked();
      await tabTo(page, rules, browserName);
      await page.keyboard.press('Space');
      await expect(rules).toBeChecked();
      // A radio group without an answer takes the focus on its first, and the arrows move and choose.
      await tabTo(page, photoNo, browserName);
      await expect(photoNo).not.toBeChecked();
      await page.keyboard.press('ArrowDown');
      await expect(photoYes).toBeChecked();
      await tabTo(page, chatNo, browserName);
      await expect(chatNo).not.toBeChecked();
      await page.keyboard.press('Space');
      await expect(chatNo).toBeChecked();
      await tabTo(page, give, browserName);

      const posted = await postBy(page, () => page.keyboard.press('Enter'));
      expect(posted.status()).toBe(200);
      expect(posted.headers()['cache-control']).toBe('no-store');
      await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
      await expect(main.getByRole('heading', { level: 1 })).toHaveText(ro['guardian.thanks.title']);
      await expect(main).toContainText(withName(ro['guardian.thanks.given'], request.givenName));
      await expect(main).toContainText(
        withName(ro['guardian.thanks.givenNext'], request.givenName),
      );
      await expectAccessible(page);

      const record = await guardianRecord(request.application);
      expect(record).toEqual({
        outcome: 'given',
        used: true,
        consents: {
          guardian_processing: { given: true, givenBy: 'guardian', locale: 'ro' },
          guardian_rules: { given: true, givenBy: 'guardian', locale: 'ro' },
          guardian_photo: { given: true, givenBy: 'guardian', locale: 'ro' },
          guardian_chat: { given: false, givenBy: 'guardian', locale: 'ro' },
        },
      });

      // The same link again, in the request's language: whoever agreed reads that they may ask at any time where their
      // child will be, and no village before the office opens the teams (docs/slices/P1-24.md, section 3).
      const again = await page.goto(linkOf(request));
      expect(again?.status()).toBe(200);
      expect(again?.headers()['cache-control']).toBe('no-store');
      await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
      await expect(main.getByRole('heading', { level: 1 })).toHaveText(ro['guardian.thanks.title']);
      await expect(main).toContainText(withName(ro['guardian.trip.ask'], request.givenName));
      await expect(page.locator('form')).toHaveCount(0);
      await expect(main.getByRole('button')).toHaveCount(0);
      await expect(page.locator('script')).toHaveCount(0);
      await expectAccessible(page);

      // Nothing of another origin was asked for, and nothing was blocked.
      expect(addresses.length).toBeGreaterThan(0);
      expect(addresses.filter((address) => new URL(address).origin !== APP_ORIGIN)).toEqual([]);
      expect(blockedRequests).toEqual([]);
    });
  }

  // Acceptance test 29: a decline is recorded as one.
  test('a decline chosen with the keyboard is recorded as not given, in the request language', async ({
    page,
    browserName,
    blockedRequests,
  }) => {
    await page.setExtraHTTPHeaders(clientHeaders(CLIENT.declined));
    const request = await issueGuardianRequest('es');

    await page.goto(linkOf(request));
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 1 })).toHaveText(es['guardian.title']);
    const decline = main.getByRole('button', { name: es['guardian.decline'], exact: true });
    await tabTo(page, decline, browserName);

    // Asked once, with what a decline records (ruling 34), and nothing written until it is pressed again.
    const asked = await postBy(page, () => page.keyboard.press('Enter'));
    expect(asked.status()).toBe(200);
    await expect(main.getByRole('heading', { level: 1 })).toHaveText(
      withName(es['guardian.declineTitle'], request.givenName),
    );
    await expect(main).toContainText(withName(es['guardian.declineText'], request.givenName));
    await expectAccessible(page);
    expect((await guardianRecord(request.application)).used).toBe(false);
    await tabTo(page, decline, browserName);

    const posted = await postBy(page, () => page.keyboard.press('Enter'));
    expect(posted.status()).toBe(200);
    await expect(main.getByRole('heading', { level: 1 })).toHaveText(es['guardian.thanks.title']);
    await expect(main).toContainText(withName(es['guardian.thanks.declined'], request.givenName));
    await expectAccessible(page);

    const record = await guardianRecord(request.application);
    expect(record.outcome).toBe('declined');
    expect(record.used).toBe(true);
    expect(record.consents['guardian_processing']).toEqual({
      given: false,
      givenBy: 'guardian',
      locale: 'es',
    });
    expect(record.consents['guardian_rules']).toEqual({
      given: false,
      givenBy: 'guardian',
      locale: 'es',
    });
    expect(blockedRequests).toEqual([]);
  });

  // docs/slices/P1-22.md, section 6, item 2: staff ask the guardian again. The question says what is done and shows
  // nobody's address; the new email carries a new link, and the first one can no longer be used.
  test('staff send the guardian the link again: asked first, the address not shown, the first link ended', async ({
    page,
    request: http,
    blockedRequests,
  }, testInfo) => {
    const ana = FAKE_IDP.users.find((user) => user.id === 'user-ana');
    if (ana === undefined) throw new Error('No stand-in account for Ana');
    const request = await issueGuardianRequest('en');
    await askedTwoDaysAgo(request.application);
    const record = `/people/${request.application}`;

    await page.setViewportSize({ width: 390, height: 844 });
    await page.setExtraHTTPHeaders(clientHeaders(CLIENT.reminded + testInfo.retry));
    await setFactorEntries(http, FACTORS_ORIGIN, ana.id, [
      { type: 'Totp', createdAt: new Date(Date.now() - 3_600_000).toISOString() },
    ]);
    await signIn(page, ana, record);
    // The press of the button, as a list posts it, from the page the person is on.
    const asked = await postBy(page, () =>
      page.evaluate(
        ([application = '', from = '']) => {
          const form = document.createElement('form');
          form.method = 'post';
          form.action = '/admin/applications/remind';
          for (const [name, value] of [
            ['item', application],
            ['from', from],
          ] as const) {
            const field = document.createElement('input');
            field.type = 'hidden';
            field.name = name;
            field.value = value;
            form.append(field);
          }
          document.body.append(form);
          form.submit();
        },
        [request.application, record],
      ),
    );
    expect(asked.status()).toBe(200);
    await expect(
      page.getByRole('heading', {
        name: withName(en['applications.remind.titleParent'], `${request.givenName} Example`),
      }),
    ).toBeVisible();
    expect(await page.content()).not.toContain(request.address);
    expect(await fitsTheScreen(page)).toBe(true);
    await expectAccessible(page);
    // Nothing has left yet: the link of the first email is still the live one.
    expect(await tokenOfEmail(request.application, request.address)).toBe(request.token);

    const sent = await postBy(page, () =>
      page.getByRole('button', { name: en['applications.remind.send'], exact: true }).click(),
    );
    expect(sent.status()).toBe(303);
    await expect(page).toHaveURL(
      (url) => url.pathname === record && url.searchParams.get('done') === 'remind',
    );
    expect(await page.content()).not.toContain(request.address);

    const token = await tokenOfEmail(request.application, request.address);
    expect(token).not.toBe(request.token);
    expect((await page.goto(linkOf(request)))?.status()).toBe(410);
    const opened = await page.goto(linkOf({ ...request, token }));
    expect(opened?.status()).toBe(200);
    await expect(page.getByRole('main')).toContainText(request.givenName);
    expect(blockedRequests).toEqual([]);
    await setFactorEntries(http, FACTORS_ORIGIN, ana.id, []);
    await endProviderSessions(http);
  });

  // Ruling 35: the controls' borders and the main action, measured as WebKit draws them.
  test('the answers draw their borders in the control line, at 3:1 or more on the panel and on the ground, and the main action is filled with the brand', async ({
    page,
  }) => {
    await page.setExtraHTTPHeaders(clientHeaders(CLIENT.controls));
    const request = await issueGuardianRequest('en');
    await page.goto(linkOf(request));
    const main = page.getByRole('main');
    const theme = await tokensOf(page, [
      '--mp-control-line',
      '--panel',
      '--ground',
      '--ink',
      '--mp-brand',
      '--mp-on-brand',
    ] as const);

    // Two boxes and four radio buttons, none of them chosen at first.
    const before = await controlsOf(main);
    expect(before.map((control) => control.type).sort()).toEqual([
      'checkbox',
      'checkbox',
      'radio',
      'radio',
      'radio',
      'radio',
    ]);
    const unchecked = before.filter((control) => !control.checked);
    expect(unchecked).toHaveLength(6);
    for (const control of unchecked) {
      expect(control.appearance).toBe('none');
      expect(control.borderStyle).toBe('solid');
      expect(control.borderWidth).toBeGreaterThanOrEqual(control.type === 'checkbox' ? 2 : 1);
      const border = colourOf(control.borderColor);
      expect(border).toEqual(theme['--mp-control-line']);
      const ratios = {
        panel: contrastRatio(border, theme['--panel']),
        ground: contrastRatio(border, theme['--ground']),
      };
      expect(ratios.panel).toBeGreaterThanOrEqual(3);
      expect(ratios.ground).toBeGreaterThanOrEqual(3);
      // The ratios measured, kept with the test's result (the JSON reporter lists them).
      test.info().annotations.push({
        type: 'contrast',
        description: `${control.type}: ${ratios.panel.toFixed(2)}:1 on the panel, ${ratios.ground.toFixed(2)}:1 on the ground`,
      });
    }

    // A chosen answer has an edge of ink, and a box its fill; an empty one has neither.
    await answersOf(main, en).processing.getByRole('checkbox').check();
    await answersOf(main, en)
      .photo.getByRole('radio', { name: en['forms.yes'], exact: true })
      .check();
    const after = await controlsOf(main);
    const checked = after.filter((control) => control.checked);
    expect(checked.map((control) => control.type).sort()).toEqual(['checkbox', 'radio']);
    for (const control of checked) {
      expect(colourOf(control.borderColor)).toEqual(theme['--ink']);
      if (control.type === 'checkbox') {
        expect(colourOf(control.background)).toEqual(theme['--ink']);
      }
    }
    for (const control of after.filter((each) => !each.checked)) {
      expect(colourOf(control.borderColor)).toEqual(theme['--mp-control-line']);
      expect(colourOf(control.background)).not.toEqual(theme['--ink']);
    }

    // Give consent is the main action: the brand's fill and its label; Decline is text beside it.
    const give = await buttonLook(main.getByRole('button', { name: en['guardian.give'] }));
    expect(colourOf(give.fill)).toEqual(theme['--mp-brand']);
    expect(colourOf(give.label)).toEqual(theme['--mp-on-brand']);
    const decline = await buttonLook(
      main.getByRole('button', { name: en['guardian.decline'], exact: true }),
    );
    expect(colourOf(decline.fill).a).toBe(0);
    expect(colourOf(decline.border).a).toBe(0);
    expect(colourOf(decline.label)).toEqual(theme['--ink']);

    // When the system forces its colours, it draws the native controls again.
    await page.emulateMedia({ forcedColors: 'active' });
    for (const control of await controlsOf(main)) expect(control.appearance).toBe('auto');
  });

  // Rulings 33, 34 and 36: the three pages in Romanian at the review sizes, with the longest given name.
  test.describe('in Romanian', () => {
    test.use({ locale: 'ro-RO' });

    test(`the form, the thanks, the link afterwards and the page of an unusable one, with a given name of ${String(LIMITS.givenName)} characters, fit every review size and pass the accessibility check`, async ({
      page,
      blockedRequests,
    }) => {
      expect(Array.from(LONGEST_NAME)).toHaveLength(LIMITS.givenName);
      await page.setExtraHTTPHeaders(clientHeaders(CLIENT.sizes));
      const request = await issueGuardianRequest('ro', LONGEST_NAME);
      const main = page.getByRole('main');

      // The form: under the photographs and the chat what "no" means, each the description of its group.
      expect((await page.goto(linkOf(request)))?.status()).toBe(200);
      await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
      await expect(main.getByRole('heading', { level: 1 })).toHaveText(ro['guardian.title']);
      await expect(main).toContainText(request.givenName);
      const answers = answersOf(main, ro);
      await expect(answers.photo).toHaveAccessibleDescription(ro['guardian.photo.no']);
      await expect(answers.chat).toHaveAccessibleDescription(ro['guardian.chat.no']);
      await expect(answers.photo).toContainText(ro['guardian.photo.no']);
      await expect(answers.chat).toContainText(ro['guardian.chat.no']);
      await expectEveryReviewSize(page, 'the form');

      // The question before a decline, and the way back with nothing written.
      await main.getByRole('button', { name: ro['guardian.decline'], exact: true }).click();
      await expect(main.getByRole('heading', { level: 1 })).toHaveText(
        withName(ro['guardian.declineTitle'], request.givenName),
      );
      await expectEveryReviewSize(page, 'the question before a decline');
      await main.getByRole('button', { name: ro['guardian.back'], exact: true }).click();
      await expect(main.getByRole('heading', { level: 1 })).toHaveText(ro['guardian.title']);

      // The thanks.
      await answers.processing.getByRole('checkbox').check();
      await answers.rules.getByRole('checkbox').check();
      for (const group of [answers.photo, answers.chat]) {
        await group.getByRole('radio', { name: ro['forms.no'], exact: true }).check();
      }
      const give = main.getByRole('button', { name: ro['guardian.give'] });
      const posted = await postBy(page, () => give.click());
      expect(posted.status()).toBe(200);
      await expect(main.getByRole('heading', { level: 1 })).toHaveText(ro['guardian.thanks.title']);
      await expect(main).toContainText(withName(ro['guardian.thanks.given'], request.givenName));
      await expectEveryReviewSize(page, 'the thanks');

      // The same link again (docs/slices/P1-24.md, section 3).
      expect((await page.goto(linkOf(request)))?.status()).toBe(200);
      await expect(main).toContainText(withName(ro['guardian.trip.ask'], request.givenName));
      await expectEveryReviewSize(page, 'the link of somebody who agreed');

      // The page of a link that cannot be used, in the browser's language: its heading and the sentence
      // that says what to do next.
      const unknown = await page.goto(`${APP_ORIGIN}/guardian/${newGuardianToken().token}`);
      expect(unknown?.status()).toBe(410);
      await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
      await expect(main.getByRole('heading', { level: 1 })).toHaveText(ro['guardian.gone.title']);
      await expect(main).toContainText(ro['guardian.gone.text']);
      await expectEveryReviewSize(page, 'the unusable link');
      expect(blockedRequests).toEqual([]);
    });
  });
});
