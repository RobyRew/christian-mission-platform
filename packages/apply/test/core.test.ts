/**
 * Acceptance test 1 of docs/slices/P1-12.md (decisions 7, 8, 8a, 9, 13): `checkStep` for each step accepts
 * the longest Romanian values at each limit and refuses one code point more; refuses `<b>`, a control
 * character, a direction control and a line break in a one-line field; keeps `a < b`; in `draft` mode
 * accepts a step with nothing but one field, in `submit` mode names each missing required field; refuses a
 * field the step does not have (`unknown_field`) and an option outside its list; in `submit` mode an empty
 * pastor or guardian group passes when `facts.given` says a complete one stands, is `required` when none
 * stands, and a group with one field typed is checked whole.
 *
 * The input of a step is read here as decision 8 names its keys: the core keys at the top, the pastor's,
 * the medical, the emergency contact's and the guardian's fields under `pastor`, `medical`, `emergency` and
 * `guardian`, the dependents as a list under `dependents`, the consents as booleans under `consents` (its
 * key in `core`), a phone in E.164 (the rule decision 8 gives the key `phone`; `toE164` makes it from the
 * two inputs of decision 9), a yes or no as a boolean, a dependent's age as a number. The
 * field an error names is matched without regard to case and separators, and a group's error may name the
 * group or its field: `pastor.name`, `pastorName` and `pastor` all match a fault of the pastor's name.
 *
 * Every person, church and address is invented. The long values are Romanian words with their diacritics
 * (one code point each in NFC, two bytes in UTF-8), cut to the exact number of code points a limit allows.
 */
import { describe, expect, test } from 'vitest';

import { checkStep } from '../src/core.ts';
import type { StepKey } from '../src/steps.ts';

type Input = Record<string, unknown>;
type Mode = 'draft' | 'submit';
type Facts = Parameters<typeof checkStep>[3];
type Result = ReturnType<typeof checkStep>;
interface Fault {
  field: string;
  code: string;
}

/** Invented Romanian words with every diacritic of the language, repeated as long as needed. */
const WORDS = 'Știință țărănească îndrăzneață, câmpie înflorită și pâine caldă ';

/** A one-line Romanian text of exactly `count` code points that ends with a letter. */
function romanian(count: number): string {
  const points: string[] = [];
  while (points.length < count) points.push(...Array.from(WORDS));
  const text = points.slice(0, count);
  // A space or a comma at the end would be trimmed: end with a letter.
  text[count - 1] = 'ă';
  return text.join('');
}

/** A text of exactly `count` code points over several lines, each line a Romanian phrase. */
function romanianLines(count: number): string {
  const points = Array.from(romanian(count));
  for (let index = 40; index < count - 1; index += 41) points[index] = '\n';
  return points.join('');
}

/** A field's name without case or separators. */
function norm(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** True when the error's field is `path`, its group, or a field under it. */
function names(field: string, path: string): boolean {
  const [a, b] = [norm(field), norm(path)];
  return a.startsWith(b) || b.startsWith(a);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

/** A copy of `input` with the value at the dotted `path` set; a number in the path is a list's index. */
function withValue(input: Input, path: string, value: unknown): Input {
  const copy = structuredClone(input);
  const keys = path.split('.');
  let node: Record<string, unknown> | unknown[] = copy;
  for (const [index, key] of keys.entries()) {
    const last = index === keys.length - 1;
    if (Array.isArray(node)) {
      const at = Number(key);
      if (last) node[at] = value;
      else node = node[at] as Record<string, unknown> | unknown[];
    } else if (last) {
      node[key] = value;
    } else {
      node[key] ??= {};
      node = node[key] as Record<string, unknown> | unknown[];
    }
  }
  return copy;
}

/** The value at the dotted `path` of a parsed step: a group's fields under the group, the rest in `core`. */
function valueAt(values: unknown, path: string): unknown {
  const keys = path.split('.');
  const [first] = keys;
  let node: unknown = ['pastor', 'medical', 'guardian', 'dependents'].includes(first ?? '')
    ? values
    : record(values)['core'];
  for (const key of keys) {
    node = Array.isArray(node) ? node[Number(key)] : record(node)[key];
  }
  return node;
}

/** The values of an accepted step; the test fails, naming the errors, when it was refused. */
function accepted(result: Result): Record<string, unknown> {
  expect(result.ok ? [] : result.errors).toEqual([]);
  expect(result.ok).toBe(true);
  return result.ok ? record(result.values) : {};
}

/** The errors of a refused step; the test fails when it was accepted. */
function refused(result: Result): Fault[] {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.errors.map((error) => ({ field: error.field, code: error.code }));
}

/** The test fails unless `errors` is exactly one error of `code` on `path`. */
function expectOnly(errors: Fault[], path: string, code: string): void {
  expect(errors, `${path} ${code}`).toHaveLength(1);
  const [error] = errors;
  expect(error?.code, path).toBe(code);
  expect(names(error?.field ?? '', path), `${error?.field ?? ''} for ${path}`).toBe(true);
}

/** The test fails unless one of `errors` is of `code` (any code when not given) on `path`. */
function expectSome(errors: Fault[], path: string, code?: string): void {
  const found = errors.some(
    (error) => names(error.field, path) && (code === undefined || error.code === code),
  );
  expect(found, `${path} ${code ?? ''} in ${JSON.stringify(errors)}`).toBe(true);
}

const FACTS: Facts = {
  startsOn: '2026-07-06',
  ownPhone: '+40722123456',
  given: { pastor: false, guardian: false },
};

const GIVEN: Facts = { ...FACTS, given: { pastor: true, guardian: true } };

/** A complete answer to each step with fields, as `submit` mode takes it. */
const COMPLETE: Record<string, Input> = {
  about: {
    givenName: 'Ioana',
    familyName: 'Exemplescu',
    birthDate: '1998-04-12',
    languages: ['ro', 'en'],
    tshirtSize: 'm',
    tshirtFit: 'fitted',
  },
  contact: {
    phone: '+40722123456',
    country: 'RO',
    city: 'Satul Exemplu',
    postalAddress: 'Strada Exemplului 1\nSatul Exemplu',
  },
  church: {
    church: 'Biserica Exemplu',
    pastor: {
      name: 'Andrei Exemplaru',
      phone: '+40744555013',
      email: 'andrei.exemplaru@example.org',
    },
    service: 'Învăț pe cei mici la școala duminicală de trei ani.',
  },
  help: {
    experienceChildren: 'Am condus jocuri și povestiri pentru cei mici.',
    earlierTrips: 'Nicio călătorie până acum.',
    helpDuring: ['games', 'songs'],
    helpBefore: ['prayer'],
  },
  health: {
    medical: { hasNeeds: false },
    emergency: {
      name: 'Maria Exemplescu',
      relationship: 'mamă',
      phone: '+40733555012',
    },
  },
  guardian: {
    guardian: {
      name: 'Elena Exemplescu',
      relationship: 'mamă',
      phone: '+40755555014',
      email: 'elena.exemplescu@example.org',
      locale: 'ro',
    },
  },
  dependents: {
    hasDependents: true,
    dependents: [{ name: 'Ana Exemplescu', age: 7, tshirtSize: '7-8' }],
  },
  consents: { consents: { privacy: true, conduct: true, photo: false } },
};

function complete(step: string): Input {
  const input = COMPLETE[step];
  if (input === undefined) throw new Error(`no answer for ${step}`);
  return structuredClone(input);
}

function check(step: string, input: unknown, mode: Mode = 'submit', facts: Facts = FACTS): Result {
  return checkStep(step as StepKey, input, mode, facts);
}

describe('test 1: the helpers of this file', () => {
  test('cut Romanian texts to the exact number of code points, diacritics counted once', () => {
    expect(Array.from(romanian(100))).toHaveLength(100);
    expect(Array.from(romanianLines(2000))).toHaveLength(2000);
    expect(romanian(100)).toMatch(/[șțăîâ]/u);
    expect(romanian(100).normalize('NFC')).toBe(romanian(100));
    expect(romanianLines(300)).toContain('\n');
    expect(romanian(100)).not.toContain('\n');
    expect(romanian(100).trim()).toBe(romanian(100));
  });

  test('set and read a value at a dotted path, the input left unchanged', () => {
    const base = complete('dependents');
    const changed = withValue(base, 'dependents.0.name', 'Radu Exemplescu');
    expect((changed['dependents'] as Input[])[0]?.['name']).toBe('Radu Exemplescu');
    expect((base['dependents'] as Input[])[0]?.['name']).toBe('Ana Exemplescu');
    expect(valueAt({ core: { city: 'X' } }, 'city')).toBe('X');
    expect(valueAt({ pastor: { name: 'Y' } }, 'pastor.name')).toBe('Y');
    expect(names('pastor.name', 'pastor.name')).toBe(true);
    expect(names('pastorName', 'pastor.name')).toBe(true);
    expect(names('pastor', 'pastor.name')).toBe(true);
    expect(names('city', 'pastor.name')).toBe(false);
  });
});

describe('test 1: each step takes its complete answers', () => {
  test.each(Object.keys(COMPLETE))('%s in submit mode and in draft mode', (step) => {
    accepted(check(step, complete(step), 'submit'));
    accepted(check(step, complete(step), 'draft'));
  });

  test('about: the core values as given', () => {
    const values = accepted(check('about', complete('about')));
    expect(record(values['core'])).toMatchObject(complete('about'));
  });

  test('contact: the phone in E.164 as given', () => {
    const values = accepted(check('contact', complete('contact')));
    expect(record(values['core'])['phone']).toBe('+40722123456');
    expect(record(values['core'])['country']).toBe('RO');
    expect(record(values['core'])['city']).toBe('Satul Exemplu');
  });

  test("church: the pastor's group apart from core, never in it", () => {
    const values = accepted(check('church', complete('church')));
    const core = record(values['core']);
    expect(core['church']).toBe('Biserica Exemplu');
    expect(core['pastor']).toBeUndefined();
    expect(JSON.stringify(core)).not.toContain('andrei.exemplaru@example.org');
    expect(JSON.stringify(core)).not.toContain('Andrei Exemplaru');
    expect(record(values['pastor'])['name']).toBe('Andrei Exemplaru');
    expect(record(values['pastor'])['email']).toBe('andrei.exemplaru@example.org');
  });

  test('health: the medical answers apart from core; the emergency contact in core, its phone in E.164', () => {
    const values = accepted(
      check(
        'health',
        withValue(complete('health'), 'medical', { hasNeeds: true, allergies: 'Polen.' }),
      ),
    );
    const core = record(values['core']);
    expect(core['medical']).toBeUndefined();
    expect(JSON.stringify(core)).not.toContain('Polen.');
    expect(record(values['medical'])['allergies']).toBe('Polen.');
    expect(record(core['emergency'])['name']).toBe('Maria Exemplescu');
    expect(record(core['emergency'])['phone']).toBe('+40733555012');
  });

  test("guardian: the guardian's group apart from core, never in it", () => {
    const values = accepted(check('guardian', complete('guardian')));
    expect(JSON.stringify(record(values['core']))).not.toContain('elena.exemplescu@example.org');
    expect(record(values['guardian'])['name']).toBe('Elena Exemplescu');
    expect(record(values['guardian'])['email']).toBe('elena.exemplescu@example.org');
    expect(record(values['guardian'])['locale']).toBe('ro');
  });

  test('dependents: the list apart, the yes in core', () => {
    const values = accepted(check('dependents', complete('dependents')));
    expect(record(values['core'])['hasDependents']).toBe(true);
    expect(values['dependents']).toEqual([{ name: 'Ana Exemplescu', age: 7, tshirtSize: '7-8' }]);
  });

  test('consents: privacy and conduct ticked, photo answered no, newsletter not given', () => {
    accepted(check('consents', complete('consents')));
    const answers = { privacy: true, conduct: true };
    accepted(check('consents', { consents: { ...answers, photo: true, newsletter: true } }));
    accepted(check('consents', { consents: { ...answers, photo: false, newsletter: false } }));
  });
});

/** Each text with a limit: the step, the path, the most code points, and whether lines are allowed. */
const LIMITS: readonly [step: string, path: string, most: number, lines: boolean, base?: Input][] =
  [
    ['about', 'givenName', 100, false],
    ['about', 'familyName', 100, false],
    ['about', 'otherLanguage', 60, false, { ...COMPLETE['about'], languages: ['ro', 'other'] }],
    ['contact', 'city', 100, false],
    ['contact', 'postalAddress', 300, true],
    ['church', 'church', 120, false],
    ['church', 'pastor.name', 100, false],
    ['church', 'service', 2000, true],
    ['help', 'experienceChildren', 2000, true],
    ['help', 'earlierTrips', 2000, true],
    [
      'help',
      'helpDuringOther',
      100,
      false,
      { ...COMPLETE['help'], helpDuring: ['games', 'other'] },
    ],
    [
      'help',
      'helpBeforeOther',
      100,
      false,
      { ...COMPLETE['help'], helpBefore: ['prayer', 'other'] },
    ],
    ['help', 'serveWith', 500, true],
    ['help', 'preferredLocation', 120, false],
    [
      'health',
      'medical.needs',
      2000,
      true,
      withValue(COMPLETE['health'] ?? {}, 'medical.hasNeeds', true),
    ],
    [
      'health',
      'medical.allergies',
      2000,
      true,
      withValue(COMPLETE['health'] ?? {}, 'medical.hasNeeds', true),
    ],
    [
      'health',
      'medical.diet',
      2000,
      true,
      withValue(COMPLETE['health'] ?? {}, 'medical.hasNeeds', true),
    ],
    ['health', 'emergency.name', 100, false],
    ['health', 'emergency.relationship', 60, false],
    ['guardian', 'guardian.name', 100, false],
    ['guardian', 'guardian.relationship', 60, false],
    ['dependents', 'dependents.0.name', 100, false],
  ];

describe('test 1: the longest Romanian values at each limit, and one code point more', () => {
  test.each(LIMITS)('%s %s: %i code points pass', (step, path, most, lines, base) => {
    const text = lines ? romanianLines(most) : romanian(most);
    const values = accepted(check(step, withValue(base ?? complete(step), path, text)));
    expect(valueAt(values, path)).toBe(text);
  });

  test.each(LIMITS)(
    '%s %s: %i code points and one more is too_long',
    (step, path, most, lines, base) => {
      const text = lines ? romanianLines(most + 1) : romanian(most + 1);
      expectOnly(
        refused(check(step, withValue(base ?? complete(step), path, text))),
        path,
        'too_long',
      );
    },
  );

  test('a text over its limit is refused in draft mode too, alone in its step', () => {
    expectOnly(
      refused(check('about', { givenName: romanian(101) }, 'draft')),
      'givenName',
      'too_long',
    );
    expectOnly(
      refused(check('church', { service: romanianLines(2001) }, 'draft')),
      'service',
      'too_long',
    );
  });

  test('a limit counts code points, not UTF-16 units or bytes', () => {
    // A letter outside the basic plane is two UTF-16 units and four bytes, and one code point.
    const name = `${romanian(99)}𝒜`;
    expect(Array.from(name)).toHaveLength(100);
    expect(name.length).toBe(101);
    const values = accepted(check('about', withValue(complete('about'), 'givenName', name)));
    expect(record(values['core'])['givenName']).toBe(name);
  });
});

/** One-line fields and fields that take lines, one of each group. */
const ONE_LINE: readonly [step: string, path: string][] = [
  ['about', 'givenName'],
  ['contact', 'city'],
  ['church', 'church'],
  ['church', 'pastor.name'],
  ['health', 'emergency.name'],
  ['guardian', 'guardian.name'],
  ['dependents', 'dependents.0.name'],
];
/** The names of people. */
const NAMES: readonly [step: string, path: string][] = [
  ['about', 'givenName'],
  ['about', 'familyName'],
  ['church', 'pastor.name'],
  ['health', 'emergency.name'],
  ['guardian', 'guardian.name'],
  ['dependents', 'dependents.0.name'],
];
const MANY_LINES: readonly [step: string, path: string][] = [
  ['contact', 'postalAddress'],
  ['church', 'service'],
  ['help', 'experienceChildren'],
];

describe('test 1: what a text may not hold', () => {
  test.each([...ONE_LINE, ...MANY_LINES])('%s %s: the start of a tag is markup', (step, path) => {
    expectOnly(
      refused(check(step, withValue(complete(step), path, 'Ioana <b>Exemplescu</b>'))),
      path,
      'markup',
    );
  });

  // docs/hardening.md, H7: these names begin an email to an address nobody has proven.
  test.each(NAMES)('%s %s: an address of the web or of email is no name', (step, path) => {
    for (const address of [
      'your parcel waits at www.example.com',
      'WWW.example',
      'example.com',
      'example1.com',
      'https://example',
      'https://example.com/parcel',
      'write to parcel@example',
      'exam\u00adple.\u200bcom',
      'example\uff0ecom',
      'Ma.Teresa',
    ]) {
      for (const mode of ['draft', 'submit'] as const) {
        expectOnly(
          refused(check(step, withValue(complete(step), path, address), mode)),
          path,
          'not_a_name',
        );
      }
    }
    for (const name of [
      'Ma. Teresa',
      'M.ª Teresa',
      'J.R. Example',
      'St. John',
      'O’Brien',
      "O'Brien",
      'Ana-Maria',
      'Ștefan cel Mic',
      'Ana.',
    ]) {
      accepted(check(step, withValue(complete(step), path, name)));
    }
  });

  test.each([...ONE_LINE, ...MANY_LINES])('%s %s: a control character', (step, path) => {
    for (const text of [
      'Ioana\u0007Exemplescu',
      'Ioana\u0000Exemplescu',
      'Ioana\u001bExemplescu',
    ]) {
      expectOnly(
        refused(check(step, withValue(complete(step), path, text))),
        path,
        'control_character',
      );
    }
  });

  test.each([...ONE_LINE, ...MANY_LINES])('%s %s: a direction control', (step, path) => {
    for (const text of [
      'Ioana \u202eExemplescu',
      'Ioana \u2066Exemplescu\u2069',
      'Ioana\u202dExemplescu',
    ]) {
      expectOnly(
        refused(check(step, withValue(complete(step), path, text))),
        path,
        'control_character',
      );
    }
  });

  test.each([...ONE_LINE, ...MANY_LINES])('%s %s: a direction mark', (step, path) => {
    for (const text of [
      'Ioana\u200eExemplescu',
      'Ioana\u200fExemplescu',
      'Ioana\u061cExemplescu',
    ]) {
      expectOnly(
        refused(check(step, withValue(complete(step), path, text))),
        path,
        'control_character',
      );
    }
  });

  test.each(ONE_LINE)('%s %s: a line or paragraph separator in a one-line field', (step, path) => {
    for (const text of ['Ioana\u2028Exemplescu', 'Ioana\u2029Exemplescu']) {
      expectOnly(
        refused(check(step, withValue(complete(step), path, text))),
        path,
        'control_character',
      );
    }
  });

  test.each(ONE_LINE)('%s %s: a line break in a one-line field', (step, path) => {
    for (const text of ['Ioana\nExemplescu', 'Ioana\r\nExemplescu']) {
      expectOnly(
        refused(check(step, withValue(complete(step), path, text))),
        path,
        'control_character',
      );
    }
  });

  test.each(MANY_LINES)('%s %s: a line break where lines are allowed', (step, path) => {
    const text = 'Primul rând al textului.\nAl doilea rând al textului.';
    const values = accepted(check(step, withValue(complete(step), path, text)));
    expect(valueAt(values, path)).toBe(text);
  });

  test.each([
    ['about', 'givenName', 'a < b'],
    ['church', 'service', 'Cei mici: a < b, dar b < c.'],
    ['church', 'pastor.name', 'a < b'],
  ] as const)('%s %s: keeps a lone "<" that starts no tag', (step, path, text) => {
    const values = accepted(check(step, withValue(complete(step), path, text)));
    expect(valueAt(values, path)).toBe(text);
  });

  test('a value of the wrong type', () => {
    expectOnly(
      refused(check('about', withValue(complete('about'), 'givenName', 42))),
      'givenName',
      'wrong_type',
    );
  });
});

describe('test 1: dates, phones, emails and numbers', () => {
  test('a birth date from 1900-01-01 to the start date, both ends included', () => {
    for (const birthDate of ['1900-01-01', '2026-07-06', '2010-02-28']) {
      accepted(check('about', { ...complete('about'), birthDate }));
    }
    for (const birthDate of ['1899-12-31', '2026-07-07', '2030-01-01']) {
      expectOnly(
        refused(check('about', { ...complete('about'), birthDate })),
        'birthDate',
        'out_of_range',
      );
    }
  });

  test('a birth date that names no calendar day', () => {
    for (const birthDate of [
      '2025-02-29',
      '2001-13-01',
      '2001-04-31',
      '12/04/1998',
      '1998-4-12',
      'ieri',
    ]) {
      expectOnly(
        refused(check('about', { ...complete('about'), birthDate })),
        'birthDate',
        'not_a_date',
      );
    }
  });

  test('a phone with a letter, or too few or too many digits, is not_a_phone', () => {
    for (const phone of ['+40722l23456', '+4072212', '+4072212345678901', '+0722123456']) {
      const input = withValue(complete('contact'), 'phone', phone);
      expectOnly(refused(check('contact', input)), 'phone', 'not_a_phone');
    }
  });

  test('ruling 78: a national number without a country is the fault of the country, in each group', () => {
    const typed = [
      ['contact', ''],
      ['church', 'pastor.'],
      ['health', 'emergency.'],
      ['guardian', 'guardian.'],
    ] as const;
    for (const [step, prefix] of typed) {
      for (const mode of ['draft', 'submit'] as const) {
        const without = (phone: string): Input =>
          withValue(
            withValue(complete(step), `${prefix}phoneCountry`, ''),
            `${prefix}phone`,
            phone,
          );
        expect(refused(check(step, without('0722 123 999'), mode)), `${step} ${mode}`).toEqual([
          { field: `${prefix}phoneCountry`, code: 'required' },
        ]);
        // A number typed with its + names its own country.
        accepted(check(step, without('+40 722 123 999'), mode));
        // With a country chosen, a number that cannot be one is the number's own fault.
        const chosen = withValue(without('12'), `${prefix}phoneCountry`, 'RO');
        expect(refused(check(step, chosen, mode)), `${step} ${mode}`).toEqual([
          { field: `${prefix}phone`, code: 'not_a_phone' },
        ]);
      }
    }
  });

  test("the emergency contact's phone may not be the applicant's own", () => {
    const own = withValue(complete('health'), 'emergency.phone', '+40722123456');
    expectOnly(refused(check('health', own)), 'emergency.phone', 'same_phone');
    // Without the applicant's own phone among the facts, there is nothing to compare.
    accepted(check('health', own, 'submit', { startsOn: FACTS.startsOn, given: FACTS.given }));
  });

  test("the guardian's phone may be the applicant's own: a family with one phone applies", () => {
    for (const reach of ['+40722123456', '0722 123 456']) {
      const guardian = { name: 'Elena Exemplescu', relationship: 'mamă', locale: 'ro', reach };
      accepted(check('guardian', { guardian: { ...guardian, phoneCountry: 'RO' } }));
    }
  });

  test("an email of the pastor's or the guardian's out of form", () => {
    for (const email of [
      'andrei.example.org',
      'andrei@',
      'andrei @example.org',
      'andreî@example.org',
    ]) {
      expectOnly(
        refused(check('church', withValue(complete('church'), 'pastor.email', email))),
        'pastor.email',
        'not_an_email',
      );
      expectOnly(
        refused(check('guardian', withValue(complete('guardian'), 'guardian.email', email))),
        'guardian.email',
        'not_an_email',
      );
    }
  });

  test("a dependent's age from 0 to 17", () => {
    for (const [age, size] of [
      [0, ''],
      [17, 'm'],
    ] as const) {
      const child = withValue(complete('dependents'), 'dependents.0.age', age);
      accepted(check('dependents', withValue(child, 'dependents.0.tshirtSize', size)));
    }
    for (const age of [18, -1]) {
      const input = withValue(complete('dependents'), 'dependents.0.age', age);
      expectOnly(refused(check('dependents', input)), 'dependents.0.age', 'out_of_range');
    }
  });

  test('the T-shirt of a child is asked for by the age: none under 2, the one of the age to 14, an adult one after', () => {
    const child = (age: number, tshirtSize?: string) => {
      const row = { name: 'Ema Example', age, ...(tshirtSize === undefined ? {} : { tshirtSize }) };
      const checked = check('dependents', { hasDependents: true, dependents: [row] });
      return checked.ok ? checked.values.dependents : checked.errors;
    };
    const kept = (age: number, tshirtSize?: string) => [
      { name: 'Ema Example', age, ...(tshirtSize === undefined ? {} : { tshirtSize }) },
    ];
    const size = 'dependents.0.tshirtSize';
    expect(child(1)).toEqual(kept(1));
    // What a page without a script posts beside such an age is passed over.
    expect(child(0, '2-4')).toEqual(kept(0));
    for (const [age, own] of [
      [2, '2-4'],
      [5, '5-6'],
      [8, '7-8'],
      [9, '9-11'],
      [14, '12-14'],
    ] as const) {
      expect(child(age)).toEqual(kept(age, own));
    }
    expect(child(5, '7-8')).toEqual(kept(5, '7-8'));
    expect(child(5, 'xl')).toEqual([{ field: size, code: 'unknown_option' }]);
    expect(child(16)).toEqual([{ field: size, code: 'required' }]);
    expect(child(16, '12-14')).toEqual([{ field: size, code: 'unknown_option' }]);
    expect(child(16, 's')).toEqual(kept(16, 's'));
  });

  test('six dependents at most', () => {
    const one = { name: 'Ana Exemplescu', age: 7, tshirtSize: '7-8' };
    const six = { hasDependents: true, dependents: Array.from({ length: 6 }, () => ({ ...one })) };
    accepted(check('dependents', six));
    const seven = {
      hasDependents: true,
      dependents: Array.from({ length: 7 }, () => ({ ...one })),
    };
    expectOnly(refused(check('dependents', seven)), 'dependents', 'too_many');
  });
});

describe('test 1: an option outside its list', () => {
  test.each([
    ['about', 'languages', ['ro', 'xx']],
    ['about', 'languages', ['RO']],
    ['about', 'tshirtSize', 'xxxxl'],
    ['about', 'tshirtSize', 'M'],
    ['about', 'tshirtFit', 'loose'],
    ['contact', 'country', 'XK'],
    ['contact', 'country', 'ro'],
    ['help', 'helpDuring', ['games', 'flying']],
    ['help', 'helpBefore', ['cooking']],
    ['guardian', 'guardian.locale', 'fr'],
    ['dependents', 'dependents.0.tshirtSize', 'xl'],
  ] as const)('%s %s: %j is unknown_option', (step, path, value) => {
    expectOnly(
      refused(check(step, withValue(complete(step), path, value))),
      path,
      'unknown_option',
    );
  });

  test('every option of each list is taken', () => {
    const languages = ['ro', 'en', 'es', 'ru', 'uk', 'fr', 'de', 'it', 'hu', 'other'];
    accepted(check('about', { ...complete('about'), languages, otherLanguage: 'Limba exemplu' }));
    for (const tshirtSize of ['xs', 's', 'm', 'l', 'xl', 'xxl', 'xxxl']) {
      accepted(check('about', { ...complete('about'), tshirtSize }));
    }
    for (const tshirtFit of ['fitted', 'straight']) {
      accepted(check('about', { ...complete('about'), tshirtFit }));
    }
    const helpDuring = [
      'teach_lessons',
      'teach_verses',
      'crafts',
      'sports',
      'games',
      'songs',
      'counsel_children',
      'chapel',
      'other',
    ];
    const helpBefore = [
      'prayer',
      'games',
      'skits',
      'training_others',
      'fundraising',
      'donations',
      'other',
    ];
    accepted(
      check('help', {
        ...complete('help'),
        helpDuring,
        helpDuringOther: 'Altceva exemplu',
        helpBefore,
        helpBeforeOther: 'Altceva exemplu',
      }),
    );
    for (const size of ['2-4', '5-6', '7-8', '9-11', '12-14']) {
      accepted(
        check('dependents', withValue(complete('dependents'), 'dependents.0.tshirtSize', size)),
      );
    }
    for (const locale of ['en', 'ro', 'es']) {
      accepted(check('guardian', withValue(complete('guardian'), 'guardian.locale', locale)));
    }
  });
});

describe('test 1: draft mode accepts a step with nothing but one field', () => {
  test.each([
    ['about', { givenName: 'Ioana' }],
    ['about', { birthDate: '1998-04-12' }],
    ['contact', { city: 'Satul Exemplu' }],
    ['contact', { phone: '+40722123456' }],
    ['church', { church: 'Biserica Exemplu' }],
    ['help', { experienceChildren: 'Am condus jocuri pentru cei mici.' }],
    ['health', { medical: { hasNeeds: false } }],
    ['dependents', { hasDependents: false }],
    ['consents', { consents: { privacy: true } }],
  ] as const)('%s %j', (step, input) => {
    accepted(check(step, input, 'draft'));
  });

  test.each(Object.keys(COMPLETE))('%s with nothing at all', (step) => {
    accepted(check(step, {}, 'draft'));
  });

  test('the same single field is refused in submit mode, naming what is missing', () => {
    expect(refused(check('about', { givenName: 'Ioana' }, 'submit')).length).toBeGreaterThan(0);
  });
});

describe('test 1: submit mode names each missing required field', () => {
  test.each([
    [
      'about',
      { givenName: 'Ioana' },
      ['familyName', 'birthDate', 'languages', 'tshirtSize', 'tshirtFit'],
    ],
    ['contact', {}, ['phone', 'country', 'city']],
    ['church', {}, ['church', 'pastor']],
    ['help', {}, ['helpDuring']],
    ['health', {}, ['medical.hasNeeds', 'emergency']],
    ['guardian', {}, ['guardian']],
    ['dependents', {}, ['hasDependents']],
    ['consents', { consents: {} }, ['consents.privacy', 'consents.conduct', 'consents.photo']],
  ] as const)('%s %j: required %j', (step, input, missing) => {
    const errors = refused(check(step, input, 'submit'));
    for (const path of missing) expectSome(errors, path, 'required');
    for (const error of errors) expect(error.code, error.field).toBe('required');
    // Every error names a field that was asked for.
    for (const error of errors) {
      expect(
        missing.some((path) => names(error.field, path)),
        error.field,
      ).toBe(true);
    }
  });

  // docs/slices/P1-19.md, "What is asked": what waits behind "Add more about you" is not asked for to send.
  test('the service, the experience, the trips and the help before are not required', () => {
    const { church, pastor } = complete('church');
    accepted(check('church', { church, pastor }));
    accepted(check('help', { helpDuring: ['games'] }));
  });

  test('an optional field is not required: postal address, serve with, preferred location, newsletter', () => {
    const contact = complete('contact');
    delete contact['postalAddress'];
    accepted(check('contact', contact));
    accepted(check('help', complete('help')));
    accepted(check('consents', { consents: { privacy: true, conduct: true, photo: true } }));
  });

  test('each missing field of the emergency contact', () => {
    const errors = refused(check('health', { medical: { hasNeeds: false }, emergency: {} }));
    expectSome(errors, 'emergency.name', 'required');
    expectSome(errors, 'emergency.relationship', 'required');
    expectSome(errors, 'emergency.phone', 'required');
  });

  test('the other language, and the other help, are required when other is ticked', () => {
    expectOnly(
      refused(check('about', { ...complete('about'), languages: ['ro', 'other'] })),
      'otherLanguage',
      'required',
    );
    expectOnly(
      refused(check('help', { ...complete('help'), helpDuring: ['other'] })),
      'helpDuringOther',
      'required',
    );
    // The help before the mission is optional, and so is its text (docs/slices/P1-19.md).
    accepted(check('help', { ...complete('help'), helpBefore: ['other'] }));
  });

  test('medical needs answered yes ask for at least one text', () => {
    const errors = refused(
      check('health', withValue(complete('health'), 'medical', { hasNeeds: true })),
    );
    expect(errors.length).toBeGreaterThan(0);
    for (const error of errors) {
      expect(error.code).toBe('required');
      expect(names(error.field, 'medical'), error.field).toBe(true);
    }
    for (const text of ['needs', 'allergies', 'diet']) {
      accepted(
        check(
          'health',
          withValue(complete('health'), 'medical', { hasNeeds: true, [text]: 'Exemplu.' }),
        ),
      );
    }
  });

  test('privacy and conduct must be ticked, not answered no', () => {
    const input = complete('consents');
    expectSome(
      refused(check('consents', withValue(input, 'consents.privacy', false))),
      'consents.privacy',
    );
    expectSome(
      refused(check('consents', withValue(input, 'consents.conduct', false))),
      'consents.conduct',
    );
    // In draft mode an unticked box is only a box not yet ticked.
    accepted(check('consents', { consents: { privacy: false } }, 'draft'));
  });
});

describe('test 1: a field the step does not have', () => {
  test.each([
    ['about', 'favouriteColour', 'albastru'],
    ['contact', 'givenName', 'Ioana'],
    ['church', 'guardian', { name: 'Elena Exemplescu' }],
    ['health', 'pastor', { name: 'Andrei Exemplaru' }],
    ['consents', 'marketing', true],
    ['review', 'givenName', 'Ioana'],
  ] as const)('%s with %s is unknown_field', (step, key, value) => {
    const base = step === 'review' ? {} : complete(step);
    for (const mode of ['draft', 'submit'] as const) {
      expectOnly(refused(check(step, { ...base, [key]: value }, mode)), key, 'unknown_field');
    }
  });

  test('a field unknown inside a group', () => {
    const input = withValue(complete('church'), 'pastor.address', 'Strada Exemplului 2');
    expectSome(refused(check('church', input)), 'pastor', 'unknown_field');
    const consents = withValue(complete('consents'), 'consents.marketing', true);
    expectSome(refused(check('consents', consents)), 'consents', 'unknown_field');
  });
});

describe("test 1: the pastor's and the guardian's groups in submit mode", () => {
  const EMPTY_PASTOR = { name: '', email: '' };
  const EMPTY_GUARDIAN = { name: '', relationship: '', email: '', locale: '' };

  test("an empty pastor's group passes when a complete one stands, and keeps it", () => {
    for (const pastor of [undefined, EMPTY_PASTOR]) {
      const input: Input = { ...complete('church'), pastor };
      if (pastor === undefined) delete input['pastor'];
      const values = accepted(check('church', input, 'submit', GIVEN));
      expect(values['pastor'], JSON.stringify(pastor)).toBeUndefined();
    }
  });

  test("an empty pastor's group is required when none stands", () => {
    for (const pastor of [undefined, EMPTY_PASTOR]) {
      const input: Input = { ...complete('church'), pastor };
      if (pastor === undefined) delete input['pastor'];
      const errors = refused(check('church', input, 'submit', FACTS));
      expect(errors.length, JSON.stringify(pastor)).toBeGreaterThan(0);
      for (const error of errors) {
        expect(error.code).toBe('required');
        expect(names(error.field, 'pastor'), error.field).toBe(true);
      }
    }
  });

  test("a pastor's group with one field typed is checked whole, even when one stands", () => {
    for (const facts of [FACTS, GIVEN]) {
      // A name alone: a phone or an email is wanted.
      const nameOnly = refused(
        check(
          'church',
          { ...complete('church'), pastor: { name: 'Andrei Exemplaru' } },
          'submit',
          facts,
        ),
      );
      expect(nameOnly.length).toBeGreaterThan(0);
      for (const error of nameOnly) {
        expect(error.code).toBe('required');
        expect(names(error.field, 'pastor'), error.field).toBe(true);
      }
      // An email alone: the name is wanted.
      const emailOnly = refused(
        check(
          'church',
          { ...complete('church'), pastor: { email: 'andrei.exemplaru@example.org' } },
          'submit',
          facts,
        ),
      );
      expectSome(emailOnly, 'pastor.name', 'required');
    }
  });

  test("a pastor's name with a phone, or with an email, is complete", () => {
    const church = complete('church');
    const pastor = record(church['pastor']);
    accepted(
      check('church', { ...church, pastor: { name: pastor['name'], phone: pastor['phone'] } }),
    );
    accepted(
      check('church', { ...church, pastor: { name: pastor['name'], email: pastor['email'] } }),
    );
  });

  test("an empty guardian's group passes when a complete one stands, and keeps it", () => {
    for (const guardian of [undefined, EMPTY_GUARDIAN]) {
      const input: Input = guardian === undefined ? {} : { guardian };
      const values = accepted(check('guardian', input, 'submit', GIVEN));
      expect(values['guardian'], JSON.stringify(guardian)).toBeUndefined();
    }
  });

  test("an empty guardian's group is required when none stands", () => {
    for (const guardian of [undefined, EMPTY_GUARDIAN]) {
      const input: Input = guardian === undefined ? {} : { guardian };
      const errors = refused(check('guardian', input, 'submit', FACTS));
      expect(errors.length, JSON.stringify(guardian)).toBeGreaterThan(0);
      for (const error of errors) {
        expect(error.code).toBe('required');
        expect(names(error.field, 'guardian'), error.field).toBe(true);
      }
    }
  });

  test("a guardian's group with one field typed is checked whole, even when one stands", () => {
    for (const facts of [FACTS, GIVEN]) {
      const errors = refused(
        check('guardian', { guardian: { name: 'Elena Exemplescu' } }, 'submit', facts),
      );
      expectSome(errors, 'guardian.relationship', 'required');
      for (const error of errors) {
        expect(error.code).toBe('required');
        expect(names(error.field, 'guardian'), error.field).toBe(true);
      }
    }
  });

  test('a guardian with a phone and no email, or an email and no phone, is complete', () => {
    const guardian = record(complete('guardian')['guardian']);
    const withoutEmail = { ...guardian };
    delete withoutEmail['email'];
    const withoutPhone = { ...guardian };
    delete withoutPhone['phone'];
    accepted(check('guardian', { guardian: withoutEmail }));
    accepted(check('guardian', { guardian: withoutPhone }));
    const neither = { ...withoutEmail };
    delete neither['phone'];
    expectSome(refused(check('guardian', { guardian: neither })), 'guardian', 'required');
  });

  test('a complete group replaces the one that stands: it is given back to be sealed', () => {
    const church = accepted(check('church', complete('church'), 'submit', GIVEN));
    expect(record(church['pastor'])['name']).toBe('Andrei Exemplaru');
    const guardian = accepted(check('guardian', complete('guardian'), 'submit', GIVEN));
    expect(record(guardian['guardian'])['name']).toBe('Elena Exemplescu');
  });
});

describe('test 1: what a step keeps of its answers', () => {
  test('a ticked box posted as on, yes or true is ticked; off, no, false or nothing is not', () => {
    for (const ticked of ['on', 'yes', 'true', ' on ']) {
      const values = accepted(
        check('consents', { consents: { privacy: ticked, conduct: ticked, photo: 'no' } }),
      );
      expect(record(record(values['core'])['consents']), ticked).toMatchObject({
        privacy: true,
        conduct: true,
      });
    }
    for (const unticked of ['off', 'no', 'false', '']) {
      const values = accepted(check('consents', { consents: { newsletter: unticked } }, 'draft'));
      expect(record(record(values['core'])['consents'])['newsletter'], unticked).toBe(false);
    }
    const values = accepted(check('consents', { consents: { newsletter: 'on' } }, 'draft'));
    expect(record(record(values['core'])['consents'])['newsletter']).toBe(true);
  });

  test("the pastor's and the guardian's email is kept trimmed and in lower case", () => {
    const church = accepted(
      check(
        'church',
        withValue(complete('church'), 'pastor.email', '  Pastor.Example@Example.ORG '),
      ),
    );
    expect(record(church['pastor'])['email']).toBe('pastor.example@example.org');
    const guardian = accepted(
      check(
        'guardian',
        withValue(complete('guardian'), 'guardian.email', 'Guardian.EXAMPLE@example.org'),
      ),
    );
    expect(record(guardian['guardian'])['email']).toBe('guardian.example@example.org');
  });

  test("a pastor's group saved in draft mode is complete only when it would pass submit mode", () => {
    const nameOnly = accepted(check('church', { pastor: { name: 'Pastor Example' } }, 'draft'));
    expect(record(nameOnly['pastor'])['name']).toBe('Pastor Example');
    expect(record(nameOnly['complete'])['pastor']).toBe(false);
    const withEmail = accepted(
      check('church', { pastor: { name: 'Pastor Example', email: 'pastor@example.org' } }, 'draft'),
    );
    expect(record(withEmail['complete'])['pastor']).toBe(true);
    const submitted = accepted(check('church', complete('church'), 'submit'));
    expect(record(submitted['complete'])['pastor']).toBe(true);
  });

  test('medical needs answered no keep none of the three texts typed under them', () => {
    for (const mode of ['draft', 'submit'] as const) {
      const values = accepted(
        check(
          'health',
          withValue(complete('health'), 'medical', {
            hasNeeds: false,
            needs: 'Example need.',
            allergies: 'Example allergy.',
            diet: 'Example diet.',
          }),
          mode,
        ),
      );
      expect(values['medical'], mode).toEqual({ hasNeeds: false });
      expect(JSON.stringify(values), mode).not.toContain('Example need.');
    }
    // Answered yes, the same texts are kept.
    const yes = accepted(
      check(
        'health',
        withValue(complete('health'), 'medical', { hasNeeds: true, diet: 'Example diet.' }),
      ),
    );
    expect(record(yes['medical'])['diet']).toBe('Example diet.');
  });

  test('dependents answered no give an empty list, so that every dependent is removed', () => {
    const rows = [{ name: 'Child Example', age: 7, tshirtSize: '7-8' }];
    for (const mode of ['draft', 'submit'] as const) {
      for (const dependents of [rows, []]) {
        const values = accepted(check('dependents', { hasDependents: false, dependents }, mode));
        expect(record(values['core'])['hasDependents'], mode).toBe(false);
        expect(values['dependents'], `${mode} ${String(dependents.length)}`).toEqual([]);
      }
      const values = accepted(check('dependents', { hasDependents: false }, mode));
      expect(values['dependents'], mode).toEqual([]);
    }
  });
});
