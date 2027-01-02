// The sheet "Give access" of Access (docs/slices/P1-23.md, section 5), filled and posted with the keyboard alone and
// without a script, for the specs of the roles and of the invitation.
import type { Locator, Page, Response } from '@playwright/test';

import { en } from '../../../packages/i18n/src/messages/en.ts';

import { expect } from './fixtures.ts';
import { APP_ORIGIN, type FakeAccount } from './servers.ts';
import { nextKey, stepUp, submit, typeInto } from './staff-browser.ts';

export const ACCESS_PATH = '/settings/access';
/** Where the forms of Access post, and where the second step comes back to. */
export const ACTS_PATH = '/admin/roles';

/** The form of the sheet. */
export function giveForm(page: Page): Locator {
  return page.getByRole('form', { name: en['access.give'] });
}

/**
 * Opens the sheet by its address, and waits until its title has the focus. WebKit gives it with the first drawing of
 * the page, which may come after `load`, and takes it from a field that has it by then: what was typed next was lost.
 */
export async function openGive(page: Page): Promise<void> {
  const answer = await page.goto(`${APP_ORIGIN}${ACCESS_PATH}?give=1`);
  expect(answer?.status()).toBe(200);
  await expect(giveForm(page)).toBeVisible();
  await expect(page.getByRole('heading', { name: en['access.give'], exact: true })).toBeFocused();
}

/** Reaches the roles of the sheet with the keyboard and moves among them with the arrows until `role` is chosen. */
async function pickRole(page: Page, role: string): Promise<void> {
  const roles = giveForm(page).locator('input[type="radio"][name="role"]');
  const wanted = giveForm(page).locator(`input[type="radio"][name="role"][value="${role}"]`);
  const reached = (): Promise<boolean> =>
    roles.evaluateAll((all) => all.some((each) => each === each.ownerDocument.activeElement));
  for (let press = 0; press < 400 && !(await reached()); press += 1) {
    await page.keyboard.press(nextKey(page));
  }
  // The first is reached without being chosen; the arrows choose as they move.
  await page.keyboard.press('Space');
  const count = await roles.count();
  for (let press = 0; press < count && !(await wanted.isChecked()); press += 1) {
    await page.keyboard.press('ArrowDown');
  }
  await expect(wanted).toBeChecked();
}

/** Presses the button of the sheet; gives the answer to the post. */
export function pressGive(page: Page): Promise<Response> {
  return submit(page, giveForm(page).getByRole('button', { name: en['access.give'] }));
}

/**
 * Fills the open sheet, an Editor for `email` with `reason`, and posts it; gives the status of the answer. Without a
 * script the address has a field of its own beside the people to choose from.
 */
export async function giveEditor(page: Page, email: string, reason: string): Promise<number> {
  const form = giveForm(page);
  await typeInto(page, form.getByLabel(en['access.give.byEmail'], { exact: true }), email);
  await pickRole(page, 'editor');
  await typeInto(page, form.getByLabel(en['roles.field.reason'], { exact: true }), reason);
  return (await pressGive(page)).status();
}

/**
 * Answers the question of the second step that stands over the refused form: a new authentication of `who` with a
 * second factor at the stand-in, and the sheet again with what was typed for `email`, to be pressed once more.
 */
export async function confirmIt(page: Page, who: FakeAccount, email: string): Promise<void> {
  const question = page.getByRole('dialog', { name: en['secondStep.title'] });
  await expect(question).toContainText(en['secondStep.kept']);
  await stepUp(page, question.getByRole('button', { name: en['secondStep.go'] }), who, ACTS_PATH);
  const form = giveForm(page);
  await expect(form).toContainText(en['secondStep.again']);
  await expect(form.getByLabel(en['roles.field.email'], { exact: true })).toHaveValue(email);
  await expect(form.locator('input[name="role"][value="editor"]')).toBeChecked();
}
