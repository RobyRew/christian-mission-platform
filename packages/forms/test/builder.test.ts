import { randomUUID } from 'node:crypto';

import { describe, expect, test } from 'vitest';

import {
  addQuestion,
  applyAction,
  builderActionSchema,
  moveQuestion,
  removeQuestion,
  updateQuestion,
  type NewQuestion,
} from '../src/builder.ts';
import type { Question, QuestionType } from '../src/definition.ts';
import {
  at,
  deepFreeze,
  expectFormError,
  fileQuestion,
  longText,
  optionKey,
  options,
  questionKey,
  shortText,
  singleChoice,
  text,
  thrownBy,
  yesNo,
} from './support/store.ts';

const NEW_KEY = questionKey(99);

function input(type: QuestionType, extra: Partial<NewQuestion> = {}): NewQuestion {
  return { type, key: NEW_KEY, label: text('New question'), ...extra };
}

describe('addQuestion (22)', () => {
  const existing = [shortText(1), yesNo(2)];

  test.each([
    ['short_text', { maxLength: 100 }],
    ['long_text', { maxLength: 2000 }],
    ['number', { integer: true }],
    ['date', {}],
    ['yes_no', {}],
    ['rating', { scale: 5 }],
    ['file', { kinds: ['image', 'pdf'] }],
  ] as const)('appends a %s question with the defaults of its type', (type, settings) => {
    const result = addQuestion(deepFreeze([...existing]), input(type));
    expect(result).toHaveLength(3);
    expect(result.slice(0, 2)).toEqual(existing);
    expect(at(result, 2)).toEqual({
      key: NEW_KEY,
      type,
      label: text('New question'),
      required: false,
      class: 'C2',
      ...settings,
    });
  });

  test.each(['single_choice', 'multiple_choice'] as const)(
    'appends a %s question with its options',
    (type) => {
      const result = addQuestion([...existing], input(type, { options: options(3) }));
      expect(at(result, 2)).toEqual({
        key: NEW_KEY,
        type,
        label: text('New question'),
        required: false,
        class: 'C2',
        options: options(3),
      });
    },
  );

  test.each(['single_choice', 'multiple_choice'] as const)(
    'refuses a %s question without options',
    (type) => {
      expectFormError(
        thrownBy(() => addQuestion([...existing], input(type))),
        'invalid',
      );
    },
  );

  test('ignores options given to a type that has none', () => {
    const result = addQuestion([...existing], input('short_text', { options: options(2) }));
    expect(at(result, 2)).not.toHaveProperty('options');
  });

  test('refuses a result that fails the definition schema, with the paths', () => {
    const tooLong = thrownBy(() =>
      addQuestion([...existing], input('short_text', { label: text('x'.repeat(201)) })),
    );
    expect(expectFormError(tooLong, 'invalid').paths).toContain('questions.2.label.en');
    expectFormError(
      thrownBy(() => addQuestion([...existing], input('short_text', { key: questionKey(1) }))),
      'invalid',
    );
    expectFormError(
      thrownBy(() => addQuestion([...existing], input('short_text', { key: 'not a key' }))),
      'invalid',
    );
  });

  test('returns a new array and leaves its argument as it was', () => {
    const frozen = deepFreeze([shortText(1)]);
    const result = addQuestion(frozen, input('yes_no'));
    expect(result).not.toBe(frozen);
    expect(frozen).toEqual([shortText(1)]);
  });
});

describe('moveQuestion (22)', () => {
  const list = (): Question[] => [shortText(1), yesNo(2), longText(3)];
  const keys = (questions: Question[]): string[] => questions.map((question) => question.key);

  test('moves a question by one place', () => {
    expect(keys(moveQuestion(list(), questionKey(2), 'up'))).toEqual([
      questionKey(2),
      questionKey(1),
      questionKey(3),
    ]);
    expect(keys(moveQuestion(list(), questionKey(2), 'down'))).toEqual([
      questionKey(1),
      questionKey(3),
      questionKey(2),
    ]);
  });

  test('leaves the first moved up and the last moved down in place', () => {
    expect(keys(moveQuestion(list(), questionKey(1), 'up'))).toEqual(keys(list()));
    expect(keys(moveQuestion(list(), questionKey(3), 'down'))).toEqual(keys(list()));
  });

  test('refuses an unknown key with not-found', () => {
    expectFormError(
      thrownBy(() => moveQuestion(list(), questionKey(50), 'up')),
      'not-found',
    );
  });

  test('returns a new array and leaves its argument as it was', () => {
    const frozen = deepFreeze(list());
    for (const [key, direction] of [
      [questionKey(2), 'up'],
      [questionKey(1), 'up'],
      [questionKey(3), 'down'],
    ] as const) {
      const result = moveQuestion(frozen, key, direction);
      expect(result).not.toBe(frozen);
    }
    expect(frozen).toEqual(list());
  });
});

describe('removeQuestion (22)', () => {
  const list = (): Question[] => [shortText(1), yesNo(2), longText(3)];

  test('leaves the others in order', () => {
    expect(removeQuestion(list(), questionKey(2))).toEqual([shortText(1), longText(3)]);
    expect(removeQuestion(list(), questionKey(1))).toEqual([yesNo(2), longText(3)]);
    expect(removeQuestion([shortText(1)], questionKey(1))).toEqual([]);
  });

  test('refuses an unknown key with not-found', () => {
    expectFormError(
      thrownBy(() => removeQuestion(list(), questionKey(50))),
      'not-found',
    );
  });

  test('returns a new array and leaves its argument as it was', () => {
    const frozen = deepFreeze(list());
    const result = removeQuestion(frozen, questionKey(2));
    expect(result).not.toBe(frozen);
    expect(frozen).toEqual(list());
  });
});

describe('updateQuestion (22)', () => {
  const list = (): Question[] => [
    shortText(1, { hint: text('A hint') }),
    singleChoice(2),
    longText(3),
  ];

  test('merges the patch into the question and leaves the others as they were', () => {
    const result = updateQuestion(list(), questionKey(1), {
      required: true,
      class: 'C3',
      maxLength: 50,
    });
    expect(at(result, 0)).toEqual({
      ...shortText(1, { hint: text('A hint') }),
      required: true,
      class: 'C3',
      maxLength: 50,
    });
    expect(result.slice(1)).toEqual(list().slice(1));
  });

  test('replaces the label, the hint and the options whole', () => {
    const result = updateQuestion(list(), questionKey(2), {
      label: text('Only English'),
      hint: text('New hint'),
      options: [
        { key: optionKey(7), label: text('One') },
        { key: optionKey(8), label: text('Two') },
      ],
    });
    expect(at(result, 1)).toEqual({
      ...singleChoice(2),
      label: { en: 'Only English' },
      hint: { en: 'New hint' },
      options: [
        { key: optionKey(7), label: { en: 'One' } },
        { key: optionKey(8), label: { en: 'Two' } },
      ],
    });
  });

  test('accepts a patch that names the question`s own type and key', () => {
    const result = updateQuestion(list(), questionKey(1), {
      type: 'short_text',
      key: questionKey(1),
      required: true,
    });
    expect(at(result, 0)).toMatchObject({
      type: 'short_text',
      key: questionKey(1),
      required: true,
    });
  });

  test('refuses a change of type with type-change', () => {
    expectFormError(
      thrownBy(() => updateQuestion(list(), questionKey(1), { type: 'long_text' })),
      'type-change',
    );
  });

  test('refuses a change of key with key-change', () => {
    expectFormError(
      thrownBy(() => updateQuestion(list(), questionKey(1), { key: questionKey(40) })),
      'key-change',
    );
  });

  test('refuses an unknown key with not-found', () => {
    expectFormError(
      thrownBy(() => updateQuestion(list(), questionKey(50), { required: true })),
      'not-found',
    );
  });

  test('refuses a result that fails the definition schema, with the paths', () => {
    const error = thrownBy(() =>
      updateQuestion(list(), questionKey(1), { label: text('x'.repeat(201)) }),
    );
    expect(expectFormError(error, 'invalid').paths).toContain('questions.0.label.en');
    expectFormError(
      thrownBy(() => updateQuestion(list(), questionKey(1), { maxLength: 0 })),
      'invalid',
    );
  });

  test('returns a new array and leaves its argument as it was', () => {
    const frozen = deepFreeze(list());
    const result = updateQuestion(frozen, questionKey(1), { required: true });
    expect(result).not.toBe(frozen);
    expect(frozen).toEqual(list());
  });
});

describe('builderActionSchema (23)', () => {
  const draft = randomUUID();
  const valid = [
    { action: 'open-draft' },
    { action: 'add', draft, type: 'short_text', label: { en: 'Name' } },
    { action: 'update', draft, key: questionKey(1), patch: { required: true } },
    { action: 'move', draft, key: questionKey(1), direction: 'up' },
    { action: 'remove', draft, key: questionKey(1) },
    { action: 'discard', draft },
    { action: 'publish', draft },
  ];

  test.each(valid)('accepts the action $action', (action) => {
    expect(builderActionSchema.safeParse(action).success).toBe(true);
  });

  test('refuses an unknown action', () => {
    expect(builderActionSchema.safeParse({ action: 'reorder', draft }).success).toBe(false);
    expect(builderActionSchema.safeParse({ draft }).success).toBe(false);
    expect(builderActionSchema.safeParse(null).success).toBe(false);
  });

  test('refuses a posted key on add', () => {
    const result = builderActionSchema.safeParse({
      action: 'add',
      draft,
      type: 'short_text',
      label: { en: 'Name' },
      key: questionKey(1),
    });
    expect(result.success).toBe(false);
  });

  test('refuses a label over its length', () => {
    const add = (label: string) =>
      builderActionSchema.safeParse({
        action: 'add',
        draft,
        type: 'short_text',
        label: { en: label },
      });
    expect(add('x'.repeat(200)).success).toBe(true);
    expect(add('x'.repeat(201)).success).toBe(false);
  });

  test('refuses a label, a hint and an option label over its length in the patch of an update', () => {
    const update = (patch: Record<string, unknown>) =>
      builderActionSchema.safeParse({ action: 'update', draft, key: questionKey(1), patch });
    expect(update({ label: { en: 'x'.repeat(200) } }).success).toBe(true);
    expect(update({ label: { en: 'x'.repeat(201) } }).success).toBe(false);
    expect(update({ label: { en: 'Name', ro: 'x'.repeat(201) } }).success).toBe(false);
    expect(update({ hint: { en: 'x'.repeat(500) } }).success).toBe(true);
    expect(update({ hint: { en: 'x'.repeat(501) } }).success).toBe(false);
    const optionsWith = (label: string) => [{ label: { en: label } }, { label: { en: 'Bravo' } }];
    expect(update({ options: optionsWith('x'.repeat(100)) }).success).toBe(true);
    expect(update({ options: optionsWith('x'.repeat(101)) }).success).toBe(false);
  });

  test('refuses an unknown property in the patch of an update, and a setting out of its bound', () => {
    const update = (patch: Record<string, unknown>) =>
      builderActionSchema.safeParse({ action: 'update', draft, key: questionKey(1), patch });
    expect(update({ colour: 'red' }).success).toBe(false);
    expect(update({ required: true, extra: 1 }).success).toBe(false);
    expect(update({ type: 'long_text' }).success).toBe(false);
    expect(update({ key: questionKey(2) }).success).toBe(false);
    expect(update({ label: { en: 'Name', fr: 'Nom' } }).success).toBe(false);
    expect(
      update({ options: [{ label: { en: 'A' }, extra: 1 }, { label: { en: 'B' } }] }).success,
    ).toBe(false);
    expect(update({ required: 'yes' }).success).toBe(false);
    expect(update({ class: 'C1' }).success).toBe(false);
    expect(update({ maxLength: 0 }).success).toBe(false);
    expect(update({ maxLength: 4001 }).success).toBe(false);
    expect(update({ scale: 11 }).success).toBe(false);
    expect(update({ kinds: ['video'] }).success).toBe(false);
    expect(update({ min: Number.POSITIVE_INFINITY }).success).toBe(false);
    expect(update({ max: '2027-02-30' }).success).toBe(false);
    expect(update({ label: null }).success).toBe(false);
  });

  test('accepts every setting in the patch of an update, and null for one that can be absent', () => {
    const update = (patch: Record<string, unknown>) =>
      builderActionSchema.safeParse({ action: 'update', draft, key: questionKey(1), patch });
    expect(
      update({
        label: { en: 'Name', ro: 'Nume', es: 'Nombre' },
        hint: { en: 'A line\nand another' },
        required: true,
        class: 'C3',
        maxLength: 150,
        options: [{ key: optionKey(1), label: { en: 'A' } }, { label: { en: 'B' } }],
        minSelected: 1,
        maxSelected: 2,
        min: -5,
        max: 5.5,
        integer: false,
        scale: 7,
        kinds: ['pdf'],
      }).success,
    ).toBe(true);
    expect(update({ min: '2027-01-01', max: '2027-12-31' }).success).toBe(true);
    expect(
      update({ hint: null, minSelected: null, maxSelected: null, min: null, max: null }).success,
    ).toBe(true);
    expect(update({}).success).toBe(true);
  });

  test('refuses an unknown property, a draft that is not a uuid and an unknown type', () => {
    expect(builderActionSchema.safeParse({ action: 'publish', draft, extra: 1 }).success).toBe(
      false,
    );
    expect(builderActionSchema.safeParse({ action: 'open-draft', extra: 1 }).success).toBe(false);
    expect(builderActionSchema.safeParse({ action: 'discard', draft: 'nope' }).success).toBe(false);
    expect(
      builderActionSchema.safeParse({ action: 'add', draft, type: 'matrix', label: { en: 'x' } })
        .success,
    ).toBe(false);
    expect(
      builderActionSchema.safeParse({
        action: 'move',
        draft,
        key: questionKey(1),
        direction: 'left',
      }).success,
    ).toBe(false);
  });
});

describe('applyAction (23)', () => {
  const draft = randomUUID();
  const list = (): Question[] => [shortText(1), yesNo(2), longText(3)];
  const parse = (value: unknown) => builderActionSchema.parse(value);

  test('add appends a question under the key the key function gives', () => {
    const requested: string[] = [];
    const result = applyAction(
      list(),
      parse({ action: 'add', draft, type: 'short_text', label: { en: 'Name' } }),
      (prefix) => {
        requested.push(prefix);
        return NEW_KEY;
      },
    );
    expect(result).toHaveLength(4);
    expect(at(result, 3)).toMatchObject({
      key: NEW_KEY,
      type: 'short_text',
      label: { en: 'Name' },
    });
    expect(requested[0]).toBe('q');
  });

  test('add with the default key function gives a key of the question form', () => {
    const result = applyAction(
      list(),
      parse({ action: 'add', draft, type: 'yes_no', label: { en: 'Fit?' } }),
    );
    expect(at(result, 3).key).toMatch(/^q[a-z0-9]{10}$/);
  });

  test('update, move and remove apply their change', () => {
    expect(
      at(
        applyAction(
          list(),
          parse({ action: 'update', draft, key: questionKey(1), patch: { required: true } }),
        ),
        0,
      ),
    ).toMatchObject({ required: true });
    expect(
      applyAction(
        list(),
        parse({ action: 'move', draft, key: questionKey(3), direction: 'up' }),
      ).map((question) => question.key),
    ).toEqual([questionKey(1), questionKey(3), questionKey(2)]);
    expect(
      applyAction(list(), parse({ action: 'remove', draft, key: questionKey(2) })).map(
        (question) => question.key,
      ),
    ).toEqual([questionKey(1), questionKey(3)]);
  });

  test('open-draft, discard and publish change no question', () => {
    for (const action of [
      { action: 'open-draft' },
      { action: 'discard', draft },
      { action: 'publish', draft },
    ]) {
      expect(applyAction(list(), parse(action))).toEqual(list());
    }
  });

  test('an action on an unknown key throws not-found', () => {
    expectFormError(
      thrownBy(() => applyAction(list(), parse({ action: 'remove', draft, key: questionKey(50) }))),
      'not-found',
    );
  });

  test('an add to 40 questions throws invalid', () => {
    const forty = Array.from({ length: 40 }, (_, index) => shortText(index + 1));
    const error = thrownBy(() =>
      applyAction(
        forty,
        parse({ action: 'add', draft, type: 'short_text', label: { en: 'One too many' } }),
        () => NEW_KEY,
      ),
    );
    const formError = expectFormError(error, 'invalid');
    expect(formError.paths.length).toBeGreaterThan(0);
  });

  test('an add to 39 questions gives 40', () => {
    const thirtyNine = Array.from({ length: 39 }, (_, index) => fileQuestion(index + 1));
    const result = applyAction(
      thirtyNine,
      parse({ action: 'add', draft, type: 'short_text', label: { en: 'The fortieth' } }),
      () => NEW_KEY,
    );
    expect(result).toHaveLength(40);
  });
});
