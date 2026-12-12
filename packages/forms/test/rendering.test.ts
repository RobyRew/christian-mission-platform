/**
 * The form components drawn through Astro's container API (docs/slices/P1-11.md, acceptance tests 26 to 32).
 * The markup is read with the small reader of test/support/markup.ts, so no assertion depends on the order
 * of a tag's attributes.
 */
import { translate, type MessageKey } from '@platform/i18n';
import { describe, expect, it } from 'vitest';

import AnswerList from '../src/components/AnswerList.astro';
import FormFields from '../src/components/FormFields.astro';
import QuestionField from '../src/components/QuestionField.astro';
import { type Definition, type Question } from '../src/definition.ts';
import { formatAnswer } from '../src/format.ts';
import { clientPayload, messageFor } from '../src/messages.ts';
import { type AnswerError } from '../src/validate.ts';
import {
  attribute,
  byId,
  elementsOf,
  findAll,
  findOne,
  hasAttribute,
  parseMarkup,
  textOf,
  tokens,
  wordsOf,
  type MarkupElement,
} from './support/markup.ts';
import { render } from './support/render.ts';

/** The English words of a message key. */
function word(key: string): string {
  return translate('en', key as MessageKey);
}

const KEY = 'qabcdefghij';
const NAME = `q.${KEY}`;
const ID = `q-${KEY}`;

const OPTION_A = 'oalpha00001';
const OPTION_B = 'obravo00002';
const OPTION_C = 'ocharl00003';
const OPTIONS = [
  { key: OPTION_A, label: { en: 'Alpha' } },
  { key: OPTION_B, label: { en: 'Bravo' } },
  { key: OPTION_C, label: { en: 'Charlie' } },
];

type QuestionType = Question['type'];

const SETTINGS: Record<QuestionType, Record<string, unknown>> = {
  short_text: { maxLength: 100 },
  long_text: { maxLength: 2000 },
  single_choice: { options: OPTIONS },
  multiple_choice: { options: OPTIONS },
  number: { integer: true },
  date: {},
  yes_no: {},
  rating: { scale: 5 },
  file: { kinds: ['image', 'pdf'] },
};

/** A question of this type, written as the stored form of a definition is. */
function question(type: QuestionType, extra: Record<string, unknown> = {}): Question {
  return {
    key: KEY,
    type,
    label: { en: 'Your answer' },
    required: false,
    class: 'C2',
    ...SETTINGS[type],
    ...extra,
  } as unknown as Question;
}

async function drawField(
  subject: Question,
  extra: Record<string, unknown> = {},
): Promise<MarkupElement> {
  return parseMarkup(
    await render(QuestionField, { question: subject, locale: 'en', name: NAME, ...extra }),
  );
}

function controls(root: MarkupElement): MarkupElement[] {
  return findAll(root, (element) => ['input', 'textarea', 'select'].includes(element.tag));
}

function inputsOfType(root: MarkupElement, type: string): MarkupElement[] {
  return findAll(root, (element) => element.tag === 'input' && attribute(element, 'type') === type);
}

function valuesOf(inputs: MarkupElement[]): (string | undefined)[] {
  return inputs.map((input) => attribute(input, 'value'));
}

/** The label element whose `for` names the control. */
function labelFor(root: MarkupElement, id: string): MarkupElement {
  return findOne(root, (element) => element.tag === 'label' && attribute(element, 'for') === id);
}

/** The one wrapper `FormFields` draws: the element with `data-form-fields`. */
function wrapperOf(root: MarkupElement): MarkupElement {
  return findOne(root, (element) => hasAttribute(element, 'data-form-fields'));
}

/** The JSON of the wrapper's attribute `data-form-payload`, parsed (decision 27). */
function payloadOf(root: MarkupElement): unknown {
  const json = attribute(wrapperOf(root), 'data-form-payload');
  expect(json).toBeDefined();
  return JSON.parse(json ?? '');
}

describe('QuestionField draws the input of each type', () => {
  it('draws a short text as a text input with maxlength, autocomplete off and a label for it', async () => {
    const root = await drawField(question('short_text', { maxLength: 80 }));
    const input = findOne(root, 'input');
    expect(attribute(input, 'type')).toBe('text');
    expect(attribute(input, 'name')).toBe(NAME);
    expect(attribute(input, 'id')).toBe(ID);
    expect(attribute(input, 'maxlength')).toBe('80');
    expect(attribute(input, 'autocomplete')).toBe('off');
    expect(wordsOf(labelFor(root, ID))).toContain('Your answer');
    expect(findAll(root, 'fieldset')).toHaveLength(0);
  });

  it('draws a long text as a textarea with maxlength, autocomplete off and a label for it', async () => {
    const root = await drawField(question('long_text', { maxLength: 640 }));
    const area = findOne(root, 'textarea');
    expect(attribute(area, 'name')).toBe(NAME);
    expect(attribute(area, 'id')).toBe(ID);
    expect(attribute(area, 'maxlength')).toBe('640');
    expect(attribute(area, 'autocomplete')).toBe('off');
    expect(wordsOf(labelFor(root, ID))).toContain('Your answer');
  });

  it.each([
    ['an integer from 0', { integer: true, min: 0 }, 'numeric'],
    ['an integer from 5', { integer: true, min: 5, max: 9 }, 'numeric'],
    ['a decimal from 0', { integer: false, min: 0 }, 'decimal'],
    ['a decimal from 0.5', { integer: false, min: 0.5, max: 3 }, 'decimal'],
    ['an integer from below 0', { integer: true, min: -1 }, undefined],
    ['a decimal from below 0', { integer: false, min: -0.5 }, undefined],
    ['an integer without a lower bound', { integer: true, max: 10 }, undefined],
    ['a decimal without a lower bound', { integer: false }, undefined],
    ['an integer with no bounds', {}, undefined],
  ] as const)(
    'draws a number (%s) as a text input with its input mode',
    async (_name, extra, mode) => {
      const root = await drawField(question('number', extra));
      const input = findOne(root, 'input');
      expect(attribute(input, 'type')).toBe('text');
      expect(attribute(input, 'inputmode')).toBe(mode);
      expect(attribute(input, 'autocomplete')).toBe('off');
      expect(attribute(input, 'name')).toBe(NAME);
      expect(wordsOf(labelFor(root, ID))).toContain('Your answer');
    },
  );

  it('draws a date as a date input with its bounds and autocomplete off', async () => {
    const root = await drawField(question('date', { min: '2026-01-02', max: '2026-12-30' }));
    const input = findOne(root, 'input');
    expect(attribute(input, 'type')).toBe('date');
    expect(attribute(input, 'min')).toBe('2026-01-02');
    expect(attribute(input, 'max')).toBe('2026-12-30');
    expect(attribute(input, 'autocomplete')).toBe('off');
    expect(attribute(input, 'name')).toBe(NAME);
    expect(wordsOf(labelFor(root, ID))).toContain('Your answer');
  });

  it('draws a date without bounds with neither min nor max', async () => {
    const input = findOne(await drawField(question('date')), 'input');
    expect(hasAttribute(input, 'min')).toBe(false);
    expect(hasAttribute(input, 'max')).toBe(false);
  });

  it('draws yes/no as two radios, yes and no, in a fieldset with a legend', async () => {
    const root = await drawField(question('yes_no'));
    const fieldset = findOne(root, 'fieldset');
    const radios = inputsOfType(fieldset, 'radio');
    expect(valuesOf(radios)).toEqual(['yes', 'no']);
    for (const radio of radios) expect(attribute(radio, 'name')).toBe(NAME);
    expect(wordsOf(findOne(fieldset, 'legend'))).toContain('Your answer');
    expect(textOf(fieldset)).toContain(word('forms.yes'));
    expect(textOf(fieldset)).toContain(word('forms.no'));
    expect(controls(root)).toHaveLength(2);
  });

  it('draws a rating as radios from 1 to its scale in a fieldset with a legend', async () => {
    const root = await drawField(question('rating', { scale: 7 }));
    const fieldset = findOne(root, 'fieldset');
    const radios = inputsOfType(fieldset, 'radio');
    expect(valuesOf(radios)).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    for (const radio of radios) expect(attribute(radio, 'name')).toBe(NAME);
    expect(wordsOf(findOne(fieldset, 'legend'))).toContain('Your answer');
    expect(controls(root)).toHaveLength(7);
  });

  it('draws a single choice as radios holding the option keys, labelled with the options', async () => {
    const root = await drawField(question('single_choice'));
    const fieldset = findOne(root, 'fieldset');
    const radios = inputsOfType(fieldset, 'radio');
    expect(valuesOf(radios)).toEqual([OPTION_A, OPTION_B, OPTION_C]);
    for (const radio of radios) expect(attribute(radio, 'name')).toBe(NAME);
    expect(wordsOf(findOne(fieldset, 'legend'))).toContain('Your answer');
    const shown = textOf(fieldset);
    for (const label of ['Alpha', 'Bravo', 'Charlie']) expect(shown).toContain(label);
    expect(controls(root)).toHaveLength(3);
  });

  it('draws a multiple choice as checkboxes holding the option keys, in a fieldset with a legend', async () => {
    const root = await drawField(question('multiple_choice'));
    const fieldset = findOne(root, 'fieldset');
    const boxes = inputsOfType(fieldset, 'checkbox');
    expect(valuesOf(boxes)).toEqual([OPTION_A, OPTION_B, OPTION_C]);
    for (const box of boxes) expect(attribute(box, 'name')).toBe(NAME);
    expect(wordsOf(findOne(fieldset, 'legend'))).toContain('Your answer');
    const shown = textOf(fieldset);
    for (const label of ['Alpha', 'Bravo', 'Charlie']) expect(shown).toContain(label);
    expect(inputsOfType(root, 'radio')).toHaveLength(0);
  });

  it('gives each radio and checkbox of a group a label that names it', async () => {
    for (const type of ['yes_no', 'rating', 'single_choice', 'multiple_choice'] as const) {
      const root = await drawField(question(type));
      const inputs = controls(root);
      for (const input of inputs) {
        const id = attribute(input, 'id');
        expect(id, `${type} input id`).toBeTruthy();
        expect(byId(root, id ?? '')).toBe(input);
        labelFor(root, id ?? '');
      }
      expect(new Set(inputs.map((input) => attribute(input, 'id'))).size).toBe(inputs.length);
    }
  });

  it('draws a file as a file input named <name>.file with accept from its kinds', async () => {
    const both = await drawField(question('file', { kinds: ['image', 'pdf'] }));
    const input = findOne(both, (element) => attribute(element, 'type') === 'file');
    expect(attribute(input, 'name')).toBe(`${NAME}.file`);
    const accept = (attribute(input, 'accept') ?? '').split(',').map((part) => part.trim());
    expect(accept.sort()).toEqual(['application/pdf', 'image/*']);

    const imageOnly = await drawField(question('file', { kinds: ['image'] }));
    const imageInput = findOne(imageOnly, (element) => attribute(element, 'type') === 'file');
    expect(attribute(imageInput, 'accept')).toBe('image/*');

    const pdfOnly = await drawField(question('file', { kinds: ['pdf'] }));
    const pdfInput = findOne(pdfOnly, (element) => attribute(element, 'type') === 'file');
    expect(attribute(pdfInput, 'accept')).toBe('application/pdf');
  });

  it('gives the file input a label that names it', async () => {
    const root = await drawField(question('file'));
    const input = findOne(root, (element) => attribute(element, 'type') === 'file');
    const id = attribute(input, 'id');
    expect(id).toBeTruthy();
    expect(wordsOf(labelFor(root, id ?? ''))).toContain('Your answer');
  });

  it('turns each dot of the name into a dash for the id', async () => {
    const root = parseMarkup(
      await render(QuestionField, {
        question: question('short_text'),
        locale: 'en',
        name: 'extra.part.one',
      }),
    );
    expect(attribute(findOne(root, 'input'), 'id')).toBe('extra-part-one');
    expect(attribute(findOne(root, 'input'), 'name')).toBe('extra.part.one');
  });

  it('never draws the required attribute on any input, required question or not', async () => {
    const types = Object.keys(SETTINGS) as QuestionType[];
    for (const type of types) {
      for (const required of [true, false]) {
        const root = await drawField(question(type, { required }));
        const found = controls(root);
        expect(found.length, type).toBeGreaterThan(0);
        for (const input of found) {
          expect(hasAttribute(input, 'required'), `${type} required=${String(required)}`).toBe(
            false,
          );
        }
      }
    }
  });

  it('draws no form element and no button', async () => {
    for (const type of Object.keys(SETTINGS) as QuestionType[]) {
      const root = await drawField(question(type));
      expect(findAll(root, 'form')).toHaveLength(0);
      expect(findAll(root, 'button')).toHaveLength(0);
    }
  });
});

describe('QuestionField says whether a question is required', () => {
  it('says forms.required in the label of a required question and not forms.optional', async () => {
    const root = await drawField(question('short_text', { required: true }));
    const label = wordsOf(labelFor(root, ID));
    expect(label).toContain(word('forms.required'));
    expect(label).not.toContain(word('forms.optional'));
  });

  it('says forms.optional in the label of an optional question and not forms.required', async () => {
    const root = await drawField(question('short_text', { required: false }));
    const label = wordsOf(labelFor(root, ID));
    expect(label).toContain(word('forms.optional'));
    expect(label).not.toContain(word('forms.required'));
  });

  it.each(['short_text', 'long_text', 'number', 'date'] as const)(
    'carries aria-required="true" on the %s input of a required question only',
    async (type) => {
      const required = findOne(await drawField(question(type, { required: true })), (element) =>
        ['input', 'textarea'].includes(element.tag),
      );
      expect(attribute(required, 'aria-required')).toBe('true');
      const optional = findOne(await drawField(question(type, { required: false })), (element) =>
        ['input', 'textarea'].includes(element.tag),
      );
      expect(attribute(optional, 'aria-required')).not.toBe('true');
    },
  );

  it.each(['yes_no', 'rating', 'single_choice', 'multiple_choice'] as const)(
    'says forms.required or forms.optional in the legend of a %s group',
    async (type) => {
      const required = findOne(await drawField(question(type, { required: true })), 'legend');
      expect(wordsOf(required)).toContain(word('forms.required'));
      const optional = findOne(await drawField(question(type, { required: false })), 'legend');
      expect(wordsOf(optional)).toContain(word('forms.optional'));
    },
  );
});

describe('QuestionField draws a hint and an error', () => {
  const ERRORS: Record<QuestionType, AnswerError['code']> = {
    short_text: 'too_long',
    long_text: 'too_long',
    single_choice: 'unknown_option',
    multiple_choice: 'too_few',
    number: 'not_a_number',
    date: 'not_a_date',
    yes_no: 'wrong_type',
    rating: 'out_of_range',
    file: 'not_a_file',
  };
  const SINGLE_INPUT: QuestionType[] = ['short_text', 'long_text', 'number', 'date'];
  const GROUPS: QuestionType[] = ['yes_no', 'rating', 'single_choice', 'multiple_choice'];

  function withHint(type: QuestionType): Question {
    return question(type, {
      hint: { en: 'A line of help' },
      ...(type === 'multiple_choice' ? { minSelected: 2 } : {}),
    });
  }

  it.each(SINGLE_INPUT)(
    'draws the %s message under the input, with aria-invalid and aria-describedby naming hint and message',
    async (type) => {
      const subject = withHint(type);
      const error: AnswerError = { key: KEY, code: ERRORS[type] };
      const root = await drawField(subject, { error });
      const input = findOne(root, (element) => ['input', 'textarea'].includes(element.tag));
      expect(attribute(input, 'aria-invalid')).toBe('true');
      const message = byId(root, `${ID}-error`);
      const hint = byId(root, `${ID}-hint`);
      expect(message).not.toBeNull();
      expect(hint).not.toBeNull();
      expect(wordsOf(message ?? input)).toBe(messageFor(subject, error, 'en'));
      expect(wordsOf(hint ?? input)).toContain('A line of help');
      expect(tokens(input, 'aria-describedby')).toEqual(
        expect.arrayContaining([`${ID}-hint`, `${ID}-error`]),
      );
      const order = elementsOf(root);
      expect(order.indexOf(message ?? input)).toBeGreaterThan(order.indexOf(input));
    },
  );

  it.each(GROUPS)(
    'draws the %s message under the group, aria-invalid on each input and aria-describedby on the fieldset',
    async (type) => {
      const subject = withHint(type);
      const error: AnswerError = { key: KEY, code: ERRORS[type] };
      const root = await drawField(subject, { error });
      const fieldset = findOne(root, 'fieldset');
      const message = byId(root, `${ID}-error`);
      const hint = byId(root, `${ID}-hint`);
      expect(message).not.toBeNull();
      expect(hint).not.toBeNull();
      expect(wordsOf(message ?? fieldset)).toBe(messageFor(subject, error, 'en'));
      expect(tokens(fieldset, 'aria-describedby')).toEqual(
        expect.arrayContaining([`${ID}-hint`, `${ID}-error`]),
      );
      const inputs = controls(root);
      expect(inputs.length).toBeGreaterThan(1);
      for (const input of inputs) expect(attribute(input, 'aria-invalid')).toBe('true');
      const order = elementsOf(root);
      expect(order.indexOf(message ?? fieldset)).toBeGreaterThan(order.indexOf(fieldset));
    },
  );

  /** The message element of the field: there from the start, with `aria-live="polite"` (decision 28). */
  function messageElement(root: MarkupElement): MarkupElement {
    const message = findOne(root, (element) => hasAttribute(element, 'data-field-error'));
    expect(message.tag).toBe('p');
    expect(attribute(message, 'id')).toBe(`${ID}-error`);
    expect(attribute(message, 'aria-live')).toBe('polite');
    return message;
  }

  it('names only the hint in aria-describedby and sets no aria-invalid when there is no error', async () => {
    const single = await drawField(withHint('short_text'));
    const input = findOne(single, 'input');
    expect(tokens(input, 'aria-describedby')).toContain(`${ID}-hint`);
    expect(tokens(input, 'aria-describedby')).not.toContain(`${ID}-error`);
    expect(attribute(input, 'aria-invalid')).not.toBe('true');
    expect(messageElement(single).children).toHaveLength(0);

    const group = await drawField(withHint('single_choice'));
    expect(tokens(findOne(group, 'fieldset'), 'aria-describedby')).toContain(`${ID}-hint`);
    expect(tokens(findOne(group, 'fieldset'), 'aria-describedby')).not.toContain(`${ID}-error`);
    expect(messageElement(group).children).toHaveLength(0);
    for (const radio of controls(group)) expect(attribute(radio, 'aria-invalid')).not.toBe('true');
  });

  it.each([...SINGLE_INPUT, ...GROUPS, 'file' as const])(
    'draws the empty message element of a %s without an error, hidden and named by no aria-describedby',
    async (type) => {
      for (const subject of [question(type), withHint(type)]) {
        const root = await drawField(subject);
        const message = messageElement(root);
        expect(message.children).toHaveLength(0);
        expect((attribute(message, 'class') ?? '').split(/\s+/)).toContain('empty:hidden');
        for (const element of elementsOf(root)) {
          expect(tokens(element, 'aria-describedby')).not.toContain(`${ID}-error`);
        }
      }
    },
  );

  it.each([...SINGLE_INPUT, ...GROUPS])(
    'draws the message of a %s with an error in the same live element',
    async (type) => {
      const subject = withHint(type);
      const error: AnswerError = { key: KEY, code: ERRORS[type] };
      const root = await drawField(subject, { error });
      expect(wordsOf(messageElement(root))).toBe(messageFor(subject, error, 'en'));
    },
  );

  it('names the error in aria-describedby when the question has no hint', async () => {
    const subject = question('short_text');
    const error: AnswerError = { key: KEY, code: 'too_long' };
    const root = await drawField(subject, { error });
    const input = findOne(root, 'input');
    expect(byId(root, `${ID}-hint`)).toBeNull();
    expect(tokens(input, 'aria-describedby')).toContain(`${ID}-error`);
    expect(tokens(input, 'aria-describedby')).not.toContain(`${ID}-hint`);
  });

  it('draws the message of the error given, not one of another code', async () => {
    const subject = question('short_text');
    const first = await drawField(subject, { error: { key: KEY, code: 'too_long' } });
    const second = await drawField(subject, { error: { key: KEY, code: 'markup' } });
    expect(wordsOf(byId(first, `${ID}-error`) ?? first)).toBe(
      messageFor(subject, { key: KEY, code: 'too_long' }, 'en'),
    );
    expect(wordsOf(byId(second, `${ID}-error`) ?? second)).toBe(
      messageFor(subject, { key: KEY, code: 'markup' }, 'en'),
    );
    expect(wordsOf(byId(first, `${ID}-error`) ?? first)).not.toBe(
      wordsOf(byId(second, `${ID}-error`) ?? second),
    );
  });
});

describe('QuestionField draws a value back', () => {
  it('draws a short text in the value attribute', async () => {
    const input = findOne(
      await drawField(question('short_text'), { value: 'Hello there' }),
      'input',
    );
    expect(attribute(input, 'value')).toBe('Hello there');
  });

  it('draws a short text that holds quotes and an ampersand as the same text', async () => {
    const value = `She said "yes" & 'no'`;
    const input = findOne(await drawField(question('short_text'), { value }), 'input');
    expect(attribute(input, 'value')).toBe(value);
  });

  it('draws a long text as the content of the textarea', async () => {
    const value = 'First line\nSecond line & more';
    const area = findOne(await drawField(question('long_text'), { value }), 'textarea');
    expect(textOf(area)).toBe(value);
  });

  it('draws a number given as a number and a number given as typed', async () => {
    const asNumber = findOne(await drawField(question('number'), { value: 7 }), 'input');
    expect(attribute(asNumber, 'value')).toBe('7');
    const asText = findOne(
      await drawField(question('number', { integer: false }), { value: '2,5' }),
      'input',
    );
    expect(attribute(asText, 'value')).toBe('2,5');
  });

  it('draws a date in the value attribute', async () => {
    const input = findOne(await drawField(question('date'), { value: '2026-03-04' }), 'input');
    expect(attribute(input, 'value')).toBe('2026-03-04');
  });

  it('draws a text input with no value when there is none', async () => {
    const input = findOne(await drawField(question('short_text')), 'input');
    expect(attribute(input, 'value') ?? '').toBe('');
  });

  it('checks the yes radio for true, the no radio for false and neither for no answer', async () => {
    const checked = async (value: unknown): Promise<(string | undefined)[]> => {
      const root = await drawField(question('yes_no'), value === undefined ? {} : { value });
      return valuesOf(controls(root).filter((input) => hasAttribute(input, 'checked')));
    };
    expect(await checked(true)).toEqual(['yes']);
    expect(await checked(false)).toEqual(['no']);
    expect(await checked(undefined)).toEqual([]);
  });

  it('checks the rating radio of the value, given as a number or as typed', async () => {
    const checked = async (value: unknown): Promise<(string | undefined)[]> => {
      const root = await drawField(question('rating'), { value });
      return valuesOf(controls(root).filter((input) => hasAttribute(input, 'checked')));
    };
    expect(await checked(3)).toEqual(['3']);
    expect(await checked('4')).toEqual(['4']);
  });

  it('checks the radio of the chosen option of a single choice', async () => {
    const root = await drawField(question('single_choice'), { value: OPTION_B });
    const checked = controls(root).filter((input) => hasAttribute(input, 'checked'));
    expect(valuesOf(checked)).toEqual([OPTION_B]);
    expect(valuesOf(controls(root))).toEqual([OPTION_A, OPTION_B, OPTION_C]);
  });

  it('checks the checkboxes of the chosen options of a multiple choice and no other', async () => {
    const root = await drawField(question('multiple_choice'), { value: [OPTION_A, OPTION_C] });
    const checked = controls(root).filter((input) => hasAttribute(input, 'checked'));
    expect(valuesOf(checked)).toEqual([OPTION_A, OPTION_C]);
    const none = await drawField(question('multiple_choice'), { value: [] });
    expect(controls(none).filter((input) => hasAttribute(input, 'checked'))).toHaveLength(0);
  });

  it("draws a file's id in a hidden input named like the question, beside the file input", async () => {
    const id = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
    const root = await drawField(question('file'), { value: id });
    const hidden = findOne(root, (element) => attribute(element, 'type') === 'hidden');
    expect(attribute(hidden, 'name')).toBe(NAME);
    expect(attribute(hidden, 'value')).toBe(id);
    const file = findOne(root, (element) => attribute(element, 'type') === 'file');
    expect(attribute(file, 'name')).toBe(`${NAME}.file`);
    expect(textOf(root)).toContain(word('forms.fileAttached'));
  });

  it('draws no hidden input for a file question with no answer', async () => {
    const root = await drawField(question('file'));
    expect(inputsOfType(root, 'hidden')).toHaveLength(0);
    expect(textOf(root)).not.toContain(word('forms.fileAttached'));
  });
});

const HOSTILE = ['<script>alert(1)</script>', '<img src=x onerror=alert(1)>'];

/**
 * The markup with each quoted attribute value emptied and the content of each script element left out.
 * Astro writes `"` inside an attribute value as an entity and leaves `<` as it is: in a quoted value `<` is
 * text, so a hostile value there begins no element. What remains is where a tag could begin.
 */
function outsideValues(html: string): string {
  return html
    .replace(/<script\b([^>]*)>[\s\S]*?<\/script>/gi, '<script$1></script>')
    .replace(/="[^"]*"/g, '=""');
}

/** Nothing of the hostile text became an element or an attribute of the markup. */
function expectOnlyText(html: string, root: MarkupElement, allowedScripts = 0): void {
  const outside = outsideValues(html);
  expect(outside).not.toContain('<img');
  expect(outside).not.toMatch(/<script\s*>/i);
  expect(findAll(root, 'img')).toHaveLength(0);
  expect(findAll(root, 'script')).toHaveLength(allowedScripts);
  for (const element of elementsOf(root)) {
    for (const name of element.attributes.keys()) expect(name).not.toMatch(/^on/);
  }
}

describe('QuestionField takes the focus of a refused page (docs/slices/P1-12.md, ruling 79)', () => {
  const focused = (root: MarkupElement): MarkupElement[] =>
    elementsOf(root).filter((element) => hasAttribute(element, 'autofocus'));

  it.each(Object.keys(SETTINGS) as QuestionType[])(
    'on one control of a question of type %s, the first of a group',
    async (type) => {
      const root = await drawField(question(type), { focus: true });
      const [control, ...others] = focused(root);
      expect(others).toEqual([]);
      const shown = elementsOf(root).filter(
        (element) =>
          ['input', 'textarea', 'select'].includes(element.tag) &&
          attribute(element, 'type') !== 'hidden',
      );
      expect(control).toBe(shown[0]);
    },
  );

  it.each(Object.keys(SETTINGS) as QuestionType[])(
    'and nowhere in a question of type %s without it',
    async (type) => {
      for (const extra of [{}, { focus: false }]) {
        expect(focused(await drawField(question(type), extra))).toEqual([]);
      }
    },
  );
});

describe('Text that holds markup is drawn as text', () => {
  const hostileLabel = (text: string) => ({ en: text });

  it.each(HOSTILE)(
    'draws %s in a label, a hint and an option of QuestionField as text',
    async (text) => {
      for (const type of ['short_text', 'single_choice', 'multiple_choice', 'yes_no'] as const) {
        const subject = question(type, {
          label: hostileLabel(text),
          hint: hostileLabel(text),
          options: [
            { key: OPTION_A, label: hostileLabel(text) },
            { key: OPTION_B, label: { en: 'Bravo' } },
          ],
        });
        const html = await render(QuestionField, { question: subject, locale: 'en', name: NAME });
        const root = parseMarkup(html);
        expectOnlyText(html, root);
        expect(textOf(root)).toContain(text);
      }
    },
  );

  it.each(HOSTILE)('draws %s as the value of a text, long text, date and number', async (text) => {
    for (const type of ['short_text', 'long_text', 'date', 'number'] as const) {
      const html = await render(QuestionField, {
        question: question(type),
        locale: 'en',
        name: NAME,
        value: text,
      });
      const root = parseMarkup(html);
      expectOnlyText(html, root);
      const control = findOne(root, (element) => ['input', 'textarea'].includes(element.tag));
      expect(type === 'long_text' ? textOf(control) : attribute(control, 'value')).toBe(text);
    }
  });

  it('keeps a value that closes the attribute inside the attribute', async () => {
    const value = '"><img src=x onerror=alert(1)>';
    const html = await render(QuestionField, {
      question: question('short_text'),
      locale: 'en',
      name: NAME,
      value,
    });
    const root = parseMarkup(html);
    expectOnlyText(html, root);
    expect(attribute(findOne(root, 'input'), 'value')).toBe(value);
  });

  it.each(HOSTILE)('draws %s in an option key and a file id as text', async (text) => {
    const choice = await render(QuestionField, {
      question: question('single_choice', {
        options: [
          { key: text, label: { en: 'Alpha' } },
          { key: OPTION_B, label: { en: 'Bravo' } },
        ],
      }),
      locale: 'en',
      name: NAME,
      value: text,
    });
    expectOnlyText(choice, parseMarkup(choice));
    const file = await render(QuestionField, {
      question: question('file'),
      locale: 'en',
      name: NAME,
      value: text,
    });
    expectOnlyText(file, parseMarkup(file));
  });

  it.each(HOSTILE)(
    'draws %s of a definition in FormFields as text, and keeps it in its payload attribute',
    async (text) => {
      const definition = {
        questions: [
          question('short_text', { label: { en: text }, hint: { en: text } }),
          {
            ...question('single_choice', {
              options: [
                { key: OPTION_A, label: { en: text } },
                { key: OPTION_B, label: { en: 'Bravo' } },
              ],
            }),
            key: 'qbbbbbbbbbb',
          },
        ],
      };
      const html = await render(FormFields, {
        definition,
        locale: 'en',
        values: { [KEY]: text },
        errors: [],
      });
      const root = parseMarkup(html);
      expectOnlyText(html, root);
      expect(textOf(root)).toContain(text);
      expect(payloadOf(root)).toEqual(
        JSON.parse(JSON.stringify(clientPayload(definition, 'en', 'submit'))),
      );
    },
  );

  it.each(HOSTILE)(
    'draws %s of a definition and its answers in AnswerList as text',
    async (text) => {
      const definition = {
        questions: [
          question('short_text', { label: { en: text } }),
          {
            ...question('single_choice', {
              options: [
                { key: OPTION_A, label: { en: text } },
                { key: OPTION_B, label: { en: 'Bravo' } },
              ],
            }),
            key: 'qbbbbbbbbbb',
            label: { en: 'Pick one' },
          },
          {
            ...question('long_text'),
            key: 'qcccccccccc',
            label: { en: 'Tell us' },
          },
        ],
      };
      const answers = { [KEY]: text, qbbbbbbbbbb: OPTION_A, qcccccccccc: text };
      const html = await render(AnswerList, { definition, answers, locale: 'en' });
      const root = parseMarkup(html);
      expectOnlyText(html, root);
      const shown = textOf(root);
      expect(shown).toContain(text);
      const terms = findAll(root, 'dt').map((term) => wordsOf(term));
      expect(terms).toEqual([text, 'Pick one', 'Tell us']);
      const details = findAll(root, 'dd').map((detail) => wordsOf(detail));
      expect(details).toEqual([text, text, text]);
    },
  );
});

describe('FormFields', () => {
  const KEYS = ['qaaaaaaaaaa', 'qbbbbbbbbbb', 'qcccccccccc', 'qdddddddddd'];

  function definitionOf(labels: string[] = ['One', 'Two', 'Three', 'Four']): Definition {
    return {
      questions: [
        question('short_text', { key: KEYS[0], label: { en: labels[0] } }),
        question('single_choice', { key: KEYS[1], label: { en: labels[1] } }),
        question('long_text', { key: KEYS[2], label: { en: labels[2] }, required: true }),
        question('multiple_choice', {
          key: KEYS[3],
          label: { en: labels[3], ro: 'Patru' },
          minSelected: 1,
        }),
      ],
    };
  }

  async function drawFields(props: Record<string, unknown> = {}): Promise<{
    html: string;
    root: MarkupElement;
  }> {
    const html = await render(FormFields, { definition: definitionOf(), locale: 'en', ...props });
    return { html, root: parseMarkup(html) };
  }

  /** The names of the question controls, once each, in document order. */
  function namesOf(root: MarkupElement): string[] {
    const names: string[] = [];
    for (const control of controls(root)) {
      const name = attribute(control, 'name');
      if (name !== undefined && !names.includes(name)) names.push(name);
    }
    return names;
  }

  it('draws every question in order, named with the default prefix', async () => {
    const { root } = await drawFields();
    expect(namesOf(root)).toEqual(KEYS.map((key) => `q.${key}`));
    const text = textOf(root);
    const positions = ['One', 'Two', 'Three', 'Four'].map((label) => text.indexOf(label));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('names the questions with the prefix given', async () => {
    const { root } = await drawFields({ prefix: 'extra.' });
    expect(namesOf(root)).toEqual(KEYS.map((key) => `extra.${key}`));
  });

  it('draws no form element and no button', async () => {
    const { root } = await drawFields();
    expect(findAll(root, 'form')).toHaveLength(0);
    expect(findAll(root, 'button')).toHaveLength(0);
    for (const input of findAll(root, 'input')) {
      expect(['submit', 'button', 'image', 'reset']).not.toContain(attribute(input, 'type'));
    }
  });

  it('draws the payload in the wrapper`s data-form-payload, parsing back to clientPayload, and no script', async () => {
    const { html, root } = await drawFields();
    const wrapper = wrapperOf(root);
    expect(wrapper.parent?.tag).toBe('#root');
    const expected = clientPayload(definitionOf(), 'en', 'submit');
    expect(payloadOf(root)).toEqual(JSON.parse(JSON.stringify(expected)));
    expect(findAll(root, 'script')).toHaveLength(0);
    expect(html).not.toMatch(/<script/i);
    expect(findAll(root, (element) => hasAttribute(element, 'data-form-definition'))).toHaveLength(
      0,
    );
  });

  it('draws the payload of the mode given', async () => {
    const { root } = await drawFields({ mode: 'draft' });
    const expected = clientPayload(definitionOf(), 'en', 'draft');
    expect(payloadOf(root)).toEqual(JSON.parse(JSON.stringify(expected)));
  });

  it('draws the payload with the messages of the page language', async () => {
    const html = await render(FormFields, { definition: definitionOf(), locale: 'es' });
    const expected = clientPayload(definitionOf(), 'es', 'submit');
    expect(payloadOf(parseMarkup(html))).toEqual(JSON.parse(JSON.stringify(expected)));
  });

  it.each(['"><script>alert(1)</script>', '</div><img src=x onerror=alert(1)>', "'><b>x</b>"])(
    'keeps a label holding %s inside the payload attribute',
    async (hostile) => {
      const definition = definitionOf(['One', hostile, 'Three', 'Four']);
      const html = await render(FormFields, { definition, locale: 'en' });
      const root = parseMarkup(html);
      expectOnlyText(html, root);
      expect(findAll(root, 'b')).toHaveLength(0);
      // The wrapper holds every question: no label ended the attribute or the wrapper early.
      const wrapper = wrapperOf(root);
      expect(findAll(wrapper, (element) => hasAttribute(element, 'data-field'))).toHaveLength(4);
      expect(payloadOf(root)).toEqual(
        JSON.parse(JSON.stringify(clientPayload(definition, 'en', 'submit'))),
      );
      expect(namesOf(root)).toEqual(KEYS.map((key) => `q.${key}`));
      expect(textOf(root)).toContain(hostile);
      // The attribute's value, as written, holds no character that could end it or open a tag.
      const written = /data-form-payload="([^"]*)"/.exec(html)?.[1];
      expect(written).toBeDefined();
      expect(written).not.toContain('<');
    },
  );

  it('draws the values given back, by question key', async () => {
    const { root } = await drawFields({
      values: { [KEYS[0] ?? '']: 'Typed here', [KEYS[1] ?? '']: OPTION_C },
    });
    const text = findOne(root, (element) => attribute(element, 'name') === `q.${KEYS[0]}`);
    expect(attribute(text, 'value')).toBe('Typed here');
    const checked = controls(root).filter((input) => hasAttribute(input, 'checked'));
    expect(valuesOf(checked)).toEqual([OPTION_C]);
  });

  it('marks the wrapper and draws the errors given only when there are errors', async () => {
    const withErrors = await drawFields({ errors: [{ key: KEYS[0], code: 'too_long' }] });
    const marked = findAll(withErrors.root, (element) => hasAttribute(element, 'data-has-errors'));
    expect(marked).toHaveLength(1);
    const field = findOne(
      withErrors.root,
      (element) => attribute(element, 'name') === `q.${KEYS[0]}`,
    );
    expect(attribute(field, 'aria-invalid')).toBe('true');

    for (const errors of [undefined, []]) {
      const clean = await drawFields(errors === undefined ? {} : { errors });
      expect(
        findAll(clean.root, (element) => hasAttribute(element, 'data-has-errors')),
      ).toHaveLength(0);
    }
  });

  it('draws a definition with no questions with a payload and no controls', async () => {
    const html = await render(FormFields, { definition: { questions: [] }, locale: 'en' });
    const root = parseMarkup(html);
    expect(controls(root)).toHaveLength(0);
    expect(payloadOf(root)).toEqual(
      JSON.parse(JSON.stringify(clientPayload({ questions: [] }, 'en', 'submit'))),
    );
  });

  /** The paragraphs drawn for an error that belongs to no question. */
  function formErrors(root: MarkupElement): MarkupElement[] {
    return findAll(root, (element) => hasAttribute(element, 'data-form-error'));
  }

  it.each(['unknown_question', 'wrong_type'] as const)(
    'draws an error of code %s under the key "" first, as an alert paragraph that can take focus',
    async (code) => {
      for (const locale of ['en', 'ro', 'es'] as const) {
        const html = await render(FormFields, {
          definition: definitionOf(),
          locale,
          errors: [
            { key: KEYS[2], code: 'required' },
            { key: '', code },
          ],
        });
        const root = parseMarkup(html);
        const [error, ...more] = formErrors(root);
        expect(more).toHaveLength(0);
        expect(error).toBeDefined();
        if (error === undefined) return;
        expect(error.tag).toBe('p');
        expect(attribute(error, 'role')).toBe('alert');
        expect(attribute(error, 'tabindex')).toBe('-1');
        expect(wordsOf(error)).toBe(translate(locale, `forms.error.${code}`));
        const wrapper = wrapperOf(root);
        expect(error.parent).toBe(wrapper);
        const order = elementsOf(root);
        for (const field of findAll(root, (element) => hasAttribute(element, 'data-field'))) {
          expect(order.indexOf(error)).toBeLessThan(order.indexOf(field));
        }
        expect(hasAttribute(wrapper, 'data-has-errors')).toBe(true);
      }
    },
  );

  it('draws the error under the key "" alone, with no field marked invalid', async () => {
    const { root } = await drawFields({ errors: [{ key: '', code: 'unknown_question' }] });
    expect(formErrors(root)).toHaveLength(1);
    expect(hasAttribute(wrapperOf(root), 'data-has-errors')).toBe(true);
    for (const control of controls(root))
      expect(attribute(control, 'aria-invalid')).not.toBe('true');
  });

  it('draws one paragraph for several errors under the key ""', async () => {
    const { root } = await drawFields({
      errors: [
        { key: '', code: 'unknown_question' },
        { key: '', code: 'wrong_type' },
      ],
    });
    const errors = formErrors(root);
    expect(errors).toHaveLength(1);
    expect(wordsOf(errors[0] ?? root)).toBe(word('forms.error.unknown_question'));
  });

  it('draws no such paragraph without an error under the key ""', async () => {
    for (const errors of [undefined, [], [{ key: KEYS[0], code: 'too_long' }]]) {
      const { root } = await drawFields(errors === undefined ? {} : { errors });
      expect(formErrors(root)).toHaveLength(0);
      expect(findAll(root, (element) => attribute(element, 'role') === 'alert')).toHaveLength(0);
    }
  });
});

describe('FormFields gives the focus to one place (docs/slices/P1-12.md, ruling 79)', () => {
  const other = 'qzyxwvutsrq';
  const definition: Definition = {
    questions: [question('short_text'), question('yes_no', { key: other })],
  };
  const draw = async (props: Record<string, unknown>): Promise<MarkupElement[]> =>
    elementsOf(
      parseMarkup(await render(FormFields, { definition, locale: 'en', ...props })),
    ).filter((element) => hasAttribute(element, 'autofocus'));

  it('the question named, and no other', async () => {
    const found = await draw({ focus: other });
    expect(found.map((element) => attribute(element, 'id'))).toEqual([`q-${other}-yes`]);
  });

  it("the form's own fault for the empty name, when there is one", async () => {
    const errors = [{ key: '', code: 'wrong_type' }];
    const found = await draw({ focus: '', errors });
    expect(found.map((element) => hasAttribute(element, 'data-form-error'))).toEqual([true]);
    expect(await draw({ focus: '' })).toEqual([]);
  });

  it('nothing without it, faults or none', async () => {
    expect(await draw({})).toEqual([]);
    expect(await draw({ errors: [{ key: KEY, code: 'required' }] })).toEqual([]);
  });
});

describe('AnswerList', () => {
  const DEFINITION = {
    questions: [
      question('short_text', { key: 'qaaaaaaaaaa', label: { en: 'Your name' } }),
      question('long_text', { key: 'qbbbbbbbbbb', label: { en: 'Why you' } }),
      question('number', { key: 'qcccccccccc', label: { en: 'Age' } }),
      question('date', { key: 'qdddddddddd', label: { en: 'Arrival' } }),
      question('yes_no', { key: 'qeeeeeeeeee', label: { en: 'Vegetarian' } }),
      question('rating', { key: 'qffffffffff', label: { en: 'Mood' } }),
      question('single_choice', { key: 'qgggggggggg', label: { en: 'Pick one' } }),
      question('multiple_choice', { key: 'qhhhhhhhhhh', label: { en: 'Pick some' } }),
      question('file', { key: 'qiiiiiiiiii', label: { en: 'Photo' } }),
      question('number', { key: 'qjjjjjjjjjj', label: { en: 'Shoe size' } }),
    ],
  };

  /** Not in the definition's order, on purpose. */
  const ANSWERS = {
    qiiiiiiiiii: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
    qhhhhhhhhhh: [OPTION_C, OPTION_A],
    qgggggggggg: OPTION_B,
    qffffffffff: 4,
    qeeeeeeeeee: false,
    qdddddddddd: '2026-03-04',
    qcccccccccc: 0,
    qaaaaaaaaaa: 'Example',
  };

  it('draws every question in the definition’s order, an answered one through formatAnswer', async () => {
    const html = await render(AnswerList, {
      definition: DEFINITION,
      answers: ANSWERS,
      locale: 'en',
    });
    const root = parseMarkup(html);
    expect(findAll(root, 'dl')).toHaveLength(1);
    const terms = findAll(root, 'dt').map((term) => wordsOf(term));
    expect(terms).toEqual(DEFINITION.questions.map((item) => item.label.en));
    const details = findAll(root, 'dd').map((detail) => wordsOf(detail));
    const expected = DEFINITION.questions.map((item) => {
      const answer = (ANSWERS as Record<string, unknown>)[item.key];
      if (answer === undefined) return word('forms.notAnswered');
      return formatAnswer(item, answer as Parameters<typeof formatAnswer>[1], 'en');
    });
    expect(details).toEqual(expected);
  });

  it('draws an unanswered question as forms.notAnswered', async () => {
    const html = await render(AnswerList, {
      definition: DEFINITION,
      answers: ANSWERS,
      locale: 'en',
    });
    const details = findAll(parseMarkup(html), 'dd').map((detail) => wordsOf(detail));
    expect(details.at(1)).toBe(word('forms.notAnswered'));
    expect(details.at(-1)).toBe(word('forms.notAnswered'));
  });

  it('draws an answer of false and an answer of 0 as answers, not as unanswered', async () => {
    const html = await render(AnswerList, {
      definition: DEFINITION,
      answers: ANSWERS,
      locale: 'en',
    });
    const details = findAll(parseMarkup(html), 'dd').map((detail) => wordsOf(detail));
    expect(details.at(4)).toBe(word('forms.no'));
    expect(details.at(2)).not.toBe(word('forms.notAnswered'));
    const age = DEFINITION.questions.find((item) => item.key === 'qcccccccccc');
    expect(age).toBeDefined();
    if (age === undefined) return;
    expect(details.at(2)).toBe(formatAnswer(age, 0, 'en'));
  });

  it('draws every question as unanswered when there are no answers', async () => {
    const html = await render(AnswerList, { definition: DEFINITION, answers: {}, locale: 'en' });
    const details = findAll(parseMarkup(html), 'dd').map((detail) => wordsOf(detail));
    expect(details).toEqual(DEFINITION.questions.map(() => word('forms.notAnswered')));
  });

  it('draws the answers in the language given', async () => {
    const html = await render(AnswerList, {
      definition: DEFINITION,
      answers: ANSWERS,
      locale: 'es',
    });
    const details = findAll(parseMarkup(html), 'dd').map((detail) => wordsOf(detail));
    const expected = DEFINITION.questions.map((item) => {
      const answer = (ANSWERS as Record<string, unknown>)[item.key];
      if (answer === undefined) return translate('es', 'forms.notAnswered');
      return formatAnswer(item, answer as Parameters<typeof formatAnswer>[1], 'es');
    });
    expect(details).toEqual(expected);
  });

  it('draws a definition with no questions as an empty list', async () => {
    const html = await render(AnswerList, {
      definition: { questions: [] },
      answers: {},
      locale: 'en',
    });
    expect(findAll(parseMarkup(html), 'dd')).toHaveLength(0);
  });
});
