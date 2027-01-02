/**
 * What a browser test of a staff page of `app` does with the keyboard alone, with script turned off in the
 * browser (docs/slices/P1-01.md, part 2, ruling 29; docs/slices/P1-04.md, ruling 37): reach a control by
 * the key that moves the focus, type into a field, press a link or a button and wait for the page it leads
 * to, and sign in through the stand-in provider's pick list. The page editor's and the roles screen's
 * specs read it; the season editor's spec holds the same steps of its own, written before this file.
 */
import { createHmac, randomUUID } from 'node:crypto';

import type { APIRequestContext, Locator, Page, Response } from '@playwright/test';

import { IDENTITY_PATHS } from '@platform/core/identity';

import { expect } from './fixtures.ts';
import { APP_ORIGIN, type FakeAccount, FAKE_IDP, IDP_ORIGIN } from './servers.ts';

/**
 * The key that moves the focus to the next control. WebKit on a Mac, as Safari, gives the plain Tab to
 * text fields and menus only, and Option-Tab moves through links and buttons too; elsewhere Tab does.
 */
export function nextKey(page: Page): string {
  const webkit = page.context().browser()?.browserType().name() === 'webkit';
  return webkit && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
}

/**
 * Moves the focus from where it is to `target` with the key of `nextKey` alone, and fails when `target`
 * is not reached within `max` presses: what this reaches, a person reaches with the keyboard.
 */
export async function keyTo(page: Page, target: Locator, max = 400): Promise<void> {
  const key = nextKey(page);
  // Waits for the control to be on the page, and keeps the element the presses are compared with.
  const handle = await target.elementHandle();
  for (let press = 0; press < max; press += 1) {
    const focused = await handle.evaluate(
      (element) => element === element.ownerDocument.activeElement,
    );
    if (focused) return;
    await page.keyboard.press(key);
  }
  throw new Error(`The control was not reached within ${String(max)} presses of ${key}`);
}

/**
 * Reaches a text field with the keyboard and types `text` into it, after clearing what it held. On the machines of the
 * automatic checks WebKit's window was at times without the focus for a moment, and what was typed then reached no page:
 * the window is brought to the front first, and a text that did not arrive whole is typed once more from the start.
 */
export async function typeInto(page: Page, field: Locator, text: string): Promise<void> {
  await expect(async () => {
    await page.bringToFront();
    await keyTo(page, field);
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.press('Backspace');
    await page.keyboard.type(text);
    await expect(field).toHaveValue(text, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
}

/**
 * Opens the Romanian and the Spanish of the text whose fields `group` holds (components/staff/Translated.astro),
 * with the keyboard; they stand under one line, closed until a person opens them.
 */
export async function openTranslations(page: Page, group: Locator): Promise<void> {
  const summary = group.locator('summary.se-translations-button');
  await keyTo(page, summary);
  await page.keyboard.press('Enter');
  await expect(group.locator('details.se-translations')).toHaveAttribute('open', '');
}

/**
 * Opens a closed row or fold of a staff page (components/makers/Part.astro and Fold.astro of `app`), its
 * `details` element, with the keyboard; one that is open already stays so.
 */
export async function openRow(page: Page, details: Locator): Promise<void> {
  if ((await details.getAttribute('open')) !== null) return;
  await keyTo(page, details.locator('> summary'));
  await page.keyboard.press('Enter');
  await expect(details).toHaveAttribute('open', '');
}

/**
 * Reaches a link with the keyboard, presses Enter and waits until the page it leads to has loaded, at the
 * path `path`.
 */
export async function follow(page: Page, link: Locator, path: string): Promise<void> {
  await keyTo(page, link);
  await Promise.all([page.waitForEvent('load'), page.keyboard.press('Enter')]);
  await expect(page).toHaveURL((url) => url.pathname === path);
}

/**
 * Reaches a form's button with the keyboard, presses Enter, and waits until the page the post leads to has
 * loaded: the page a 303 sends the browser to, or the page drawn again with the post's refusal. Gives the
 * answer to the post, whose status tells the two apart.
 */
export async function submit(page: Page, button: Locator): Promise<Response> {
  await keyTo(page, button);
  const [answer] = await Promise.all([
    page.waitForResponse((response) => response.request().method() === 'POST'),
    page.waitForEvent('load'),
    page.keyboard.press('Enter'),
  ]);
  return answer;
}

/**
 * Signs in as `who` through the stand-in's pick list, starting at the sign-in with `returnTo`, by the
 * keyboard, and waits until the browser is back on `app`.
 */
export async function signIn(page: Page, who: FakeAccount, returnTo: string): Promise<void> {
  await page.goto(`${APP_ORIGIN}${IDENTITY_PATHS.signIn}?returnTo=${encodeURIComponent(returnTo)}`);
  await expect(page).toHaveURL((url) => url.origin === IDP_ORIGIN);
  await keyTo(page, page.getByRole('link', { name: who.username }));
  await page.keyboard.press('Enter');
  await page.waitForURL(`${APP_ORIGIN}${returnTo}`);
}

/**
 * Signs in as `who` and opens the start of the app, `/`, with "Not now" pressed on the question of the second sign-in
 * step (docs/slices/P1-23.md, section 2): whether a role of staff waits for that step or not, the page is the Today
 * the session opens. `query` is kept in the address: `?lang=en`.
 */
export async function signInToToday(
  page: Page,
  who: FakeAccount,
  query: '' | `?${string}` = '',
): Promise<void> {
  await page.goto(`${APP_ORIGIN}${IDENTITY_PATHS.signIn}`);
  await expect(page).toHaveURL((url) => url.origin === IDP_ORIGIN);
  await keyTo(page, page.getByRole('link', { name: who.username }));
  await page.keyboard.press('Enter');
  await page.waitForURL((url) => url.origin === APP_ORIGIN && url.pathname === '/');
  await page.goto(`${APP_ORIGIN}/?step=later${query.replace('?', '&')}`);
  await expect(page).toHaveURL(`${APP_ORIGIN}/${query}`);
}

/**
 * Reaches a select with the keyboard and chooses the option whose label is `label` by typing it, as a
 * person does on a focused menu; the value it then holds is checked.
 */
export async function choose(
  page: Page,
  select: Locator,
  label: string,
  value: string,
): Promise<void> {
  await keyTo(page, select);
  await page.keyboard.type(label);
  await expect(select).toHaveValue(value);
}

/**
 * Reaches a date field with the keyboard and gives it the day `iso` (`YYYY-MM-DD`). The runner's WebKit
 * draws a date field as a control that opens the platform's picker and takes no typed digits (measured
 * 2026-12-07 by the season editor's spec), so the value is set on the focused field by the runner, as the
 * picker would set it.
 */
export async function enterDate(page: Page, field: Locator, iso: string): Promise<void> {
  await keyTo(page, field);
  await field.fill(iso);
  await expect(field).toHaveValue(iso);
}

/**
 * Follows a link to the step-up (docs/slices/P1-02.md, part 2, ruling 13) with the keyboard, picks `who`
 * in the stand-in's pick list, and waits until the browser is back on `app` at `path`.
 */
export async function stepUp(
  page: Page,
  link: Locator,
  who: FakeAccount,
  path: string,
): Promise<void> {
  await keyTo(page, link);
  await Promise.all([
    page.waitForURL((url) => url.origin === IDP_ORIGIN),
    page.keyboard.press('Enter'),
  ]);
  await keyTo(page, page.getByRole('link', { name: who.username }));
  await page.keyboard.press('Enter');
  await page.waitForURL((url) => url.origin === APP_ORIGIN && url.pathname === path);
}

/**
 * Ends every session the stand-in provider keeps, as its end-session endpoint does at a sign-out: the next
 * sign-in of any account authenticates again, at the class that sign-in asks for.
 */
export async function endProviderSessions(request: APIRequestContext): Promise<void> {
  const answer = await request.get(`${IDP_ORIGIN}/oidc/session/end`, { maxRedirects: 0 });
  expect(answer.ok()).toBe(true);
}

/**
 * Sends `app`'s receiver one `User.Data.Updated` event about `who`, signed with the webhook's key, as the
 * stand-in sends one, and waits for its answer: `app` forgets the answer it kept of the account's second
 * factors (docs/slices/P0-02c.md, part 2, decision 29) before the next question asks the factor list.
 */
export async function accountChanged(request: APIRequestContext, who: FakeAccount): Promise<void> {
  const body = JSON.stringify({
    hookId: 'fake-hook',
    deliveryId: randomUUID(),
    event: 'User.Data.Updated',
    createdAt: new Date().toISOString(),
    params: { userId: who.id },
    data: { id: who.id, username: who.username, name: who.name, primaryEmail: who.primaryEmail },
  });
  const signature = createHmac('sha256', FAKE_IDP.webhookSigningKey).update(body).digest('hex');
  const answer = await request.post(`${APP_ORIGIN}${IDENTITY_PATHS.webhook}`, {
    headers: { 'content-type': 'application/json', 'logto-signature-sha-256': signature },
    data: body,
    maxRedirects: 0,
  });
  expect(answer.ok()).toBe(true);
}

/**
 * The page carries no script of its own. The frame of the panel has one, the search's (docs/slices/P1-22.md, 3.2),
 * outside `main`; a page without that frame holds none at all. `parts` is how many parts of it bring one of theirs, as
 * the field for a file does (docs/panel.md, `FilePick`).
 */
export async function expectNoScript(page: Page, parts = 0): Promise<void> {
  const framed = (await page.locator('[data-search]').count()) > 0;
  await expect(page.locator(framed ? 'main script' : 'script')).toHaveCount(parts);
}

/** The screen rules of ruling 50 as the browser draws them, measured on the page's `main`. */
export interface ScreenRules {
  /** Each control marked `aria-invalid`: its four border colours, and the theme's danger colour. */
  invalid: { borders: string[]; danger: string; dangerValue: string }[];
  /** The font sizes of the name of the page's open part, of an item's name and of a group's legend, in pixels. */
  headings: number[];
  itemLegends: number[];
  fieldLegends: number[];
  /** For each translation with a marker: the height of its label, and of the English one, without. */
  markedLabels: { marked: number; plain: number }[];
  /** The `vertical-align` of each cell of a table, the staff sheet's and the control panel's kit's. */
  cells: string[];
  /** The font size of each check box's label, and of the labels of the screen's other fields. */
  checks: number[];
  labels: number[];
}

/**
 * Measures the screen rules of docs/slices/P1-04.md ruling 50 in the browser, on either staff editor (the
 * measures of the page editor's blocks are empty on the season editor), as the design critic measured them. The danger
 * colour is the value of `--rw-danger` read on the control, set as the colour of a probe beside it so that
 * the browser writes it as it writes a border's colour; the probe is taken away again.
 */
export async function screenRules(page: Page): Promise<ScreenRules> {
  return page.evaluate(() => {
    const main = document.querySelector('main');
    if (main === null) throw new Error('The screen has no main');
    const all = (selector: string): Element[] => [...main.querySelectorAll(selector)];
    const fontSize = (element: Element): number => parseFloat(getComputedStyle(element).fontSize);
    const invalid = all(
      ':is(input:not([type="checkbox"]), select, textarea)[aria-invalid="true"]',
    ).map((control) => {
      const style = getComputedStyle(control);
      const dangerValue = style.getPropertyValue('--rw-danger').trim();
      const probe = document.createElement('span');
      probe.style.color = dangerValue;
      control.parentElement?.append(probe);
      const danger = getComputedStyle(probe).color;
      probe.remove();
      return {
        borders: [
          style.borderTopColor,
          style.borderRightColor,
          style.borderBottomColor,
          style.borderLeftColor,
        ],
        danger,
        dangerValue,
      };
    });
    // The translations stand under one line, closed: each group is opened for the measure and closed again, and a
    // label with a marker is compared with the English one of its text.
    const markedLabels = [...main.querySelectorAll('fieldset.se-translated')].flatMap((group) => {
      const fold = group.querySelector<HTMLDetailsElement>('details.se-translations');
      const [plain, ...others] = [...group.querySelectorAll('.se-label')];
      if (fold === null || plain === undefined) return [];
      const { open } = fold;
      fold.open = true;
      const row = plain.getBoundingClientRect();
      const heights = others
        .filter((label) => label.querySelector('.se-marker') !== null)
        .map((label) => ({ marked: label.getBoundingClientRect().height, plain: row.height }));
      fold.open = open;
      return heights;
    });
    return {
      invalid,
      headings: all('.wb-edit #panel-title').map(fontSize),
      itemLegends: all('.wb-edit .mk-part--item .mk-part-title').map(fontSize),
      fieldLegends: all('.wb-edit .se-fieldset > legend').map(fontSize),
      markedLabels,
      cells: all('.se-table th, .se-table td, .pk-table th, .pk-table td').map(
        (cell) => getComputedStyle(cell).verticalAlign,
      ),
      checks: all('.se-check').map(fontSize),
      labels: all('.se-label').map(fontSize),
    };
  });
}
