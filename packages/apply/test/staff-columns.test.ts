/**
 * Acceptance test 2 of docs/slices/P1-13.md (decisions 6 and 21): the columns of the staff table and of an
 * export. None names a C3 value or says that one exists. The C3 fields are read from `FIELDS` of
 * `packages/apply/src/fields.ts`: the pastor's and the guardian's, which are never drawn back, and the
 * medical group; the internal notes and the answers marked sensitive are no field of the form and are named
 * here.
 */
import { describe, expect, test } from 'vitest';

import { FIELDS } from '../src/fields.ts';
import { COLUMNS } from '../src/staff/columns.ts';
import { EXPORT_COLUMNS } from '../src/staff/export.ts';

/** Decision 6, row by row: the key, whether it is shown by default, whether it sorts. */
const DECISION_6: readonly (readonly [string, boolean, boolean])[] = [
  ['name', true, true],
  ['status', true, true],
  ['season', true, true],
  ['region', true, true],
  ['country', true, true],
  ['city', false, true],
  ['church', true, true],
  ['age', true, true],
  ['flags', true, false],
  ['submitted', true, true],
  ['changed', false, true],
  ['languages', false, false],
  ['tshirt', false, false],
  ['email', false, false],
  ['phone', false, false],
];

/** A key or a field's name as its letters and digits alone: `pastor.phoneCountry` is `pastorphonecountry`. */
function letters(name: string): string {
  return name.toLowerCase().replaceAll(/[^a-z0-9]/g, '');
}

/** The C3 fields of the form: what is never drawn back, and the medical group. */
const SEALED_FIELDS = FIELDS.filter(
  (field) => !field.drawnBack || field.name.startsWith('medical.'),
).map((field) => field.name);

/** The groups those fields are of: `pastor`, `guardian`, `medical`. */
const SEALED_GROUPS = [...new Set(SEALED_FIELDS.map((name) => name.split('.')[0] ?? name))];

/** What a column of the same data would be named by, beside the groups. */
const OTHER_WORDS = ['health', 'allerg', 'diet', 'needs', 'sensitive', 'note', 'evidence'];

/** What is wrong with a key: the C3 field, the group or the word it names; nothing for one that may stand. */
function sealedNamesIn(key: string): string[] {
  const plain = letters(key);
  const fields = SEALED_FIELDS.filter((name) => plain === letters(name));
  // Whether a guardian's consent is in force is a fact of the application (decisions 6 and 21), and the one
  // thing a column says of a guardian.
  const consent = plain.includes('guardian') && plain.includes('consent');
  const words = [...SEALED_GROUPS, ...OTHER_WORDS].filter(
    (word) => plain.includes(word) && !(word === 'guardian' && consent),
  );
  return [...fields, ...words];
}

describe('2. the C3 fields the columns are held against', () => {
  test('are the pastor, the guardian and the medical group, and adding a sealed field adds to them', () => {
    expect([...SEALED_GROUPS].sort()).toEqual(['guardian', 'medical', 'pastor']);
    expect(SEALED_FIELDS).toHaveLength(14);
  });

  test('the comparison finds a column of each of them', () => {
    for (const name of SEALED_FIELDS) {
      expect(sealedNamesIn(name.replaceAll('.', '_')), name).not.toEqual([]);
    }
    for (const key of ['has_medical_needs', 'pastor', 'guardian_phone', 'notes', 'note_count']) {
      expect(sealedNamesIn(key), key).not.toEqual([]);
    }
    expect(sealedNamesIn('guardian_consent')).toEqual([]);
    expect(sealedNamesIn('phone')).toEqual([]);
  });
});

describe('2. COLUMNS', () => {
  test('is the list of decision 6, the name first', () => {
    expect(COLUMNS[0].key).toBe('name');
    const rows = COLUMNS.map(({ key, default: shown, sorts }) => [key, shown, sorts]);
    expect(rows).toHaveLength(DECISION_6.length);
    expect(rows).toEqual(expect.arrayContaining(DECISION_6.map((row) => [...row])));
  });

  test('names no C3 value', () => {
    for (const { key } of COLUMNS) expect(sealedNamesIn(key), key).toEqual([]);
  });
});

describe('2. EXPORT_COLUMNS', () => {
  const keys = EXPORT_COLUMNS.map((column) => column.key as string);

  test('names no C3 value', () => {
    expect(keys.length).toBeGreaterThan(COLUMNS.length);
    for (const key of keys) expect(sealedNamesIn(key), key).toEqual([]);
  });

  test('holds each key once, in a form a record takes, and no more than one export may hold', () => {
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBeLessThanOrEqual(75);
    for (const key of keys) expect(key).toMatch(/^[a-z][a-z0-9_]{0,59}$/);
  });

  test('starts from the columns of the table, the name in its two parts', () => {
    const plain = keys.map(letters);
    for (const [key] of DECISION_6) {
      if (key === 'name') continue;
      expect(
        plain.some((one) => one.startsWith(key)),
        key,
      ).toBe(true);
    }
    expect(plain).toContain('givenname');
    expect(plain).toContain('familyname');
  });

  test('gives the age and the number of dependents as numbers, the days as dates, the phones as texts', () => {
    const typeOf = (key: string): string | undefined =>
      EXPORT_COLUMNS.find((column) => letters(column.key) === key)?.type;
    expect(typeOf('age')).toBe('number');
    expect(typeOf('birthdate')).toBe('date');
    expect(typeOf('submitted')).toBe('date');
    expect(typeOf('phone')).toBe('text');
    expect(typeOf('familyname')).toBe('text');
    expect(EXPORT_COLUMNS.filter((column) => column.type === 'number').length).toBeGreaterThan(1);
  });
});
