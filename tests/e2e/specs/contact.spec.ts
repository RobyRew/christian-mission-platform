import type { Locator, Page, Response } from '@playwright/test';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { ro } from '../../../packages/i18n/src/messages/ro.ts';
import { a11yViolations } from '../support/a11y.ts';
import {
  clientOf,
  drawPage,
  emptyStoredMessages,
  hiddenFieldsOf,
  type PageLocale,
  postFields,
  seededAnswering,
  storedMessages,
  testAddress,
} from '../support/contact-fixture.ts';
import { expect, test } from '../support/fixtures.ts';
import { romanianAt } from '../support/home-fixture.ts';
import {
  BOT_CHECK,
  BOT_CHECK_ORIGIN,
  HOME_TAG,
  WEB_HOME_ORIGIN,
  WEB_ORIGIN,
} from '../support/servers.ts';

// docs/slices/P1-09.md, acceptance tests 18 to 24, as docs/slices/P1-22.md, 3.14 draws the forms: "Write to us" on
// About us, the one place for a message and for the offer of a place, and the two addresses the forms post to, which
// draw their answers and lead a visitor who opens them to that part (redirects.spec.ts). The tests of the forms run against the fifth instance of the site, the one with the seeded
// database, the form settings and the bot check's stand-in (support/servers.ts); test 23 runs against the first,
// which has neither database nor form settings.

const ABOUT_PATH = '/about';
const ABOUT = `${WEB_HOME_ORIGIN}${ABOUT_PATH}`;
/** That page with the offer of a place open. */
const ABOUT_PLACE = `${ABOUT}?subject=place`;
const CONTACT_PATH = '/contact';
const LOCATION_PATH = '/contact/location';
const CONTACT = `${WEB_HOME_ORIGIN}${CONTACT_PATH}`;
const LOCATION = `${WEB_HOME_ORIGIN}${LOCATION_PATH}`;

type Words = Readonly<Record<keyof typeof en, string>>;

/** The words of the pages in each language this file reads, as packages/i18n gives them. */
const WORDS: Record<'en' | 'ro', Words> = { en, ro };

/** The least time between drawing a form and sending it (decision 8, step 5), with a margin. */
const FILL_TIME_MS = 3_500;

/** The review widths of docs/plan/05-design.md §10. */
const REVIEW_SIZES = [
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;

/**
 * The test clients of the limit (decision 9), one per test that posts, so that each test has five posts of
 * its own (support/servers.ts, `clientHeaders`).
 */
const CLIENT = {
  keyboard: 1,
  tooFast: 2,
  honeypot: 3,
  fault: 4,
  refusedToken: 5,
  sixth: 6,
  proposal: 7,
  foreignOrigin: 8,
  contactViews: 9,
  locationViews: 10,
  contactWidths: 11,
  locationWidths: 12,
  manyFaults: 13,
  manyFaultsNoScript: 14,
  subject: 15,
} as const;

/** `text` with each `{name}` hole filled from `holes`. */
function filled(text: string, holes: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (hole, name: string) => {
    const value = holes[name];
    return value === undefined ? hole : String(value);
  });
}

/** The name of a country in a language, as the country list of the proposal form names it. */
function countryName(code: string, locale: PageLocale): string {
  const name = new Intl.DisplayNames(locale, { type: 'region' }).of(code);
  if (name === undefined) throw new Error(`No name for the country ${code}`);
  return name;
}

/** One of the two forms of "Write to us": the one for a message, or the one that offers a place. */
function formOf(page: Page, kind: 'message' | 'location' = 'message'): Locator {
  return page.locator(`form[data-contact-form="${kind}"]`);
}

/** Chooses what the form is about, by the words of its chip. */
async function writeAbout(page: Page, subject: string): Promise<void> {
  await formOf(page)
    .getByRole('group', { name: en['contact.label.route'] })
    .locator('label')
    .filter({ hasText: subject })
    .click();
}

/** The hidden fields of the form for a message, by name and value, but the widget's own field. */
function hiddenFields(page: Page): Promise<[string, string][]> {
  return formOf(page).evaluate((form, responseField) => {
    const fields: [string, string][] = [];
    for (const input of form.querySelectorAll<HTMLInputElement>('input[type="hidden"]')) {
      if (input.name !== responseField) fields.push([input.name, input.value]);
    }
    return fields;
  }, BOT_CHECK.responseField);
}

/**
 * Opens `address` in the browser as the test client of `headers` and returns the moment the page was in
 * hand: the server drew it before that, so a send `FILL_TIME_MS` after it is past the least fill time.
 */
async function open(page: Page, address: string, headers: Record<string, string>): Promise<number> {
  await page.setExtraHTTPHeaders(headers);
  await page.goto(address);
  return Date.now();
}

/** Waits until `FILL_TIME_MS` have passed since `drawnAt`. */
async function waitForFillTime(drawnAt: number): Promise<void> {
  const left = drawnAt + FILL_TIME_MS - Date.now();
  if (left > 0) {
    await new Promise((resolve) => {
      setTimeout(resolve, left);
    });
  }
}

/** The answer to the next post of the page to `address`, once `send` has sent it. */
async function answerTo(page: Page, address: string, send: () => Promise<void>): Promise<Response> {
  const answer = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      response.request().resourceType() === 'document' &&
      new URL(response.url()).pathname === new URL(address).pathname,
  );
  await send();
  return answer;
}

/** The text of the elements that describe `field` (`aria-describedby`). */
async function descriptionOf(page: Page, field: Locator): Promise<string> {
  const ids = (await field.getAttribute('aria-describedby')) ?? '';
  const texts: string[] = [];
  for (const id of ids.split(/\s+/).filter((part) => part !== '')) {
    texts.push(await page.locator(`[id="${id}"]`).innerText());
  }
  return texts.join(' ');
}

/** Whether the page is no wider than the screen. */
function fitsTheScreen(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}

/** The fields of the form for a message, found by their labels in `words`. */
function contactFields(page: Page, words: Words) {
  const form = formOf(page);
  return {
    name: form.getByLabel(words['contact.label.name']),
    email: form.getByLabel(words['contact.label.email']),
    body: form.getByLabel(words['contact.label.body']),
    send: form.getByRole('button', { name: words['contact.send'] }),
  };
}

/**
 * The fields of the form that offers a place, found by their labels in `words`. The description of the place and the
 * phone are drawn only once they are asked for.
 */
function proposalFields(page: Page, words: Words) {
  const form = formOf(page, 'location');
  return {
    name: form.getByLabel(words['contact.label.name']),
    email: form.getByLabel(words['contact.label.email']),
    phone: form.getByLabel(words['proposal.label.phone']),
    country: form.getByRole('combobox', { name: words['proposal.label.country'] }),
    place: form.getByLabel(words['proposal.label.place']),
    // The kind of place is a group of four radio buttons, drawn as chips, under `proposal.group.site`.
    site: form.getByRole('group', { name: words['proposal.group.site'] }),
    siteFirst: form.getByRole('radio', { name: words['proposal.site.school'], exact: true }),
    siteOther: form.getByRole('radio', { name: words['proposal.site.other'], exact: true }),
    siteDetail: form.getByLabel(words['proposal.label.siteDetail']),
    about: form.getByLabel(words['proposal.label.about']),
    addPhone: form.getByText(words['proposal.phone.add']),
    send: form.getByRole('button', { name: words['proposal.send'] }),
  };
}

/** The field names of the contact form, as the page draws them, for a post made without the browser. */
async function contactFieldNames(
  page: Page,
): Promise<{ name: string; email: string; body: string }> {
  const fields = contactFields(page, en);
  const nameOf = async (field: Locator): Promise<string> => {
    const name = await field.getAttribute('name');
    if (name === null || name === '') throw new Error('A field of the contact form has no name');
    return name;
  };
  return {
    name: await nameOf(fields.name),
    email: await nameOf(fields.email),
    body: await nameOf(fields.body),
  };
}

/**
 * The name of the field the widget wrote its token into, once it has: the field of the form for a message whose
 * value is the stand-in's token. The widget is asked for at the first touch of the form.
 */
async function responseFieldName(page: Page): Promise<string> {
  await contactFields(page, en).name.focus();
  let name: string | undefined;
  await expect
    .poll(async () => {
      name = await formOf(page).evaluate(
        (form, token) =>
          [...form.querySelectorAll<HTMLInputElement>('input')].find(
            (input) => input.value === token,
          )?.name,
        BOT_CHECK.passToken,
      );
      return name;
    })
    .toBeTruthy();
  if (name === undefined) throw new Error('The widget wrote no token');
  return name;
}

/** Fills the contact form with `values`, leaving the route as the page chose it. */
async function fillContact(
  page: Page,
  words: Words,
  values: { name: string; email: string; body: string },
): Promise<void> {
  const fields = contactFields(page, words);
  await fields.name.fill(values.name);
  await fields.email.fill(values.email);
  await fields.body.fill(values.body);
}

interface ProposalValues {
  name: string;
  email: string;
  phone: string;
  /** A country outside the organisation's regions, which the list holds after theirs. */
  country: string;
  place: string;
  siteDetail: string;
  about: string;
}

/** Fills the offer of a place with `values`, the kind `other`, the country by its name in the page's language. */
async function fillProposal(
  page: Page,
  words: Words,
  locale: PageLocale,
  values: ProposalValues,
): Promise<void> {
  const fields = proposalFields(page, words);
  await expect(fields.site.getByRole('radio')).toHaveCount(4);
  await fields.siteOther.check();
  await fields.siteDetail.fill(values.siteDetail);
  await fields.country.selectOption({ label: countryName(values.country, locale) });
  await fields.place.fill(values.place);
  await fields.about.fill(values.about);
  await fields.name.fill(values.name);
  await fields.email.fill(values.email);
  if (await fields.addPhone.isVisible()) await fields.addPhone.click();
  await fields.phone.fill(values.phone);
}

/** A message that passes every rule of decision 6, from the invented sender `local`. */
function goodMessage(local: string): { name: string; email: string; body: string } {
  return {
    name: `${local} Example`,
    email: testAddress(local),
    body: 'We would like to know when the next training day for team leaders takes place.',
  };
}

/** A proposal that passes every rule of decision 7, from the invented sender `local`. */
function goodProposal(local: string): ProposalValues {
  return {
    name: `${local} Example`,
    email: testAddress(local),
    phone: '+40 (21) 555-0100',
    country: 'PT',
    place: 'Satu Example',
    siteDetail: 'A meadow beside the village hall',
    about: 'Forty children, and no programme for them in the summer.',
  };
}

test.describe(`the contact forms ${HOME_TAG}`, () => {
  // The tests share the database's rows and run one after another in one worker.
  test.describe.configure({ mode: 'default' });

  test.beforeAll(async () => {
    await emptyStoredMessages();
  });

  test.beforeEach(async () => {
    await emptyStoredMessages();
  });

  test.afterAll(async () => {
    await emptyStoredMessages();
  });

  // Acceptance test 18.
  test('About us shows who answers and the form; a keyboard send stores one message in the page language', async ({
    page,
    browserName,
  }, testInfo) => {
    const words = WORDS.ro;
    const drawnAt = await open(page, `${ABOUT}?lang=ro`, clientOf(testInfo, CLIENT.keyboard));
    const main = page.getByRole('main');

    // The people of the page `contact` stand with the ones of the page `about`, each of them once.
    for (const person of seededAnswering('ro')) {
      const card = main.locator('li').filter({ hasText: person.name });
      await expect(card).toHaveCount(1);
      await expect(card).toContainText(person.role);
      await expect(
        card.locator('[aria-hidden="true"]').getByText(person.monogram, { exact: true }),
      ).toHaveCount(1);
    }
    const fields = contactFields(page, words);
    await expect(fields.send).toBeVisible();

    const message = goodMessage('Keyboard');
    await fields.name.focus();
    await page.keyboard.type(message.name);
    await page.keyboard.press('Tab');
    await expect(fields.email).toBeFocused();
    await page.keyboard.type(message.email);
    await page.keyboard.press('Tab');
    await expect(fields.body).toBeFocused();
    await page.keyboard.type(message.body);
    // The privacy link may stand between the message and the button; the tab order reaches the button.
    // WebKit on macOS moves to buttons and links with Option and Tab, as Safari does by default, and
    // to text fields alone with Tab.
    const next = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
    for (let step = 0; step < 10; step += 1) {
      await page.keyboard.press(next);
      if (await fields.send.evaluate((button) => button === document.activeElement)) break;
    }
    await expect(fields.send).toBeFocused();
    await waitForFillTime(drawnAt);

    const answer = await answerTo(page, CONTACT, () => page.keyboard.press('Enter'));

    expect(answer.status()).toBe(200);
    await expect(
      page.getByRole('heading', { name: words['contact.thanks.heading'] }),
    ).toBeVisible();
    const stored = await storedMessages();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      kind: 'message',
      route: 'general',
      addressedRole: 'coordinator',
      addressedPerson: null,
      locale: 'ro',
      name: message.name,
      email: message.email,
      body: message.body,
      status: 'new',
      assignee: null,
      spam: false,
      proposal: null,
    });
  });

  // docs/slices/P1-22.md, 3.14: the subject decides which fields stand under it, with a script and without one, and
  // what was typed in the other form is still there.
  test.describe('what the form is about', () => {
    for (const scripted of [true, false]) {
      test.describe(scripted ? 'with a script' : 'without a script', () => {
        test.use({ javaScriptEnabled: scripted });

        test('shows the fields of a message or of an offer, and keeps what was typed', async ({
          page,
        }) => {
          await page.goto(ABOUT);
          const message = contactFields(page, en);
          const offer = proposalFields(page, en);
          await expect(message.body).toBeVisible();
          await expect(offer.site).toBeHidden();
          await message.body.fill('A question half written');

          await writeAbout(page, en['contact.subject.place']);
          await expect(offer.site).toBeVisible();
          await expect(offer.send).toBeVisible();
          await expect(message.body).toBeHidden();
          await expect(message.send).toBeHidden();
          await expect(offer.siteDetail).toBeHidden();
          await offer.siteOther.check();
          await expect(offer.siteDetail).toBeVisible();

          await writeAbout(page, en['contact.subject.question']);
          await expect(offer.site).toBeHidden();
          await expect(message.body).toHaveValue('A question half written');
        });

        test('is chosen by the address', async ({ page }) => {
          await page.goto(`${ABOUT}?subject=place#write`);
          await expect(page.locator('#write')).toBeInViewport();
          await expect(proposalFields(page, en).site).toBeVisible();
          await page.goto(`${ABOUT}?to=director#write`);
          await expect(formOf(page).locator('input[name="route"]:checked')).toHaveValue('director');
        });
      });
    }

    test('is chosen by the link of a person, which leads to the first field', async ({ page }) => {
      await page.goto(ABOUT);
      await page.locator('[data-write-to="director"]').first().click();
      await expect(formOf(page).locator('input[name="route"]:checked')).toHaveValue('director');
      await expect(contactFields(page, en).name).toBeFocused();
    });

    test('Enter on "A place for a mission" sends nothing and leads to its first field', async ({
      page,
    }) => {
      await page.goto(ABOUT);
      await writeAbout(page, en['contact.subject.place']);
      await formOf(page).locator('input[name="route"]:checked').press('Enter');
      await expect(proposalFields(page, en).siteFirst).toBeFocused();
      await expect(page).toHaveURL(ABOUT);
    });

    test('a message sent about a place is answered with the fields of the offer', async ({
      page,
      request,
    }, testInfo) => {
      const headers = clientOf(testInfo, CLIENT.subject);
      const answer = await postFields(request, CONTACT_PATH, headers, [
        ...hiddenFieldsOf(await drawPage(request, ABOUT_PATH, headers)),
        ['route', 'location'],
        ['name', 'Placed Example'],
      ]);
      expect(answer.status()).toBe(200);
      await page.setContent(await answer.text());
      await expect(formOf(page).locator('input[name="route"]:checked')).toHaveValue('location');
      await expect(proposalFields(page, en).name).toHaveValue('Placed Example');
      expect(await storedMessages()).toEqual([]);
    });
  });

  // docs/slices/P1-22.md, 3.14: reading About us asks the bot check's vendor for nothing.
  test('the bot check is asked for at the first touch of a form, once for both', async ({
    page,
  }) => {
    const asked: string[] = [];
    page.on('request', (request) => {
      if (request.url().startsWith(BOT_CHECK_ORIGIN)) asked.push(new URL(request.url()).pathname);
    });
    await page.goto(ABOUT);
    await page.locator('#write').scrollIntoViewIfNeeded();
    await page.waitForLoadState('networkidle');
    expect(asked).toEqual([]);

    const token = (kind: 'message' | 'location'): Locator =>
      formOf(page, kind).locator(`input[name="${BOT_CHECK.responseField}"]`);
    await contactFields(page, en).name.focus();
    await expect(token('message')).toHaveValue(BOT_CHECK.passToken);
    await expect(token('location')).toHaveCount(0);
    await writeAbout(page, en['contact.subject.place']);
    await proposalFields(page, en).place.focus();
    await expect(token('location')).toHaveValue(BOT_CHECK.passToken);
    expect(asked).toHaveLength(1);
  });

  test('About us overflows at no review width, and each of its links leads to its part', async ({
    page,
  }) => {
    for (const address of [`${ABOUT}?lang=ro`, `${ABOUT}?lang=ro&subject=place`]) {
      for (const size of [{ width: 320, height: 640 }, ...REVIEW_SIZES]) {
        await page.setViewportSize(size);
        await page.goto(address);
        expect(await fitsTheScreen(page), `${address} ${String(size.width)}`).toBe(true);
      }
    }
    // A name of one long word is broken in the width of its person.
    for (const size of [{ width: 320, height: 640 }, ...REVIEW_SIZES]) {
      await page.setViewportSize(size);
      const row = page.locator('#people li').last();
      await row
        .locator('p')
        .first()
        .evaluate((name) => {
          name.textContent = 'Wolfeschlegelsteinhausenbergerdorffvoralternwaren';
        });
      expect(
        await row.evaluate((person) =>
          [...person.querySelectorAll('p')].every(
            (line) =>
              line.getBoundingClientRect().right <= person.getBoundingClientRect().right + 1,
          ),
        ),
        `a long name ${String(size.width)}`,
      ).toBe(true);
    }
    const parts = page.locator('[data-page-parts]').getByRole('link');
    for (const link of await parts.all()) {
      const id = (await link.getAttribute('href')) ?? '';
      await link.click();
      await expect(page.locator(id)).toBeInViewport();
    }
  });

  // The design pass of 2026-12-09: a refused post whose summary and first field at fault do not both fit
  // below the bar lands on the summary's heading; with few faults the field keeps focus (the test of a
  // field at fault below).
  test('a refused post with many faults lands on the summary heading, focused, just below the bar', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const drawnAt = await open(page, ABOUT_PLACE, clientOf(testInfo, CLIENT.manyFaults));
    const fields = proposalFields(page, en);
    await waitForFillTime(drawnAt);

    const answer = await answerTo(page, LOCATION, () => fields.send.click());

    expect(answer.status()).toBe(422);
    const heading = page.getByRole('heading', { name: en['contact.summary'] });
    await expect(heading).toBeFocused();
    await expect(page.locator('#location-site')).toHaveAttribute('autofocus', '');
    // WebKit gives the focus before the page has come to rest.
    await expect(async () => {
      const bar = await page.locator('[data-site-bar]').boundingBox();
      const summary = await page.locator('[data-error-summary]').boundingBox();
      const top = await heading.boundingBox();
      if (bar === null || summary === null || top === null) throw new Error('Nothing drawn');
      const barBottom = bar.y + bar.height;
      expect(summary.y).toBeGreaterThanOrEqual(barBottom);
      expect(top.y).toBeGreaterThanOrEqual(barBottom);
      // Just below the bar: the scroll padding's 16 px and the summary's inner space.
      expect(top.y - barBottom).toBeLessThanOrEqual(48);
    }).toPass({ timeout: 5_000 });
    // The summary and the first field do not both fit on this screen, which is why focus is not on it.
    const field = await fields.siteFirst.boundingBox();
    if (field === null) throw new Error('No kind of place');
    expect(field.y + field.height).toBeGreaterThan(568);
  });

  test.describe('without script', () => {
    test.use({ javaScriptEnabled: false });

    test('a refused post with many faults draws the summary before the fields and focus on the first one', async ({
      page,
    }, testInfo) => {
      const drawnAt = await open(page, ABOUT_PLACE, clientOf(testInfo, CLIENT.manyFaultsNoScript));
      const fields = proposalFields(page, en);
      await waitForFillTime(drawnAt);

      const answer = await answerTo(page, LOCATION, () => fields.send.click());

      expect(answer.status()).toBe(422);
      await expect(page.getByText(en['contact.summary'])).toBeVisible();
      const first = await formOf(page, 'location').evaluate((form) => {
        const summary = form.querySelector('[data-error-summary]');
        const field = form.querySelector('fieldset, input:not([type="hidden"]), select');
        return (
          summary !== null &&
          field !== null &&
          (summary.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
        );
      });
      expect(first).toBe(true);
      await expect(page.locator('#location-site')).toHaveAttribute('autofocus', '');
      await expect(page.getByRole('heading', { name: en['contact.summary'] })).not.toBeFocused();
    });
  });

  // Acceptance test 19: a send faster than 3 seconds. The form is drawn and sent without the browser, so
  // that the browser's loading of the page counts nothing against the 3 seconds.
  test('a send faster than 3 seconds gives the form again with what was typed and a fresh token, and stores nothing', async ({
    page,
    request,
  }, testInfo) => {
    const headers = clientOf(testInfo, CLIENT.tooFast);
    await open(page, ABOUT, headers);
    const names = await contactFieldNames(page);
    const responseField = await responseFieldName(page);
    const message = goodMessage('Hasty');

    const sent = hiddenFieldsOf(await drawPage(request, ABOUT_PATH, headers));
    const answer = await postFields(request, CONTACT_PATH, headers, [
      ...sent,
      [names.name, message.name],
      [names.email, message.email],
      [names.body, message.body],
      ['website', ''],
      [responseField, BOT_CHECK.passToken],
    ]);

    expect(answer.status()).toBe(400);
    const html = await answer.text();
    expect(html).toContain(en['contact.resend']);
    expect(html).toContain(message.name);
    expect(html).toContain(message.body);
    expect(html).not.toContain(en['contact.thanks.heading']);
    const again = hiddenFieldsOf(html);
    expect(again.map(([name]) => name).sort()).toEqual(sent.map(([name]) => name).sort());
    const changed = again.filter(
      ([name, value]) => value !== '' && sent.some(([was, old]) => was === name && old !== value),
    );
    expect(changed.length).toBeGreaterThan(0);
    expect(await storedMessages()).toEqual([]);
  });

  // Acceptance test 19: the honeypot.
  test('a filled honeypot shows the thanks view and stores nothing', async ({ page }, testInfo) => {
    const drawnAt = await open(page, ABOUT, clientOf(testInfo, CLIENT.honeypot));
    const fields = contactFields(page, en);
    const honeypot = formOf(page).locator('input[name="website"]');
    await expect(honeypot).toHaveAttribute('tabindex', '-1');
    await expect(honeypot).toHaveAttribute('autocomplete', 'off');
    await fillContact(page, en, goodMessage('Robot'));
    // Out of view and out of the tab order: a person never reaches it, a script that fills every field
    // does.
    await honeypot.evaluate((input) => {
      if (input instanceof HTMLInputElement) input.value = 'https://spam.example.org';
    });
    await waitForFillTime(drawnAt);

    await answerTo(page, CONTACT, () => fields.send.click());

    await expect(page.getByRole('heading', { name: en['contact.thanks.heading'] })).toBeVisible();
    expect(await storedMessages()).toEqual([]);
  });

  // Acceptance test 19: a field at fault.
  test('a field at fault answers 422 with the message under the field, focus on the first fault and the typed text kept', async ({
    page,
  }, testInfo) => {
    const drawnAt = await open(page, ABOUT, clientOf(testInfo, CLIENT.fault));
    const fields = contactFields(page, en);
    const typed = { name: 'Faulty Example', email: 'faulty at example.org', body: 'Too short' };
    await fillContact(page, en, typed);
    await waitForFillTime(drawnAt);

    const answer = await answerTo(page, CONTACT, () => fields.send.click());

    expect(answer.status()).toBe(422);
    await expect(page.getByText(en['contact.summary'])).toBeVisible();
    await expect(fields.email).toHaveAttribute('aria-invalid', 'true');
    await expect(fields.body).toHaveAttribute('aria-invalid', 'true');
    await expect(fields.name).not.toHaveAttribute('aria-invalid', 'true');
    expect(await descriptionOf(page, fields.email)).toContain(en['contact.error.address']);
    expect(await descriptionOf(page, fields.body)).toContain(
      filled(en['contact.error.too_short'], { min: 10 }),
    );
    await expect(fields.email).toBeFocused();
    await expect(fields.name).toHaveValue(typed.name);
    await expect(fields.email).toHaveValue(typed.email);
    await expect(fields.body).toHaveValue(typed.body);
    expect(await storedMessages()).toEqual([]);
  });

  // Acceptance test 19: a token the stand-in refuses.
  test('a token the bot check refuses answers 400 with the form again, the typed text kept and a fresh token', async ({
    page,
  }, testInfo) => {
    await page.addInitScript(
      ([global, token]) => {
        Reflect.set(window, global, token);
      },
      [BOT_CHECK.tokenGlobal, 'refused-by-the-stand-in'] as const,
    );
    const drawnAt = await open(page, ABOUT, clientOf(testInfo, CLIENT.refusedToken));
    const fields = contactFields(page, en);
    const message = goodMessage('Refused');
    await fillContact(page, en, message);
    const before = await hiddenFields(page);
    await waitForFillTime(drawnAt);

    const answer = await answerTo(page, CONTACT, () => fields.send.click());

    expect(answer.status()).toBe(400);
    await expect(page.getByText(en['contact.botCheck'])).toBeVisible();
    await expect(fields.name).toHaveValue(message.name);
    await expect(fields.email).toHaveValue(message.email);
    await expect(fields.body).toHaveValue(message.body);
    const after = await hiddenFields(page);
    expect(after.map(([name]) => name).sort()).toEqual(before.map(([name]) => name).sort());
    expect(
      after.some(
        ([name, value]) =>
          value !== '' && before.some(([was, old]) => was === name && old !== value),
      ),
    ).toBe(true);
    expect(await storedMessages()).toEqual([]);
  });

  // Acceptance test 19: the sixth send of an address. The first five are sent without the browser, as the
  // same client, each from a drawing of its own; the sixth is the visitor's in the browser.
  test('the sixth send of an address within the hour answers 429 with Retry-After and the form with what was typed', async ({
    page,
    request,
  }, testInfo) => {
    const headers = clientOf(testInfo, CLIENT.sixth);
    const drawnAt = await open(page, ABOUT, headers);
    const names = await contactFieldNames(page);
    const responseField = await responseFieldName(page);

    const drawings: [string, string][][] = [];
    for (let index = 0; index < 5; index += 1) {
      drawings.push(hiddenFieldsOf(await drawPage(request, ABOUT_PATH, headers)));
    }
    await waitForFillTime(Date.now());
    for (const [index, sent] of drawings.entries()) {
      const message = goodMessage(`Early${String(index + 1)}`);
      const answer = await postFields(request, CONTACT_PATH, headers, [
        ...sent,
        [names.name, message.name],
        [names.email, message.email],
        [names.body, message.body],
        ['website', ''],
        [responseField, BOT_CHECK.passToken],
      ]);
      expect(answer.status(), `send ${String(index + 1)}`).toBe(200);
      expect(await answer.text()).toContain(en['contact.thanks.heading']);
    }
    expect(await storedMessages()).toHaveLength(5);

    const fields = contactFields(page, en);
    const sixth = goodMessage('Sixth');
    await fillContact(page, en, sixth);
    await waitForFillTime(drawnAt);
    const answer = await answerTo(page, CONTACT, () => fields.send.click());

    expect(answer.status()).toBe(429);
    expect(Number(answer.headers()['retry-after'])).toBeGreaterThanOrEqual(1);
    await expect(page.getByText(en['contact.limit'])).toBeVisible();
    await expect(fields.name).toHaveValue(sixth.name);
    await expect(fields.email).toHaveValue(sixth.email);
    await expect(fields.body).toHaveValue(sixth.body);
    const stored = await storedMessages();
    expect(stored).toHaveLength(5);
    expect(stored.map(({ email }) => email)).not.toContain(sixth.email);
  });

  // Acceptance test 20.
  test('a place is offered from the form of About us and stored with its fields', async ({
    page,
  }, testInfo) => {
    const drawnAt = await open(page, ABOUT, clientOf(testInfo, CLIENT.proposal));

    await writeAbout(page, en['contact.subject.place']);
    const proposal = goodProposal('Proposer');
    await fillProposal(page, en, 'en', proposal);
    await waitForFillTime(drawnAt);

    const answer = await answerTo(page, LOCATION, () => proposalFields(page, en).send.click());

    expect(answer.status()).toBe(200);
    await expect(page.getByRole('heading', { name: en['proposal.thanks.heading'] })).toBeVisible();
    const stored = await storedMessages();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      kind: 'location',
      route: 'location',
      addressedRole: 'coordinator',
      addressedPerson: null,
      locale: 'en',
      name: proposal.name,
      email: proposal.email,
      body: null,
      status: 'new',
      proposal: {
        phone: proposal.phone,
        country: proposal.country,
        region: null,
        place: proposal.place,
        site: 'other',
        siteDetail: proposal.siteDetail,
        aim: proposal.about,
        reason: null,
      },
    });
  });

  // Acceptance test 21.
  test('the page with the forms holds no address, answers no-store and names the stand-in in its policy, another page does not', async ({
    request,
  }) => {
    for (const path of [ABOUT_PATH, `${ABOUT_PATH}?subject=place`]) {
      const response = await request.get(`${WEB_HOME_ORIGIN}${path}`);
      expect(response.status(), path).toBe(200);
      const html = await response.text();
      expect(html, path).not.toMatch(/mailto:/i);
      expect(html, path).not.toMatch(/tel:/i);
      expect(html, path).not.toMatch(
        /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/,
      );
      const headers = response.headers();
      expect(headers['cache-control'], path).toMatch(/\bno-store\b/);
      const policy = directivesOf(headers['content-security-policy'] ?? '');
      expect(policy.get('script-src'), path).toContain(BOT_CHECK_ORIGIN);
      expect(policy.get('frame-src'), path).toContain(BOT_CHECK_ORIGIN);
    }
    for (const path of ['/']) {
      const response = await request.get(`${WEB_HOME_ORIGIN}${path}`);
      expect(response.status(), path).toBe(200);
      expect(response.headers()['content-security-policy'] ?? '', path).not.toContain(
        BOT_CHECK_ORIGIN,
      );
    }
  });

  // Acceptance test 22.
  test('a post from another origin is refused 403 and a PUT 405', async ({ request }, testInfo) => {
    const headers = clientOf(testInfo, CLIENT.foreignOrigin);
    for (const path of [CONTACT_PATH, LOCATION_PATH]) {
      const foreign = await request.post(`${WEB_HOME_ORIGIN}${path}`, {
        headers: {
          ...headers,
          Origin: 'https://elsewhere.example.org',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        data: 'website=',
        maxRedirects: 0,
      });
      expect(foreign.status(), path).toBe(403);

      const put = await request.put(`${WEB_HOME_ORIGIN}${path}`, {
        headers: {
          ...headers,
          Origin: WEB_HOME_ORIGIN,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        data: 'website=',
        maxRedirects: 0,
      });
      expect(put.status(), path).toBe(405);
    }
    expect(await storedMessages()).toEqual([]);
  });

  // Acceptance test 24: the pages, their error views and their thanks views.
  test('the form for a message, its error view and its thanks view pass the accessibility checks', async ({
    page,
  }, testInfo) => {
    let drawnAt = await open(page, ABOUT, clientOf(testInfo, CLIENT.contactViews));
    expect(await a11yViolations(page)).toEqual([]);

    const fields = contactFields(page, en);
    await fillContact(page, en, { name: '', email: 'not an address', body: 'Short' });
    await waitForFillTime(drawnAt);
    const fault = await answerTo(page, CONTACT, () => fields.send.click());
    expect(fault.status()).toBe(422);
    await expect(page.getByText(en['contact.summary'])).toBeVisible();
    expect(await a11yViolations(page)).toEqual([]);

    drawnAt = Date.now();
    await fillContact(page, en, goodMessage('Checked'));
    await waitForFillTime(drawnAt);
    const thanks = await answerTo(page, CONTACT, () => fields.send.click());
    expect(thanks.status()).toBe(200);
    await expect(page.getByRole('heading', { name: en['contact.thanks.heading'] })).toBeVisible();
    expect(await a11yViolations(page)).toEqual([]);
  });

  test('the offer of a place, its error view and its thanks view pass the accessibility checks', async ({
    page,
  }, testInfo) => {
    let drawnAt = await open(
      page,
      `${ABOUT}?subject=place`,
      clientOf(testInfo, CLIENT.locationViews),
    );
    expect(await a11yViolations(page)).toEqual([]);

    const fields = proposalFields(page, en);
    await fields.name.fill('Partial Example');
    await fields.addPhone.click();
    await fields.phone.fill('call me');
    await waitForFillTime(drawnAt);
    const fault = await answerTo(page, LOCATION, () => fields.send.click());
    expect(fault.status()).toBe(422);
    await expect(page.getByText(en['contact.summary'])).toBeVisible();
    expect(await a11yViolations(page)).toEqual([]);

    drawnAt = Date.now();
    await fillProposal(page, en, 'en', goodProposal('Checker'));
    await waitForFillTime(drawnAt);
    const thanks = await answerTo(page, LOCATION, () => fields.send.click());
    expect(thanks.status()).toBe(200);
    await expect(page.getByRole('heading', { name: en['proposal.thanks.heading'] })).toBeVisible();
    expect(await a11yViolations(page)).toEqual([]);
  });

  // Acceptance test 24: the review widths with the longest Romanian words. Every field holds a Romanian
  // text at its limit and the address is at fault, so the error view draws every text back.
  test('the contact error view with Romanian texts at their limits overflows at no review width', async ({
    page,
  }, testInfo) => {
    const words = WORDS.ro;
    const drawnAt = await open(page, `${ABOUT}?lang=ro`, clientOf(testInfo, CLIENT.contactWidths));
    const fields = contactFields(page, words);
    await fillContact(page, words, {
      name: romanianAt(80),
      email: romanianAt(40, 3).replace(/\s/g, ''),
      body: romanianAt(4_000, 7),
    });
    await waitForFillTime(drawnAt);

    const answer = await answerTo(page, CONTACT, () => fields.send.click());

    expect(answer.status()).toBe(422);
    await expect(page.getByText(words['contact.summary'])).toBeVisible();
    for (const size of REVIEW_SIZES) {
      await page.setViewportSize(size);
      expect(await fitsTheScreen(page), `${String(size.width)}×${String(size.height)}`).toBe(true);
    }
    expect(await a11yViolations(page)).toEqual([]);
  });

  test('the proposal error view with Romanian texts at their limits overflows at no review width', async ({
    page,
  }, testInfo) => {
    const words = WORDS.ro;
    const drawnAt = await open(
      page,
      `${ABOUT_PLACE}&lang=ro`,
      clientOf(testInfo, CLIENT.locationWidths),
    );
    const fields = proposalFields(page, words);
    await fillProposal(page, words, 'ro', {
      name: romanianAt(80),
      email: romanianAt(40, 3).replace(/\s/g, ''),
      phone: '+40 (264) 555-0100 00 00',
      country: 'PT',
      place: romanianAt(120, 9),
      siteDetail: romanianAt(200, 11),
      about: romanianAt(2_000, 13),
    });
    await waitForFillTime(drawnAt);

    const answer = await answerTo(page, LOCATION, () => fields.send.click());

    expect(answer.status()).toBe(422);
    await expect(page.getByText(words['contact.summary'])).toBeVisible();
    for (const size of REVIEW_SIZES) {
      await page.setViewportSize(size);
      expect(await fitsTheScreen(page), `${String(size.width)}×${String(size.height)}`).toBe(true);
    }
    expect(await a11yViolations(page)).toEqual([]);
  });
});

/** The directives of a `Content-Security-Policy` header, each with its sources. */
function directivesOf(header: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const part of header.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name !== undefined && name !== '') directives.set(name.toLowerCase(), sources);
  }
  return directives;
}

// Acceptance test 23, on the first instance: no database and no form settings. That the people of About us stand
// beside the sentence on a deployment with a database and no form settings is held by
// apps/web/test/contact.integration.test.ts (docs/slices/P1-09.md, "As built: part 1", ruling 10).
test.describe('the contact forms without the form settings', () => {
  for (const path of [CONTACT_PATH, LOCATION_PATH]) {
    test(`${path} leads to About us, which draws no form`, async ({ page }) => {
      const response = await page.goto(`${WEB_ORIGIN}${path}`);

      expect(response?.status()).toBe(200);
      expect(new URL(page.url()).pathname).toBe(ABOUT_PATH);
      await expect(page.locator('input[name="website"]')).toHaveCount(0);
      await expect(page.getByRole('button', { name: en['contact.send'] })).toHaveCount(0);
      await expect(page.getByRole('button', { name: en['proposal.send'] })).toHaveCount(0);
    });

    test(`a post to ${path} answers 503 with that sentence`, async ({ request }) => {
      const response = await request.post(`${WEB_ORIGIN}${path}`, {
        headers: { Origin: WEB_ORIGIN, 'Content-Type': 'application/x-www-form-urlencoded' },
        data: new URLSearchParams({
          name: 'Nobody Example',
          email: testAddress('nobody'),
          body: 'A message to a site that has no form settings.',
          website: '',
        }).toString(),
        maxRedirects: 0,
      });

      expect(response.status()).toBe(503);
      expect(await response.text()).toContain(en['contact.unavailable']);
    });
  }
});
