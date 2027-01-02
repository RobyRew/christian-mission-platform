import { readFile } from 'node:fs/promises';

import type { Locator, Page } from '@playwright/test';

import { en } from '../../../packages/i18n/src/messages/en.ts';
import { a11yViolations, settled } from '../support/a11y.ts';
import { expect, test } from '../support/fixtures.ts';
import { openParts, type Parts, type PartsOptions } from '../support/parts.ts';

// The parts that make moving and completing quick: docs/slices/P1-23.md, sections 8 and 9. A field that completes over a
// select and over a plain field, by the keyboard; the bar under a list with what is ticked in it; people taken in hand
// with the mouse and let go over a team, which posts what the team's button posts; and the search with its things to
// do. Each is looked at on the page of the parts (apps/app/test/support/parts), drawn by the components themselves.
//
// No server and no database: the page, its styles and its scripts are answered by the test (support/parts.ts).

const PLACES = [
  { value: 'nucilor', name: 'Dealul Nucilor', detail: 'a team was here in 2025' },
  { value: 'mare', name: 'Dealul Mare', detail: 'Valea Lungă' },
];
const NEW_PLACE = 'Add “Deal” as a new place';
/** Longer than the field waits after the last letter. */
const PAUSE = 400;

const filled = (text: string, values: Record<string, string>): string =>
  text.replace(/\{(\w+)\}/g, (hole, name: string) => values[name] ?? hole);

/** The page with its scripts at work. */
async function open(page: Page, options: PartsOptions = {}): Promise<Parts> {
  const parts = await openParts(page, options);
  await expect(page.locator('html[data-started]')).toBeAttached();
  return parts;
}

test.describe('a field that completes', () => {
  const place = (page: Page): Locator =>
    page.getByRole('combobox', { name: 'Which place is it for?' });
  const kind = (page: Page): Locator => page.getByRole('combobox', { name: 'Kind of expense' });
  const shop = (page: Page): Locator => page.getByRole('combobox', { name: 'Shop' });
  const answers = (page: Page): Locator => page.locator('#new-team, #fields').getByRole('option');
  /** The answer Return takes, as a screen reader is told. */
  const active = async (field: Locator): Promise<string> => {
    const id = await field.getAttribute('aria-activedescendant');
    if (id === null) return '';
    const row = field.page().locator(`[id="${id}"]`);
    await expect(row).toHaveAttribute('aria-selected', 'true');
    return row.locator('b').innerText();
  };

  test('asks after two letters, goes through the answers with the arrows, and posts the one taken', async ({
    page,
  }) => {
    const parts = await open(page, { answer: () => PLACES });
    const field = place(page);
    await field.focus();
    await page.keyboard.type('D');
    await page.waitForTimeout(PAUSE);
    expect(parts.asked).toEqual([]);
    await expect(field).toHaveAttribute('aria-expanded', 'false');

    await page.keyboard.type('eal');
    await expect(answers(page)).toHaveCount(3);
    // Three letters typed at once are one question.
    expect(parts.asked).toEqual(['Deal']);
    await expect(field).toHaveAttribute('aria-expanded', 'true');
    await expect(answers(page).first().locator('mark')).toHaveText('Deal');
    await expect(answers(page).first()).toContainText('a team was here in 2025');
    await expect(page.locator('#new-team [data-complete-said]')).toHaveText('2 results');
    await settled(page);
    expect(await a11yViolations(page)).toEqual([]);

    expect(await active(field)).toBe('Dealul Nucilor');
    await page.keyboard.press('ArrowDown');
    expect(await active(field)).toBe('Dealul Mare');
    await page.keyboard.press('ArrowDown');
    expect(await active(field)).toBe(NEW_PLACE);
    // Past the last comes the first, and before the first the last.
    await page.keyboard.press('ArrowDown');
    expect(await active(field)).toBe('Dealul Nucilor');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    expect(await active(field)).toBe('Dealul Mare');
    await expect(field).toBeFocused();

    // Return takes the answer and does not send the form.
    await page.keyboard.press('Enter');
    await expect(field).toHaveValue('Dealul Mare');
    await expect(answers(page)).toHaveCount(0);
    expect(parts.sent).toEqual([]);
    await page.keyboard.press('Enter');
    await expect
      .poll(() => parts.sent)
      .toEqual([{ path: '/made', fields: [['location', 'mare']] }]);
  });

  test('Tab takes the first answer, and Escape gives back the last one before it closes anything else', async ({
    page,
  }) => {
    await open(page, { answer: () => PLACES });
    const field = place(page);
    await field.focus();
    await page.keyboard.type('dealul n');
    await expect(answers(page).first()).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(field).toHaveValue('Dealul Nucilor');
    // Where it goes from there is the browser's: Safari passes over buttons.
    await expect(field).not.toBeFocused();

    await field.focus();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('mare');
    await expect(answers(page).first()).toBeVisible();
    // Until something is taken the select holds nothing: what it had is not what the field shows.
    await expect(page.locator('select[name="location"]')).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(answers(page)).toHaveCount(0);
    await expect(field).toHaveValue('Dealul Nucilor');
    await expect(page.locator('select[name="location"]')).toHaveValue('nucilor');
    // The ticks of the list above are let go by an Escape of their own.
    await expect(page.locator('#people input:checked')).toHaveCount(3);
  });

  test('takes what was typed as something new from the last row, under a name of its own', async ({
    page,
  }) => {
    const parts = await open(page, { answer: () => PLACES });
    await place(page).focus();
    await page.keyboard.type('Deal');
    await expect(answers(page).last()).toContainText(NEW_PLACE);
    await answers(page).last().click();
    await expect(place(page)).toHaveValue('Deal');
    await expect(place(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect
      .poll(() => parts.sent)
      .toEqual([
        {
          path: '/made',
          fields: [
            ['location', ''],
            ['new-place', 'Deal'],
          ],
        },
      ]);
  });

  test('holds what was added in a post that was refused, and sends it again under its own name', async ({
    page,
  }) => {
    const kept = await readFile(new URL('../support/parts.html', import.meta.url), 'utf8');
    const body = kept.replace(
      /id="team-place"[\s\S]*?name="new-place"(?= disabled data-complete-added)/,
      '$& value="Livada Mare"',
    );
    const parts = await open(page, { body, answer: () => [] });
    await expect(place(page)).toHaveValue('Livada Mare');
    await page.getByRole('button', { name: 'Make the team' }).click();
    await expect
      .poll(() => parts.sent)
      .toEqual([
        {
          path: '/made',
          fields: [
            ['location', ''],
            ['new-place', 'Livada Mare'],
          ],
        },
      ]);
  });

  test('offers nothing new for a name that is there', async ({ page }) => {
    await open(page, { answer: () => [PLACES[1]] });
    await place(page).focus();
    await page.keyboard.type('dealul mare');
    await expect(answers(page).first()).toContainText('Dealul Mare');
    await expect(page.getByText('as a new place')).toHaveCount(0);
  });

  test('sends no form with letters that are no choice, and says what is missing', async ({
    page,
  }) => {
    const parts = await open(page, { answer: () => [] });
    const field = place(page);
    await field.fill('Xyz');
    await expect(page.locator('#new-team').getByRole('option')).toHaveCount(1);
    await page.getByRole('button', { name: 'Make the team' }).click();
    const missing = await field.evaluate((input: HTMLInputElement) => input.validationMessage);
    expect(missing).toBe(en['complete.choose']);
    expect(parts.sent).toEqual([]);
  });

  test('held down, Return takes the answer and does not send the form with it', async ({
    page,
  }) => {
    const parts = await open(page, { answer: () => PLACES });
    await place(page).focus();
    await page.keyboard.type('Deal');
    await expect(answers(page)).toHaveCount(3);
    for (let press = 0; press < 3; press += 1) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await expect(place(page)).toHaveValue('Dealul Nucilor');
    await page.waitForTimeout(PAUSE);
    expect(parts.sent).toEqual([]);
  });

  test('opens over the field where the keys of a phone would lie on the answers', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    const field = kind(page);
    await field.evaluate((input) => {
      input.scrollIntoView({ block: 'center' });
    });
    const over = page.locator('#fields .pk-complete').first();
    await field.focus();
    await page.keyboard.press('ArrowDown');
    await expect(answers(page)).toHaveCount(4);
    await expect(over).not.toHaveClass(/pk-complete--up/);
    await page.keyboard.press('Escape');
    // The keys take the lower half of the window, and the browser says how much is left.
    await page.evaluate(() => {
      Object.defineProperty(window, 'visualViewport', {
        value: { offsetTop: 0, height: innerHeight / 2 + 60 },
      });
    });
    await page.keyboard.press('ArrowDown');
    await expect(over).toHaveClass(/pk-complete--up/);
  });

  test('drops the answer to an older question', async ({ page }) => {
    const waiting = new Map<string, (answer: unknown) => void>();
    const parts = await open(page, {
      answer: (words) =>
        new Promise((resolve) => {
          waiting.set(words, resolve);
        }),
    });
    await place(page).focus();
    await page.keyboard.type('De');
    await expect.poll(() => parts.asked).toEqual(['De']);
    await page.keyboard.type('al');
    await expect.poll(() => parts.asked).toEqual(['De', 'Deal']);
    waiting.get('Deal')?.([PLACES[1]]);
    await expect(answers(page).first()).toContainText('Dealul Mare');
    waiting.get('De')?.([PLACES[0]]);
    await page.waitForTimeout(PAUSE);
    await expect(answers(page).first()).toContainText('Dealul Mare');
    await expect(answers(page)).toHaveCount(2);
  });

  test('says when nothing is found, when no answer comes and when it asks too often', async ({
    page,
  }) => {
    const parts = await open(page, {
      answer: (words) =>
        words === 'nowhere'
          ? []
          : words === 'often'
            ? 429
            : words === 'signed out'
              ? 401
              : undefined,
    });
    const field = shop(page);
    const said = page.locator('#fields [data-complete-said]').last();
    await field.focus();
    await page.keyboard.type('nowhere');
    await expect(said).toHaveText(filled(en['search.nothing'], { words: 'nowhere' }));
    await expect(said).toBeInViewport();
    await field.fill('');
    await expect(said).toHaveText('');
    await field.fill('often');
    await expect(said).toHaveText(en['search.tooMany']);
    await field.fill('cut off');
    await expect(said).toHaveText(en['complete.noAnswer']);
    await field.fill('signed out');
    await expect(said).toHaveText(en['door.ended']);
    expect(parts.asked).toEqual(['nowhere', 'often', 'cut off', 'signed out']);

    // Where the thing can be added its row stands there, and that nothing was found is still heard.
    await place(page).focus();
    await page.keyboard.type('nowhere');
    await expect(page.locator('#new-team').getByRole('option')).toHaveCount(1);
    await expect(page.locator('#new-team [data-complete-said]')).toHaveText(
      filled(en['search.nothing'], { words: 'nowhere' }),
    );
  });

  test('over a plain field takes nothing unasked, and posts what is typed', async ({ page }) => {
    const parts = await open(page, {
      answer: () => [{ value: 'Magazin Nord', name: 'Magazin Nord' }],
    });
    const field = shop(page);
    await field.focus();
    await page.keyboard.type('Magazin');
    await expect(answers(page)).toHaveCount(1);
    await expect(field).not.toHaveAttribute('aria-activedescendant');
    // Escape closes the answers and leaves what was typed.
    await page.keyboard.press('Escape');
    await expect(answers(page)).toHaveCount(0);
    await expect(field).toHaveValue('Magazin');
    await page.keyboard.press('Enter');
    await expect
      .poll(() => parts.sent)
      .toEqual([
        {
          path: '/kept',
          fields: [
            ['kind', 'fuel'],
            ['shop', 'Magazin'],
          ],
        },
      ]);
  });

  test('without an address looks among the choices of the select, all of them at Down', async ({
    page,
  }) => {
    const parts = await open(page);
    const field = kind(page);
    await expect(field).toHaveValue('Fuel');
    await field.focus();
    await page.keyboard.press('ArrowDown');
    await expect(answers(page)).toHaveCount(4);
    expect(await active(field)).toBe('Fuel');
    await page.keyboard.press('ControlOrMeta+A');
    // Found by the line under the name too.
    await page.keyboard.type('pens');
    await expect(answers(page)).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(field).toHaveValue('Paper and paint');
    expect(parts.asked).toEqual([]);
    await page.keyboard.press('Enter');
    await expect
      .poll(() => parts.sent)
      .toEqual([
        {
          path: '/kept',
          fields: [
            ['kind', 'paper'],
            ['shop', ''],
          ],
        },
      ]);
  });

  test('opens an answer that has a page of its own', async ({ page }) => {
    await open(page, {
      answer: () => [
        { value: '', name: 'Lunca Mare', detail: 'has a team already', href: '/#lunca' },
      ],
    });
    await place(page).focus();
    await page.keyboard.type('lunca');
    await expect(answers(page).first()).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#lunca$/);
  });

  test.describe('where scripts do not run', () => {
    test.use({ javaScriptEnabled: false });

    test('is the list of the page, and posts the same', async ({ page }) => {
      const parts = await openParts(page);
      const list = page.getByLabel('Which place is it for?');
      await expect(list).toHaveJSProperty('tagName', 'SELECT');
      await list.selectOption('mare');
      await page.getByRole('button', { name: 'Make the team' }).click();
      await expect
        .poll(() => parts.sent)
        .toEqual([{ path: '/made', fields: [['location', 'mare']] }]);
    });
  });
});

test.describe('the bar under a list with what is ticked in it', () => {
  const box = (page: Page, name: string): Locator =>
    page.locator('#people').getByRole('checkbox', { name, exact: true });
  const bar = (page: Page): Locator => page.getByRole('group', { name: en['pick.label'] });
  const ticked = async (page: Page): Promise<string[]> =>
    page
      .locator('#people input[type="checkbox"]:checked')
      .evaluateAll((boxes) => boxes.map((each) => (each as HTMLInputElement).value));

  test('counts as boxes are ticked, and is gone with the last of them', async ({ page }) => {
    await open(page);
    await expect(bar(page)).toContainText('3 people');
    await box(page, 'Carmen Encinal').uncheck();
    await expect(bar(page)).toContainText('2 people');
    await expect(page.locator('[data-pick-said]')).toHaveText('2 people');
    await box(page, 'Ilinca Brad').uncheck();
    await expect(bar(page)).toContainText('1 person');
    await box(page, 'Victor Carpen').uncheck();
    await expect(bar(page)).toBeHidden();
  });

  test('Shift and a press tick a range, and untick one', async ({ page }) => {
    await open(page);
    await box(page, 'Mihai Dobre').click();
    await box(page, 'Sara Meadowe').click({ modifiers: ['Shift'] });
    expect(await ticked(page)).toEqual([
      'carmen',
      'ilinca',
      'mihai',
      'victor',
      'lina',
      'radu',
      'sara',
    ]);
    await expect(bar(page)).toContainText('7 people');
    await box(page, 'Ilinca Brad').click({ modifiers: ['Shift'] });
    expect(await ticked(page)).toEqual(['carmen']);
  });

  test('X ticks the row in focus, with Shift the rows up to it, and Escape lets go', async ({
    page,
  }) => {
    await open(page);
    const link = (name: string): Locator => page.locator('#people').getByRole('link', { name });
    await link('Lina Harrow').focus();
    await page.keyboard.press('x');
    expect(await ticked(page)).toContain('lina');
    await page.keyboard.press('x');
    expect(await ticked(page)).not.toContain('lina');
    await page.keyboard.press('x');
    await link('Tomas Vereda').focus();
    await page.keyboard.press('Shift+X');
    expect(await ticked(page)).toEqual([
      'carmen',
      'ilinca',
      'victor',
      'lina',
      'radu',
      'sara',
      'tomas',
    ]);

    await page.keyboard.press('Escape');
    expect(await ticked(page)).toEqual([]);
    await expect(bar(page)).toBeHidden();
    // Nothing is ticked and no row is in focus: the letter does nothing.
    await page.getByRole('combobox', { name: 'Shop' }).focus();
    await page.keyboard.type('x');
    expect(await ticked(page)).toEqual([]);
    await expect(page.getByRole('combobox', { name: 'Shop' })).toHaveValue('x');
  });

  test('with more ticked than one press takes says so, and what would send them rests until they are fewer', async ({
    page,
  }) => {
    const most = filled(en['pick.most'], { count: '3' });
    const kept = await readFile(new URL('../support/parts.html', import.meta.url), 'utf8');
    const body = kept
      .replace('data-pick-bar', 'data-pick-bar data-most="3"')
      .replace(
        '<b class="pk-hold-counted">',
        `<p class="pk-hold-most" data-pick-most hidden>${most}</p>$&`,
      );
    await open(page, { body });
    const move = bar(page).getByRole('button', { name: 'Move to' });
    const team = page.locator('[data-drop="lunca"] button, button[data-drop="lunca"]').first();
    await expect(move).toBeEnabled();
    await expect(bar(page).getByText(most)).toBeHidden();

    await box(page, 'Mihai Dobre').check();
    await expect(bar(page)).toContainText('4 people');
    await expect(bar(page).getByText(most)).toBeVisible();
    await expect(page.locator('[data-pick-said]')).toHaveText(`4 people. ${most}`);
    await expect(move).toBeDisabled();
    await expect(team).toBeDisabled();

    await box(page, 'Mihai Dobre').uncheck();
    await expect(bar(page).getByText(most)).toBeHidden();
    await expect(move).toBeEnabled();
    await expect(team).toBeEnabled();
  });

  test('its cross lets go and leaves the focus in the list; a key presses what it can do', async ({
    page,
  }) => {
    await open(page);
    const move = bar(page).getByRole('button', { name: 'Move to' });
    await expect(move).toHaveAttribute('aria-keyshortcuts', 'M');
    await move.evaluate((button) => {
      button.addEventListener('click', () => {
        document.title += ' Pressed';
      });
    });
    // Held down it is one press still.
    for (let press = 0; press < 3; press += 1) await page.keyboard.down('m');
    await page.keyboard.up('m');
    await expect(page).toHaveTitle('Parts Pressed');

    await bar(page).getByRole('link', { name: en['pick.clear'] }).focus();
    await page.keyboard.press('Enter');
    expect(await ticked(page)).toEqual([]);
    await expect(page.locator('#people input[type="checkbox"]:focus')).toHaveValue('victor');
  });

  test('on a phone stands where the tab bar does, one bar and never two', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    const dock = page.locator('.sh-dock');
    await expect(dock).toBeHidden();
    await expect(bar(page)).toBeInViewport({ ratio: 1 });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const wide = await page
        .locator('html')
        .evaluate((element) => element.scrollWidth - element.clientWidth);
      expect(wide, `at ${String(width)}`).toBe(0);
    }
    await bar(page).getByRole('link', { name: en['pick.clear'] }).click();
    await expect(bar(page)).toBeHidden();
    await expect(dock).toBeVisible();
  });

  test.describe('where scripts do not run', () => {
    test.use({ javaScriptEnabled: false });

    test('is drawn as soon as a box is ticked, and goes with the last', async ({ page }) => {
      const parts = await openParts(page);
      await expect(bar(page)).toBeVisible();
      for (const name of ['Carmen Encinal', 'Ilinca Brad', 'Victor Carpen']) {
        await box(page, name).uncheck();
      }
      await expect(bar(page)).toBeHidden();
      await box(page, 'Radu Câmpie').check();
      await expect(bar(page)).toBeVisible();
      await page.locator('#people [data-drop="lunca"]').click();
      await expect
        .poll(() => parts.sent)
        .toEqual([
          {
            path: '/moved',
            fields: [
              ['person', 'radu'],
              ['place', ''],
              ['team', 'lunca'],
            ],
          },
        ]);
    });
  });
});

test.describe('people taken in hand', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  const hand = (page: Page): Locator => page.locator('.pk-hand');
  const grip = (page: Page, id: string): Locator =>
    page.locator(`#people [data-drag="${id}"] [data-drag-handle]`);
  const rail = (page: Page, id: string): Locator => page.locator(`#people [data-drop="${id}"]`);
  const column = (page: Page, id: string): Locator => page.locator(`#teams [data-drop="${id}"]`);
  const note = (target: Locator): Locator => target.locator('[data-drop-note]');
  const boxes = (page: Page): Locator => page.locator('#people input[type="checkbox"]:checked');
  /** The part that says what happens to whoever does not see it. */
  const said = (page: Page, area: string): Locator =>
    page.locator(`${area} [data-drag-area] > [role="status"]`);

  const middle = async (what: Locator): Promise<{ x: number; y: number }> => {
    const box = await what.boundingBox();
    if (box === null) throw new Error('Not drawn');
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const take = async (page: Page, what: Locator): Promise<void> => {
    await what.scrollIntoViewIfNeeded();
    const { x, y } = await middle(what);
    // A page that comes after another fades in over it, and until it stands a press meets neither.
    await expect
      .poll(() =>
        what.evaluate(
          (drawn, [left, top]) => drawn.contains(document.elementFromPoint(left, top)),
          [x, y] as const,
        ),
      )
      .toBe(true);
    await page.mouse.move(x, y);
    await page.mouse.down();
    // A press that trembles is still a press.
    await page.mouse.move(x + 2, y);
    await expect(hand(page)).toHaveCount(0);
    await page.mouse.move(x + 10, y);
    await expect(hand(page)).toHaveCount(1);
  };
  const over = async (page: Page, target: Locator): Promise<void> => {
    const { x, y } = await middle(target);
    await page.mouse.move(x, y, { steps: 4 });
  };

  test('every ticked row goes along, the team says what will be, and letting go posts what its button posts', async ({
    page,
  }) => {
    const parts = await open(page);
    // What the button sends, to compare with.
    await rail(page, 'lunca').click();
    await expect.poll(() => parts.sent).toHaveLength(1);

    const dragged = await open(page);
    await take(page, grip(page, 'ilinca'));
    await expect(hand(page)).toContainText('Carmen, Ilinca, Victor');
    await expect(hand(page)).toContainText('3');
    await expect(said(page, '#people')).toHaveText(
      filled(en['drag.taken'], { names: 'Carmen Encinal, Ilinca Brad, Victor Carpen' }),
    );
    await over(page, rail(page, 'lunca'));
    await expect(note(rail(page, 'lunca'))).toHaveText('Place 3 here, 8 of 8 then');
    await expect(said(page, '#people')).toHaveText('Lunca Mare: Place 3 here, 8 of 8 then');
    // A full team takes them, and says how many it has then.
    await over(page, rail(page, 'livada'));
    await expect(note(rail(page, 'livada'))).toHaveText('Place 3 here, 11 of 8 then');
    await expect(note(rail(page, 'lunca'))).toHaveText('Tomas Vereda leads');
    await over(page, rail(page, 'lunca'));
    await page.mouse.up();
    await expect.poll(() => dragged.sent).toHaveLength(1);
    expect(dragged.sent).toEqual(parts.sent);
    expect(dragged.sent[0]?.fields).toContainEqual(['team', 'lunca']);
  });

  test('a row that is not ticked is taken alone', async ({ page }) => {
    const parts = await open(page);
    await take(page, grip(page, 'sara'));
    await expect(hand(page)).toContainText('Sara Meadowe');
    await expect(boxes(page)).toHaveCount(1);
    // She is in that team: there is nothing to do there.
    await over(page, rail(page, 'fantani'));
    await expect(note(rail(page, 'fantani'))).toHaveText(en['drag.already']);
    await over(page, rail(page, 'lunca'));
    await expect(note(rail(page, 'lunca'))).toHaveText('Place Sara here, 6 of 8 then');
    await page.mouse.up();
    await expect
      .poll(() => parts.sent)
      .toEqual([
        {
          path: '/moved',
          fields: [
            ['person', 'sara'],
            ['place', ''],
            ['team', 'lunca'],
          ],
        },
      ]);
  });

  test('more than one press takes are taken by no team, and each says how many it takes', async ({
    page,
  }) => {
    const most = filled(en['pick.most'], { count: '2' });
    const kept = await readFile(new URL('../support/parts.html', import.meta.url), 'utf8');
    const body = kept
      .replace('data-pick-bar', 'data-pick-bar data-most="2"')
      .replace(
        '<b class="pk-hold-counted">',
        `<p class="pk-hold-most" data-pick-most hidden>${most}</p>$&`,
      );
    const parts = await open(page, { body });
    await take(page, grip(page, 'ilinca'));
    await over(page, rail(page, 'lunca'));
    await expect(note(rail(page, 'lunca'))).toHaveText(most);
    await expect(said(page, '#people')).toHaveText(`Lunca Mare: ${most}`);
    await page.mouse.up();
    await expect(hand(page)).toHaveCount(0);
    await expect(boxes(page)).toHaveCount(3);
    expect(parts.sent).toEqual([]);

    // Somebody who is not ticked goes alone, and one is never too many.
    await take(page, grip(page, 'sara'));
    await over(page, rail(page, 'lunca'));
    await expect(note(rail(page, 'lunca'))).toHaveText('Place Sara here, 6 of 8 then');
    await page.keyboard.press('Escape');
  });

  test('Escape and a place that is no team put everything back', async ({ page }) => {
    const parts = await open(page);
    await take(page, grip(page, 'sara'));
    await over(page, rail(page, 'lunca'));
    await page.keyboard.press('Escape');
    await expect(hand(page)).toHaveCount(0);
    await expect(boxes(page)).toHaveCount(3);
    await expect(said(page, '#people')).toHaveText(en['drag.back']);
    // Let go after Escape, the button under the pointer is not pressed.
    await page.mouse.up();

    await take(page, grip(page, 'carmen'));
    await over(page, page.getByRole('heading', { level: 1 }));
    await page.mouse.up();
    await expect(hand(page)).toHaveCount(0);
    await expect(boxes(page)).toHaveCount(3);
    await expect(note(rail(page, 'lunca'))).toHaveText('Tomas Vereda leads');
    expect(parts.sent).toEqual([]);
  });

  test('a card is taken wherever it is pressed, and a team that takes nobody says why', async ({
    page,
  }) => {
    const parts = await open(page);
    await take(page, page.locator('#teams [data-drag="ilinca"] b'));
    await expect(hand(page)).toContainText('27, Romanian, French');
    await over(page, column(page, 'podul'));
    await expect(note(column(page, 'podul'))).toHaveText('This team is closed');
    await page.mouse.up();
    await expect(note(column(page, 'podul'))).toBeHidden();
    expect(parts.sent).toEqual([]);

    await take(page, page.locator('#teams [data-drag="ilinca"] b'));
    await over(page, column(page, 'fantani'));
    await expect(note(column(page, 'fantani'))).toHaveText('Place Ilinca here, 8 of 8 then');
    await page.mouse.up();
    await expect.poll(() => parts.sent.at(0)?.fields).toContainEqual(['team', 'fantani']);
    expect(parts.sent[0]?.fields).toContainEqual(['person', 'ilinca']);
  });

  test('on a page that stays, whoever was let go is not moved again with the next', async ({
    page,
  }) => {
    await open(page);
    const sent: string[][] = [];
    // Without an answer to show the browser stays where it is, as when the signal is gone.
    await page.route('**/moved', async (route) => {
      sent.push(new URLSearchParams(route.request().postData() ?? '').getAll('person'));
      await route.fulfill({ status: 204 });
    });
    await page.locator('[data-pick-clear]').click();
    await take(page, page.locator('#teams [data-drag="ilinca"] b'));
    await over(page, column(page, 'fantani'));
    await page.mouse.up();
    await expect.poll(() => sent).toEqual([['ilinca']]);
    await take(page, page.locator('#teams [data-drag="mihai"] b'));
    await over(page, column(page, 'lunca'));
    await page.mouse.up();
    await expect.poll(() => sent).toEqual([['ilinca'], ['mihai']]);
    // By the button alone, with nobody in hand.
    await column(page, 'lunca').getByRole('button').click();
    await expect.poll(() => sent).toEqual([['ilinca'], ['mihai'], []]);
  });

  test('a row whose box is off is taken by nobody', async ({ page }) => {
    await open(page);
    await page.locator('#people [data-drag="sara"] input').evaluate((box: HTMLInputElement) => {
      box.disabled = true;
    });
    const { x, y } = await middle(grip(page, 'sara'));
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y, { steps: 4 });
    await expect(hand(page)).toHaveCount(0);
    await expect(boxes(page)).toHaveCount(3);
    await page.mouse.up();
  });

  test('near an edge the page scrolls, and stops when it is let go', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 500 });
    await open(page);
    await take(page, grip(page, 'carmen'));
    const before = await page.evaluate(() => scrollY);
    await page.mouse.move(600, 496, { steps: 4 });
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before + 100);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    const after = await page.evaluate(() => scrollY);
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => scrollY)).toBe(after);
  });

  test('a team pointed at or reached by the keyboard says what it would do with the ticked rows', async ({
    page,
  }) => {
    await open(page);
    await rail(page, 'podul').hover();
    await expect(note(rail(page, 'podul'))).toHaveText('Place 3 here, 9 of 8 then');
    await page.getByRole('heading', { level: 1 }).hover();
    await expect(note(rail(page, 'podul'))).toHaveText('Vera is here, as Carmen wishes');

    await rail(page, 'lunca').focus();
    await expect(note(rail(page, 'lunca'))).toHaveText('Place 3 here, 8 of 8 then');
    await page.keyboard.press('Tab');
    await expect(note(rail(page, 'lunca'))).toHaveText('Tomas Vereda leads');
  });

  test('a pen takes a row, and a finger, which scrolls, takes nobody', async ({ page }) => {
    await open(page);
    const at = await middle(grip(page, 'carmen'));
    /** Pressed on the handle and moved by it, as `pointerType` does it. */
    const drag = (pointerType: string): Promise<void> =>
      grip(page, 'carmen').evaluate(
        (handle, { x, y, kind }) => {
          // The browser holds no pointer it did not make itself.
          const row = handle.closest<HTMLElement>('[data-drag]');
          if (row !== null) row.setPointerCapture = () => undefined;
          for (const [type, by] of [
            ['pointerdown', 0],
            ['pointermove', 60],
          ] as const) {
            handle.dispatchEvent(
              new PointerEvent(type, {
                pointerType: kind,
                pointerId: 7,
                isPrimary: true,
                bubbles: true,
                clientX: x + by,
                clientY: y,
              }),
            );
          }
        },
        { ...at, kind: pointerType },
      );
    await drag('pen');
    await expect(hand(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(hand(page)).toHaveCount(0);
    await drag('touch');
    await expect(hand(page)).toHaveCount(0);
    await expect(boxes(page)).toHaveCount(3);
  });
});

test.describe('the search with things to do', () => {
  const search = (page: Page): Locator => page.getByRole('search', { name: en['search.title'] });

  test('opens with "/", and the arrows go from people to teams to what can be done', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
    await page.keyboard.press('/');
    await expect(search(page)).toBeVisible();
    await expect(search(page).getByRole('heading', { name: en['search.do'] })).toBeVisible();
    const call = search(page).getByRole('link', { name: 'Call Ruth Marsh' });
    await expect(call).toHaveAttribute('href', 'tel:+447700900200');
    await expect(search(page).getByRole('link', { name: /^(Call|Write to) Maria/ })).toHaveCount(0);
    await settled(page);
    expect(await a11yViolations(page)).toEqual([]);

    const lines = search(page).locator('[data-search-hit]');
    await expect(lines).toHaveCount(5);
    for (let line = 0; line < 5; line += 1) {
      await page.keyboard.press('ArrowDown');
      await expect(lines.nth(line)).toBeFocused();
    }
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#appearance$/);
    await page.keyboard.press('Escape');
    await expect(search(page)).toBeHidden();
  });
});

test.describe('the parts in large text', () => {
  for (const width of [390, 320]) {
    test(`stay in the window and break no name letter by letter at ${String(width)}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 640 });
      await open(page);
      await page.addStyleTag({ content: 'html { font-size: 200%; }' });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      // A name takes no more lines than it has words, on a row, a card, a team's column and a target.
      const broken = await page
        .locator('.parts-text :is(a, b), .parts-column .pk-team, .pk-target-name')
        .evaluateAll((names) =>
          names.flatMap((name) => {
            const words = name.textContent.trim();
            const range = document.createRange();
            range.selectNodeContents(name);
            const lines = new Set([...range.getClientRects()].map((line) => Math.round(line.top)));
            return lines.size > words.split(/\s+/).length ? [words] : [];
          }),
        );
      expect(broken).toEqual([]);
    });
  }
});

test.describe('the parts in the dark', () => {
  for (const width of [1440, 390]) {
    test(`keep their contrast at ${String(width)}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, { theme: 'dark', answer: () => PLACES });
      await settled(page);
      expect(await a11yViolations(page)).toEqual([]);
    });
  }
});
