/**
 * The browser script `src/client.ts` run on the markup `FormFields` draws (docs/slices/P1-11.md, decisions
 * 27 to 30), in the stand-in document of ./support/dom.ts. The page is the component's markup inside a
 * `<form>` with a submit button, as a page of a later slice holds it; the script is imported afresh for
 * each page, as a page load runs it.
 */
import { translate } from '@platform/i18n';
import { afterEach, describe, expect, test, vi } from 'vitest';

import FormFields from '../src/components/FormFields.astro';
import type { Definition } from '../src/definition.ts';
import { messageFor } from '../src/messages.ts';
import type { AnswerError } from '../src/validate.ts';
import {
  dispatch,
  documentOf,
  FakeEvent,
  FakeForm,
  FakeInput,
  FakeWindow,
  globalsOf,
  type FakeDocument,
  type FakeElement,
} from './support/dom.ts';
import { parseMarkup } from './support/markup.ts';
import { render } from './support/render.ts';
import {
  at,
  dateQuestion,
  definitionOf,
  optionKey,
  questionKey,
  shortText,
  singleChoice,
  text,
} from './support/store.ts';

const TEXT = questionKey(1);
const CHOICE = questionKey(2);
const DATE = questionKey(3);

function definition(): Definition {
  return definitionOf(
    shortText(1, { maxLength: 5, hint: text('Five letters at most') }),
    singleChoice(2, { required: true }),
    dateQuestion(3, { min: '2027-01-01', max: '2027-12-31' }),
  );
}

interface Page {
  document: FakeDocument;
  window: FakeWindow;
  form: FakeForm;
}

/** Draws `FormFields` in a form, builds the stand-in document from it and runs the script on it. */
async function load(
  props: { errors?: AnswerError[]; mode?: 'draft' | 'submit' } = {},
): Promise<Page> {
  const html = await render(FormFields, { definition: definition(), locale: 'en', ...props });
  const document = documentOf(
    parseMarkup(
      `<form method="post" action="/answers">${html}<button type="submit">Send</button></form>`,
    ),
  );
  const window = new FakeWindow();
  for (const [name, value] of Object.entries(globalsOf(document, window)))
    vi.stubGlobal(name, value);
  vi.resetModules();
  await import('../src/client.ts');
  const form = document.querySelector('form');
  if (!(form instanceof FakeForm)) throw new Error('The page has no form.');
  return { document, window, form };
}

function byId(page: Page, id: string): FakeElement {
  const found = page.document.querySelectorAll(`[id="${id}"]`);
  expect(found).toHaveLength(1);
  return at(found, 0);
}

function input(page: Page, id: string): FakeInput {
  const element = byId(page, id);
  if (!(element instanceof FakeInput)) throw new Error(`${id} is no input.`);
  return element;
}

function describedBy(element: FakeElement): string[] {
  return (element.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter((token) => token !== '');
}

/** Focus leaves the field for somewhere outside it. */
function leave(element: FakeElement): void {
  dispatch(element, new FakeEvent('focusout', { relatedTarget: null }));
}

const textId = `q-${TEXT}`;
const choiceId = `q-${CHOICE}`;
const dateId = `q-${DATE}`;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the browser script (decisions 27 to 30)', () => {
  test('sets novalidate on the form that holds the fields', async () => {
    const page = await load();
    expect(page.form.hasAttribute('novalidate')).toBe(true);
  });

  test('reads the payload from data-form-payload and checks a field when it is left', async () => {
    const page = await load();
    const field = input(page, textId);
    field.value = 'abcdefgh';
    leave(field);
    expect(byId(page, `${textId}-error`).textContent).toBe(
      messageFor(at(definition().questions, 0), { key: TEXT, code: 'too_long' }, 'en'),
    );
  });

  test('writes into the message element drawn from the start, and empties it when the field is right again', async () => {
    const page = await load();
    const field = input(page, textId);
    const message = byId(page, `${textId}-error`);
    expect(message.hasAttribute('data-field-error')).toBe(true);
    expect(message.getAttribute('aria-live')).toBe('polite');
    expect(message.textContent).toBe('');
    expect(describedBy(field)).toEqual([`${textId}-hint`]);

    field.value = 'abcdefgh';
    leave(field);
    expect(byId(page, `${textId}-error`)).toBe(message);
    expect(message.textContent).not.toBe('');
    expect(describedBy(field)).toEqual([`${textId}-hint`, `${textId}-error`]);
    expect(field.getAttribute('aria-invalid')).toBe('true');

    field.value = 'abc';
    leave(field);
    expect(byId(page, `${textId}-error`)).toBe(message);
    expect(message.parentNode).not.toBeNull();
    expect(message.textContent).toBe('');
    expect(message.childNodes).toHaveLength(0);
    expect(describedBy(field)).toEqual([`${textId}-hint`]);
    expect(field.hasAttribute('aria-invalid')).toBe(false);
  });

  test('gives a date outside its bounds the engine`s message under the field', async () => {
    const page = await load();
    const field = input(page, dateId);
    field.value = '2028-03-01';
    leave(field);
    const message = byId(page, `${dateId}-error`);
    expect(message.textContent).toBe(
      messageFor(at(definition().questions, 2), { key: DATE, code: 'out_of_range' }, 'en'),
    );
    expect(describedBy(field)).toContain(`${dateId}-error`);
  });

  test('a field left by a press is checked after the press, so that nothing moves under it', async () => {
    const page = await load();
    const field = input(page, textId);
    const message = byId(page, `${textId}-error`);
    field.value = 'abcdefgh';
    page.window.fire(new FakeEvent('mousedown'));
    leave(field);
    expect(message.textContent).toBe('');
    page.window.fire(new FakeEvent('mouseup'));
    expect(message.textContent).toBe('');
    await vi.waitFor(() => {
      expect(message.textContent).not.toBe('');
    });

    // The next field left without a press is checked at once.
    field.value = 'abc';
    leave(field);
    expect(message.textContent).toBe('');
  });

  test('a submit made by the press that left a field keeps its own messages', async () => {
    const page = await load();
    const field = input(page, `${choiceId}-${optionKey(1)}`);
    const message = byId(page, `${choiceId}-error`);
    page.window.fire(new FakeEvent('mousedown'));
    leave(field);
    page.window.fire(new FakeEvent('mouseup'));
    dispatch(page.form, new FakeEvent('submit'));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(message.textContent).toBe(translate('en', 'forms.error.required'));
  });

  test('on submit with an error, stops the submit, writes the message and moves focus to the field', async () => {
    const page = await load();
    const event = dispatch(page.form, new FakeEvent('submit'));
    expect(event.defaultPrevented).toBe(true);
    const message = byId(page, `${choiceId}-error`);
    expect(message.textContent).toBe(translate('en', 'forms.error.required'));
    const fieldset = message.closest('fieldset');
    expect(fieldset).not.toBeNull();
    if (fieldset === null) return;
    expect(describedBy(fieldset)).toContain(`${choiceId}-error`);
    expect(page.document.activeElement).toBe(input(page, `${choiceId}-${optionKey(1)}`));
  });

  test('on load, moves focus to the message above the fields when no field has an error', async () => {
    const page = await load({ errors: [{ key: '', code: 'unknown_question' }] });
    const above = page.document.querySelector('[data-form-error]');
    expect(above).not.toBeNull();
    expect(page.document.activeElement).toBe(above);
  });

  test('on load, moves focus to the first field with an error when there is one, before the message above', async () => {
    const page = await load({
      errors: [
        { key: '', code: 'unknown_question' },
        { key: DATE, code: 'out_of_range' },
      ],
    });
    expect(page.document.activeElement).toBe(input(page, dateId));
  });

  test('on load without errors, moves focus nowhere', async () => {
    const page = await load();
    expect(page.document.activeElement).toBeNull();
  });
});
