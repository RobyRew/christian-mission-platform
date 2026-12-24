/**
 * A whole post of the application checked (docs/slices/P1-19.md, "What is asked", "The contract" and rule 1),
 * and the new shapes of its answers: `checkOne` of one.ts and what `checkStep` reads of a birth date in three
 * fields, of a phone or an email in one, and of a relationship as a chip.
 */
import { describe, expect, test } from 'vitest';

import type { Definition } from '../../forms/src/definition.ts';
import { definitionOf, fileQuestion, longText, shortText } from '../../forms/test/support/store.ts';
import { codeAddress, codeDigits } from '../src/code.ts';
import { checkStep, type FieldError, type StepFacts } from '../src/core.ts';
import { checkOne, NOTHING_GIVEN, type OneFacts, type OneInput } from '../src/one.ts';
import { SHORT } from './support-one.ts';

const STARTS_ON = '2027-07-10';
const NONE: Definition = { questions: [] };

/** What the page posts of the guardian of a minor. */
const GUARDIAN = {
  'birthDate.year': '2012',
  'guardian.name': 'Elena Example',
  'guardian.relationship': 'mother',
  'guardian.reach': 'elena@example.org',
  'guardian.locale': 'ro',
};

function input(changes: Record<string, unknown> = {}, more: Partial<OneInput> = {}): OneInput {
  const fields = Object.fromEntries(
    Object.entries({ ...SHORT, ...changes }).filter(([, value]) => value !== undefined),
  );
  return { fields, answers: {}, files: new Set(), ...more };
}

function facts(changes: Partial<OneFacts> = {}): OneFacts {
  return { startsOn: STARTS_ON, definition: NONE, given: NOTHING_GIVEN, ...changes };
}

function faults(posted: OneInput, against: OneFacts = facts()): FieldError[] {
  const checked = checkOne(posted, against);
  return checked.ok ? [] : checked.errors;
}

describe('a whole post', () => {
  test('what is asked, and nothing more, is enough', () => {
    expect(checkOne(input(), facts())).toEqual({
      ok: true,
      checked: { givenName: 'Ana', familyName: 'Example', minor: false },
    });
  });

  test('an empty one names every field that is asked, once, under its posted name, and no optional one', () => {
    const named = faults({ fields: {}, answers: {}, files: new Set() });
    expect(new Set(named.map(({ code }) => code))).toEqual(new Set(['required']));
    expect(named.map(({ field }) => field)).toEqual([
      'givenName',
      'familyName',
      'birthDate',
      'languages',
      'tshirtSize',
      'tshirtFit',
      'phone',
      'country',
      'city',
      'church',
      'pastor.name',
      'pastor.reach',
      'helpDuring',
      'medical.hasNeeds',
      'emergency.name',
      'emergency.relationship',
      'emergency.phone',
      'hasDependents',
      'consents.privacy',
      'consents.conduct',
      'consents.photo',
    ]);
  });

  test('a fault of one part does not hide the ones after it, the guardian among them', () => {
    const named = faults(input({ ...GUARDIAN, givenName: '', church: '', 'guardian.reach': '' }));
    expect(named).toEqual([
      { field: 'givenName', code: 'required' },
      { field: 'church', code: 'required' },
      { field: 'guardian.reach', code: 'required' },
    ]);
  });

  test('a fault of the own number leaves the numbers of the others as they were', () => {
    expect(faults(input({ phone: '12' }))).toEqual([{ field: 'phone', code: 'not_a_phone' }]);
  });

  test("the guardian is asked for when the person is under 18 on the season's first day, and only then", () => {
    const minor = checkOne(input(GUARDIAN), facts());
    expect(minor).toMatchObject({ ok: true, checked: { minor: true } });
    // 18 on the day itself, and one day short of it.
    const born = (day: string, month: string) => ({
      'birthDate.day': day,
      'birthDate.month': month,
      'birthDate.year': '2009',
    });
    expect(faults(input(born('10', '7')))).toEqual([]);
    expect(faults(input(born('11', '7'))).map(({ field }) => field)).toEqual([
      'guardian.name',
      'guardian.relationship',
      'guardian.reach',
    ]);
    // What a page left behind of a guardian is passed over for an adult.
    expect(faults(input({ ...GUARDIAN, 'birthDate.year': '1996' }))).toEqual([]);
  });

  test('a name the form does not have is refused, one fault for however many, its name cut short', () => {
    expect(faults(input({ status: 'accepted', person: 'someone' }))).toEqual([
      { field: 'status', code: 'unknown_field' },
    ]);
    const many = Object.fromEntries(
      Array.from({ length: 200 }, (_, at) => [`x${String(at)}`, '1']),
    );
    expect(faults(input({ ['long'.repeat(100)]: '1', ...many }))).toEqual([
      { field: 'long'.repeat(25), code: 'unknown_field' },
    ]);
    const files = new Set(Array.from({ length: 200 }, (_, at) => `f${String(at)}`));
    expect(faults(input({}, { files }))).toEqual([{ field: 'q.f0', code: 'unknown_field' }]);
  });

  test('the country left empty is the one of the phone', () => {
    expect(faults(input({ country: '' }))).toEqual([]);
    expect(faults(input({ country: '', phoneCountry: '', phone: '+34 612 345 678' }))).toEqual([]);
  });

  test('the children are asked for only after a yes, and what a no leaves behind is passed over', () => {
    expect(faults(input({ hasDependents: 'yes' }))).toEqual([
      { field: 'dependents', code: 'too_few' },
    ]);
    expect(faults(input({ 'dependents.0.name': '', 'dependents.0.age': '7' }))).toEqual([]);
  });
});

describe("the season's questions", () => {
  const definition = definitionOf(
    shortText(1, { required: true }),
    longText(2, { required: true, class: 'C3' }),
    fileQuestion(3, { required: true }),
  );
  const [text = '', sealed = '', file = ''] = definition.questions.map(({ key }) => key);

  test('are named under the prefix they are posted under, a file among them', () => {
    expect(faults(input(), facts({ definition }))).toEqual([
      { field: `q.${text}`, code: 'required' },
      { field: `q.${sealed}`, code: 'required' },
      { field: `q.${file}`, code: 'required' },
    ]);
    const answers = { [text]: 'An answer', [sealed]: 'Another' };
    expect(faults(input({}, { answers, files: new Set([file]) }), facts({ definition }))).toEqual(
      [],
    );
  });

  test('a file for a question that takes none is refused', () => {
    const answers = { [text]: 'An answer', [sealed]: 'Another' };
    const files = new Set([file, text]);
    expect(faults(input({}, { answers, files }), facts({ definition }))).toEqual([
      { field: `q.${text}`, code: 'unknown_field' },
    ]);
  });

  test('what was given already is not asked for again, but an answer emptied is', () => {
    const given = { pastor: true, guardian: true, answers: new Set([text, sealed, file]) };
    const edit = { 'pastor.name': '', 'pastor.reach': '' };
    expect(faults(input(edit), facts({ definition, given }))).toEqual([]);
    expect(faults(input(edit, { answers: { [text]: '' } }), facts({ definition, given }))).toEqual([
      { field: `q.${text}`, code: 'required' },
    ]);
  });
});

describe('the shapes the page posts', () => {
  const near: StepFacts = {
    startsOn: STARTS_ON,
    ownCountry: 'RO',
    given: { pastor: false, guardian: false },
  };

  function birth(value: unknown): unknown {
    const checked = checkStep('about', { birthDate: value }, 'draft', near);
    return checked.ok ? checked.values.core.birthDate : checked.errors;
  }

  test('a birth date in three fields, or whole', () => {
    expect(birth({ day: '5', month: '3', year: '1996' })).toBe('1996-03-05');
    expect(birth({ day: '05', month: '03', year: '1996' })).toBe('1996-03-05');
    expect(birth('1996-03-05')).toBe('1996-03-05');
    expect(birth({ day: '', month: '', year: '' })).toBeUndefined();
    for (const wrong of [
      { day: '31', month: '2', year: '1996' },
      { day: '5', month: '', year: '1996' },
      { day: 'x', month: '3', year: '1996' },
    ]) {
      expect(birth(wrong), JSON.stringify(wrong)).toEqual([
        { field: 'birthDate', code: 'not_a_date' },
      ]);
    }
    expect(birth({ day: '5', month: '3', year: '96' })).toEqual([
      { field: 'birthDate', code: 'out_of_range' },
    ]);
  });

  test('a phone or an email in one field', () => {
    const pastor = (reach: string): unknown => {
      const posted = { church: 'Example', 'pastor.name': 'Andrei', 'pastor.reach': reach };
      const checked = checkStep('church', posted, 'submit', near);
      return checked.ok ? checked.values.pastor : checked.errors;
    };
    expect(pastor(' Andrei@Example.org ')).toEqual({ name: 'Andrei', email: 'andrei@example.org' });
    // A national number is read in the applicant's own country, one with a + in its own.
    const national = { name: 'Andrei', phone: '+40744555013', phoneCountry: 'RO' };
    expect(pastor('0744 555 013')).toEqual(national);
    expect(pastor('+34 612 345 678')).toEqual({
      name: 'Andrei',
      phone: '+34612345678',
      phoneCountry: 'ES',
    });
    expect(pastor('andrei@')).toEqual([{ field: 'pastor.reach', code: 'not_an_email' }]);
    expect(pastor('ask at church')).toEqual([{ field: 'pastor.reach', code: 'not_a_contact' }]);
  });

  test('a relationship as a chip, as `other` with its own text, or as a text', () => {
    const who = (fields: Record<string, unknown>): unknown => {
      const checked = checkStep('health', { ...fields }, 'draft', near);
      return checked.ok ? checked.values.core.emergency?.relationship : checked.errors;
    };
    const name = 'emergency.relationship';
    expect(who({ [name]: 'sibling' })).toBe('sibling');
    expect(who({ [name]: 'other', [`${name}Other`]: 'My landlady' })).toBe('My landlady');
    expect(who({ [name]: ['other', 'My landlady'] })).toBe('My landlady');
    expect(who({ [name]: 'My landlady' })).toBe('My landlady');
    const checked = checkStep(
      'health',
      { 'medical.hasNeeds': 'no', [name]: 'other', [`${name}Other`]: '' },
      'submit',
      near,
    );
    expect(checked.ok ? [] : checked.errors).toContainEqual({
      field: `${name}Other`,
      code: 'required',
    });
  });

  test('the experience and the trips as keys, `none` never beside another', () => {
    const help = (fields: Record<string, unknown>): unknown => {
      const checked = checkStep('help', { helpDuring: 'games', ...fields }, 'submit', near);
      return checked.ok ? checked.values.core : checked.errors;
    };
    expect(help({ experienceKinds: ['camps', 'none', 'church'], tripsBefore: 'several' })).toEqual({
      helpDuring: ['games'],
      experienceKinds: ['church', 'camps'],
      tripsBefore: 'several',
    });
    expect(help({ experienceKinds: 'none' })).toMatchObject({ experienceKinds: ['none'] });
    expect(help({ tripsBefore: 'many' })).toEqual([
      { field: 'tripsBefore', code: 'unknown_option' },
    ]);
  });
});

describe('what is typed for the code', () => {
  test('an address is taken trimmed and in lower case, and nothing else is one', () => {
    expect(codeAddress(' Ana.Example@Example.org ')).toBe('ana.example@example.org');
    for (const value of ['', 'ana', 'ana@example.org, b@example.org', undefined, 7]) {
      expect(codeAddress(value), String(value)).toBeUndefined();
    }
  });

  test('a code is six digits, spaces and hyphens passed over', () => {
    expect(codeDigits(' 123 456 ')).toBe('123456');
    expect(codeDigits('123-456')).toBe('123456');
    for (const value of ['12345', '1234567', '12345a', '', '１２３４５６', undefined]) {
      expect(codeDigits(value), String(value)).toBeUndefined();
    }
  });
});
