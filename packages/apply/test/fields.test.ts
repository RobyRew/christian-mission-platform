/**
 * Acceptance test 2 of docs/slices/P1-12.md (decision 8, "The pieces": `fields.ts`): every core input has
 * the input type, the input mode and the autocomplete token the list gives; every field of a third person
 * (the pastor, the emergency contact, the guardian, a dependent) has `off`; the pastor's and the guardian's
 * fields have `drawnBack: false`; every field has a label key and a purpose key present in en, ro and es.
 *
 * The spec names each core field by its key in `core` and each group's fields under the group; an entry's
 * `name` is matched here without regard to case and separators, so `pastor.name`, `pastor_name` and
 * `pastorName` are the same field.
 */
import { describe, expect, test } from 'vitest';

import { LOCALES, MESSAGES } from '@platform/i18n';

import { APPLICANT_CONSENTS } from '../src/consents.ts';
import { checkStep } from '../src/core.ts';
import { FIELDS, fieldsOf, type FieldSpec, fieldSpec } from '../src/fields.ts';
import { type StepKey } from '../src/steps.ts';

/** A field's name without case or separators. */
function norm(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** The one entry whose name is `name`; the test fails when there is none or more than one. */
function field(name: string): FieldSpec {
  const found = FIELDS.filter((entry) => norm(entry.name) === norm(name));
  expect(
    found.map((entry) => entry.name),
    name,
  ).toHaveLength(1);
  const [entry] = found;
  if (entry === undefined) throw new Error(`no field ${name}`);
  return entry;
}

/** The entries of a step whose names start with `prefix`. */
function group(step: string, prefix: string): FieldSpec[] {
  return FIELDS.filter((entry) => entry.step === step && norm(entry.name).startsWith(norm(prefix)));
}

/** The fields of the four third persons. */
const PASTOR = (): FieldSpec[] => group('church', 'pastor');
const EMERGENCY = (): FieldSpec[] => group('health', 'emergency');
const GUARDIAN = (): FieldSpec[] => FIELDS.filter((entry) => entry.step === 'guardian');
const DEPENDENT = (): FieldSpec[] =>
  FIELDS.filter((entry) => entry.step === 'dependents' && norm(entry.name) !== 'hasdependents');

type Expected = [
  name: string,
  step: string,
  input: FieldSpec['input'],
  autocomplete: string,
  maxLength?: number,
];

/** Decision 8, one line per input that has a single entry. */
const SINGLE: readonly Expected[] = [
  ['givenName', 'about', 'text', 'given-name', 100],
  ['familyName', 'about', 'text', 'family-name', 100],
  ['birthDate', 'about', 'date', 'bday'],
  ['languages', 'about', 'checkbox', 'off'],
  ['otherLanguage', 'about', 'text', 'off', 60],
  ['tshirtSize', 'about', 'radio', 'off'],
  ['tshirtFit', 'about', 'radio', 'off'],
  ['country', 'contact', 'select', 'country'],
  ['city', 'contact', 'text', 'address-level2', 100],
  ['postalAddress', 'contact', 'textarea', 'street-address', 300],
  ['church', 'church', 'text', 'off', 120],
  ['pastor.name', 'church', 'text', 'off', 100],
  ['pastor.email', 'church', 'email', 'off'],
  ['service', 'church', 'textarea', 'off', 2000],
  ['experienceChildren', 'help', 'textarea', 'off', 2000],
  ['earlierTrips', 'help', 'textarea', 'off', 2000],
  ['helpDuring', 'help', 'checkbox', 'off'],
  ['helpBefore', 'help', 'checkbox', 'off'],
  ['serveWith', 'help', 'textarea', 'off', 500],
  ['preferredLocation', 'help', 'text', 'off', 120],
  ['medical.hasNeeds', 'health', 'radio', 'off'],
  ['medical.needs', 'health', 'textarea', 'off', 2000],
  ['medical.allergies', 'health', 'textarea', 'off', 2000],
  ['medical.diet', 'health', 'textarea', 'off', 2000],
  ['emergency.name', 'health', 'text', 'off', 100],
  ['emergency.relationship', 'health', 'text', 'off', 60],
  ['guardian.name', 'guardian', 'text', 'off', 100],
  ['guardian.relationship', 'guardian', 'text', 'off', 60],
  ['guardian.email', 'guardian', 'email', 'off'],
  ['guardian.locale', 'guardian', 'select', 'off'],
  ['hasDependents', 'dependents', 'radio', 'off'],
];

const STEPS_WITH_FIELDS = [
  'about',
  'contact',
  'church',
  'help',
  'health',
  'guardian',
  'dependents',
  'consents',
];

describe('test 2: FIELDS, one entry per input of decision 8', () => {
  test.each(SINGLE)(
    '%s: step %s, input %s, autocomplete %s, max %s',
    (name, step, input, autocomplete, max) => {
      const entry = field(name);
      expect(entry.step).toBe(step);
      expect(entry.input).toBe(input);
      expect(entry.autocomplete).toBe(autocomplete);
      if (max !== undefined) expect(entry.maxLength).toBe(max);
    },
  );

  test("the applicant's phone: a select of calling codes and a tel input with inputmode tel", () => {
    const phone = group('contact', 'phone');
    const code = phone.filter((entry) => entry.autocomplete === 'tel-country-code');
    const national = phone.filter((entry) => entry.autocomplete === 'tel-national');
    expect(code).toHaveLength(1);
    expect(national).toHaveLength(1);
    expect(code[0]?.input).toBe('select');
    expect(national[0]?.input).toBe('tel');
    expect(national[0]?.inputMode).toBe('tel');
  });

  test.each([
    ['pastor', PASTOR],
    ['emergency', EMERGENCY],
    ['guardian', GUARDIAN],
  ] as const)("the %s's phone: a tel input with inputmode tel and autocomplete off", (_, of) => {
    const tel = of().filter((entry) => entry.input === 'tel');
    expect(tel).toHaveLength(1);
    expect(tel[0]?.inputMode).toBe('tel');
    expect(tel[0]?.autocomplete).toBe('off');
    expect(norm(tel[0]?.name ?? '')).toContain('phone');
  });

  test("a dependent's name, age (text, inputmode numeric) and T-shirt size (radio)", () => {
    const dependent = DEPENDENT();
    const name = dependent.filter((entry) => norm(entry.name).endsWith('name'));
    const age = dependent.filter((entry) => norm(entry.name).endsWith('age'));
    const size = dependent.filter((entry) => norm(entry.name).endsWith('tshirtsize'));
    expect(name).toHaveLength(1);
    expect(age).toHaveLength(1);
    expect(size).toHaveLength(1);
    expect(name[0]?.input).toBe('text');
    expect(name[0]?.maxLength).toBe(100);
    expect(age[0]?.input).toBe('text');
    expect(age[0]?.inputMode).toBe('numeric');
    expect(size[0]?.input).toBe('radio');
  });

  test('the other choice of help during and help before: a text of at most 100', () => {
    for (const prefix of ['helpDuring', 'helpBefore']) {
      const other = group('help', prefix).filter((entry) => entry.input === 'text');
      expect(other, prefix).toHaveLength(1);
      expect(other[0]?.maxLength, prefix).toBe(100);
      expect(other[0]?.autocomplete, prefix).toBe('off');
    }
  });

  test('the consents: checkboxes and radios, autocomplete off, one for each of the four kinds', () => {
    const consents = FIELDS.filter((entry) => entry.step === 'consents');
    expect(consents.length).toBeGreaterThanOrEqual(4);
    for (const entry of consents) {
      expect(['checkbox', 'radio'], entry.name).toContain(entry.input);
      expect(entry.autocomplete, entry.name).toBe('off');
    }
    for (const kind of ['privacy', 'conduct', 'photo', 'newsletter']) {
      expect(
        consents.filter((entry) => norm(entry.name).includes(kind)),
        kind,
      ).toHaveLength(1);
    }
  });

  test("the consents step draws one input for each of the applicant's four consents, in their order", () => {
    const consents = FIELDS.filter((entry) => entry.step === 'consents').map((entry) => entry.name);
    expect(consents).toEqual(APPLICANT_CONSENTS.map((kind) => `consents.${kind}`));
    expect([...APPLICANT_CONSENTS].sort()).toEqual(['conduct', 'newsletter', 'photo', 'privacy']);
  });

  test('every entry belongs to a step with fields, and no two entries share a name', () => {
    for (const entry of FIELDS) expect(STEPS_WITH_FIELDS, entry.name).toContain(entry.step);
    const names = FIELDS.map((entry) => norm(entry.name));
    expect(new Set(names).size).toBe(names.length);
    for (const step of STEPS_WITH_FIELDS) {
      expect(
        FIELDS.some((entry) => entry.step === step),
        step,
      ).toBe(true);
    }
  });

  test('an email input has the email mode or none; a tel input has the tel mode', () => {
    for (const entry of FIELDS) {
      if (entry.input === 'email' && entry.inputMode !== undefined) {
        expect(entry.inputMode, entry.name).toBe('email');
      }
      if (entry.input === 'tel') expect(entry.inputMode, entry.name).toBe('tel');
    }
  });
});

describe('test 2: fieldSpec', () => {
  test('gives the entry of each name FIELDS holds', () => {
    for (const entry of FIELDS) expect(fieldSpec(entry.name), entry.name).toBe(entry);
  });

  test("reads a dependent's position past: dependents.<position>.<name> is the entry dependent.<name>", () => {
    for (const name of ['name', 'age', 'tshirtSize']) {
      const entry = fieldSpec(`dependent.${name}`);
      expect(entry, name).toBeDefined();
      for (const position of ['0', '3', '5', '12']) {
        expect(fieldSpec(`dependents.${position}.${name}`), `${position} ${name}`).toBe(entry);
      }
    }
  });

  test('gives nothing for a name FIELDS does not hold', () => {
    for (const name of [
      '',
      'email',
      'dependents.name',
      'dependents.x.name',
      'pastor',
      'givenname',
    ]) {
      expect(fieldSpec(name), name).toBeUndefined();
    }
  });
});

describe('test 2: the fields of a third person', () => {
  test('each group is there: the pastor, the emergency contact, the guardian, a dependent', () => {
    expect(PASTOR().length).toBeGreaterThanOrEqual(3);
    expect(EMERGENCY().length).toBeGreaterThanOrEqual(3);
    expect(GUARDIAN().length).toBeGreaterThanOrEqual(5);
    expect(DEPENDENT().length).toBeGreaterThanOrEqual(3);
  });

  test('every field of a third person has autocomplete off', () => {
    for (const entry of [...PASTOR(), ...EMERGENCY(), ...GUARDIAN(), ...DEPENDENT()]) {
      expect(entry.autocomplete, entry.name).toBe('off');
    }
  });

  test("the pastor's and the guardian's fields are not drawn back; every other field is", () => {
    const sealedGroups = new Set([...PASTOR(), ...GUARDIAN()]);
    for (const entry of sealedGroups) expect(entry.drawnBack, entry.name).toBe(false);
    for (const entry of FIELDS) {
      if (sealedGroups.has(entry)) continue;
      expect(entry.drawnBack, entry.name).toBe(true);
    }
  });

  test('the medical answers are drawn back to the applicant', () => {
    const medical = group('health', 'medical');
    expect(medical.length).toBeGreaterThanOrEqual(4);
    for (const entry of medical) expect(entry.drawnBack, entry.name).toBe(true);
  });
});

describe('test 2: the words of each field', () => {
  test.each(LOCALES)('every label key and purpose key has a text in %s', (locale) => {
    const messages: Readonly<Record<string, string | undefined>> = MESSAGES[locale];
    expect(FIELDS.length).toBeGreaterThan(30);
    for (const entry of FIELDS) {
      for (const key of [entry.labelKey, entry.purposeKey]) {
        const text = messages[key];
        expect(typeof text, `${entry.name} ${key}`).toBe('string');
        expect(text?.trim().length, `${entry.name} ${key}`).toBeGreaterThan(0);
      }
    }
  });

  test('the label keys and the purpose keys are keys of apply.*', () => {
    for (const entry of FIELDS) {
      expect(entry.labelKey, entry.name).toMatch(/^apply\./);
      expect(entry.purposeKey, entry.name).toMatch(/^apply\./);
    }
  });

  test('every apply.field key names a FIELDS entry, the locked address alone excepted', () => {
    // The locked address (`apply.field.email.*`) is not an input of FIELDS: part 3 shows the verified
    // address with these two keys (docs/slices/P1-12.md, ruling 26). It is the one exception.
    const lockedAddress = ['apply.field.email.label', 'apply.field.email.purpose'];
    const named = new Set<string>(FIELDS.flatMap((entry) => [entry.labelKey, entry.purposeKey]));
    for (const locale of LOCALES) {
      const keys = Object.keys(MESSAGES[locale]).filter((key) => key.startsWith('apply.field.'));
      for (const key of lockedAddress) {
        expect(keys, `${locale} ${key}`).toContain(key);
        expect(named.has(key), key).toBe(false);
      }
      const unnamed = keys.filter((key) => !named.has(key) && !lockedAddress.includes(key));
      expect(unnamed, locale).toEqual([]);
    }
  });

  test('ruling 79: the service in the church comes before the pastor, as the step draws them', () => {
    expect(fieldsOf('church').map((entry) => entry.name)).toEqual([
      'church',
      'service',
      'pastor.name',
      'pastor.phoneCountry',
      'pastor.phone',
      'pastor.email',
    ]);
  });

  test('ruling 78: a field sending does not ask for says so, or its group says how many are needed', () => {
    // What each step answers "yes" and "other" to, so that the fields that wait for it are asked too.
    const opened: Partial<Record<StepKey, Record<string, unknown>>> = {
      about: { languages: ['other'] },
      help: { helpDuring: ['other'], helpBefore: ['other'] },
      dependents: { hasDependents: 'yes', 'dependents.0.name': 'Ana Example' },
    };
    const words = (key: string): string =>
      (MESSAGES.en as Readonly<Record<string, string>>)[key] ?? '';
    /** The fields one of which is enough, and where the page says so. */
    const oneOf: Record<string, [key: string, says: RegExp]> = {
      'medical.needs': ['apply.field.medical.hasNeeds.purpose', /at least one of the three/],
      'medical.allergies': ['apply.field.medical.hasNeeds.purpose', /at least one of the three/],
      'medical.diet': ['apply.field.medical.hasNeeds.purpose', /at least one of the three/],
      'pastor.phone': ['apply.field.pastor.phone.purpose', /or both/],
      'pastor.email': ['apply.field.pastor.email.purpose', /or both/],
      'guardian.phone': ['apply.field.guardian.phone.purpose', /or both/],
      'guardian.email': ['apply.field.guardian.email.purpose', /or both/],
    };
    const optional: string[] = [];
    for (const step of STEPS_WITH_FIELDS as StepKey[]) {
      const checked = checkStep(step, opened[step] ?? {}, 'submit', {
        startsOn: '2027-07-10',
        given: { pastor: false, guardian: false },
      });
      const asked = checked.ok ? [] : checked.errors.map((fault) => fieldSpec(fault.field)?.name);
      for (const entry of fieldsOf(step)) {
        // A country goes with its number, and a list posts a value; a child's name is typed above.
        if (entry.input === 'select' || entry.name === 'dependent.name') continue;
        if (entry.name === 'hasDependents' || opened[step]?.[entry.name] !== undefined) continue;
        const one = oneOf[entry.name];
        if (one !== undefined) {
          expect(words(one[0]), entry.name).toMatch(one[1]);
        } else if (!asked.includes(entry.name)) {
          optional.push(entry.name);
          expect(words(entry.purposeKey), entry.name).toMatch(/^Optional/);
        }
      }
    }
    expect(optional).toEqual([
      'postalAddress',
      'serveWith',
      'preferredLocation',
      'consents.newsletter',
    ]);
  });

  test('ruling 78: the country is asked before the number, an age says its range, a first trip is written', () => {
    const en = MESSAGES.en;
    for (const entry of FIELDS.filter((each) => each.name.endsWith('honeCountry'))) {
      expect(en[entry.purposeKey], entry.name).toContain('before you type the number');
    }
    expect(en['apply.field.dependent.age.purpose']).toContain('from 0 to 17');
    expect(en['apply.field.earlierTrips.purpose']).toContain('your first trip');
    expect(en['apply.field.experienceChildren.purpose']).toContain('no experience yet');
  });

  test('the three languages are en, ro and es', () => {
    expect([...LOCALES].sort()).toEqual(['en', 'es', 'ro']);
  });
});
