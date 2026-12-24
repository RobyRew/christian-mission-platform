// docs/slices/P1-19.md, the parts of the form's script that touch no page (src/components/apply/one/pure.ts):
// what the device's draft leaves out and for how long it lasts (rule 2), the birth date, the number typed with
// its `+`, the digits of a code. Every name, address and number is invented.
import { describe, expect, test } from 'vitest';

import { isMinor } from '../../../packages/apply/src/age.ts';
import { FIELDS } from '../../../packages/apply/src/fields.ts';
import {
  besideCode,
  countryOfTyped,
  dayOf,
  digitsOf,
  DRAFT_LIFE_MS,
  draftOf,
  DRAFT_PREFIX,
  dropDraft,
  endsCode,
  isKept,
  isRedrawn,
  isUnderAge,
  isWritten,
  looksLikeEmail,
  looksLikePhone,
  looksLikeReach,
  readDraft,
} from '../src/components/apply/one/pure.ts';

const NOW = Date.UTC(2027, 0, 10);

/** One post of the form with something in every field, the ones of other people among them. */
const TYPED: readonly (readonly [string, unknown])[] = [
  ['token', 'example-token'],
  ['texts', 'a b c d'],
  ['website', ''],
  ['givenName', 'Ana'],
  ['email', 'ana@example.org'],
  ['birthDate.day', '14'],
  ['languages', 'ro'],
  ['languages', 'en'],
  ['pastor.name', 'Pavel Example'],
  ['pastor.reach', 'pastor@example.org'],
  ['guardian.name', 'Gina Example'],
  ['guardian.relationshipOther', 'aunt'],
  ['emergency.name', 'Eva Example'],
  ['emergency.phone', '700000002'],
  ['emergency.phoneCountry', 'RO'],
  ['medical.hasNeeds', 'yes'],
  ['medical.needs', 'An invented allergy'],
  ['consents.photo', 'yes'],
  ['code', '123456'],
  ['challenge', 'example-challenge'],
  ['q.diet', 'An invented diet'],
  ['q.song', 'An invented song'],
  ['q.letter.file', new Blob(['example'])],
  ['city', ''],
];

describe('rule 2: what the device keeps of a form', () => {
  test('nothing of the health, the pastor, the guardian or the emergency contact is written', () => {
    const text = JSON.stringify(draftOf(TYPED, new Set(['q.diet']), NOW));
    for (const word of ['Pavel', 'pastor', 'Gina', 'aunt', 'Eva', '700000002', 'allergy']) {
      expect(text, word).not.toContain(word);
    }
    expect(text).not.toMatch(/medical|guardian|emergency/);
  });

  test('neither a sensitive question, nor a consent, nor what carries the post, nor a file', () => {
    expect(draftOf(TYPED, new Set(['q.diet']), NOW)).toEqual({
      at: NOW,
      fields: {
        givenName: ['Ana'],
        email: ['ana@example.org'],
        'birthDate.day': ['14'],
        languages: ['ro', 'en'],
        'q.song': ['An invented song'],
      },
    });
  });

  test('every field of the form that is sealed is left out, by its own entry', () => {
    const sealed = FIELDS.filter(
      ({ name, drawnBack }) => !drawnBack || /^(?:medical|emergency)\./.test(name),
    );
    expect(sealed.length).toBeGreaterThan(8);
    for (const { name } of sealed) expect(isKept(name), name).toBe(false);
  });

  test('lasts 14 days, and one out of form is none', () => {
    const text = JSON.stringify({ at: NOW, fields: { givenName: ['Ana'] } });
    expect(readDraft(text, NOW + DRAFT_LIFE_MS)?.fields).toEqual({ givenName: ['Ana'] });
    expect(readDraft(text, NOW + DRAFT_LIFE_MS + 1)).toBeUndefined();
    expect(readDraft(text, NOW - 1)).toBeUndefined();
    for (const bad of [null, '', 'null', '{}', '{"at":1}', '{"at":"1","fields":{}}']) {
      expect(readDraft(bad, NOW), String(bad)).toBeUndefined();
    }
  });

  test('is taken away by the season it was written for, and a browser without a storage has none', () => {
    const removed: string[] = [];
    dropDraft({ removeItem: (key) => removed.push(key) }, 'example-2027');
    dropDraft(undefined, 'example-2027');
    expect(removed).toEqual([`${DRAFT_PREFIX}example-2027`]);
  });

  test('the church and what is typed of other people are left out, and whether children come is not', () => {
    const kept = draftOf(
      [
        ['givenName', 'Ana'],
        ['church', 'An invented church'],
        ['service', 'Music'],
        ['serveWith', 'Ioana Example'],
        ['pastor.name', 'Example Pastor'],
        ['hasDependents', 'yes'],
        ['dependents.0.name', 'Mara'],
        ['dependents.0.age', '4'],
        ['dependents.0.tshirtSize', '4'],
      ],
      new Set(),
      NOW,
    );
    expect(kept.fields).toEqual({ givenName: ['Ana'], hasDependents: ['yes'] });
  });

  test('a draft that names a sealed field gives none of it back', () => {
    const text = JSON.stringify({ at: NOW, fields: { 'medical.needs': ['x'], city: ['Example'] } });
    expect(readDraft(text, NOW)?.fields).toEqual({ city: ['Example'] });
  });
});

describe('a refusal the page is told', () => {
  test('one that may follow a right code is said where the person is: a second post would find the code used', () => {
    for (const reason of ['suspended', 'held', 'failed'] as const) {
      expect(isRedrawn(reason), reason).toBe(false);
      expect(endsCode(reason), reason).toBe(true);
    }
    expect(isWritten('suspended') && isWritten('held')).toBe(true);
    expect(isWritten('failed')).toBe(false);
  });

  test('a code still to be typed stays through a limit of haste or the bot check', () => {
    for (const reason of ['fast', 'challenge', 'unreadable'] as const) {
      expect(isRedrawn(reason), reason).toBe(false);
      expect(endsCode(reason), reason).toBe(false);
    }
  });

  test('one whose token, texts, questions or answers are others needs the page drawn anew', () => {
    for (const reason of [
      'foreign',
      'again',
      'stale',
      'texts',
      'changed',
      'not-editable',
    ] as const) {
      expect(isRedrawn(reason), reason).toBe(true);
    }
  });
});

describe('the birth date and the age it gives', () => {
  test('the three fields make a day, none while one is empty, and no day that does not exist', () => {
    expect(dayOf('2010', '3', '4')).toBe('2010-03-04');
    expect(dayOf('2008', '02', '29')).toBe('2008-02-29');
    expect(dayOf('2010', '', '4')).toBeUndefined();
    for (const [year, month, day] of [
      ['2010', '2', '30'],
      ['10', '2', '3'],
      ['2010', '13', '3'],
      ['2010', '3', 'x'],
    ] as const) {
      expect(dayOf(year, month, day), `${year}-${month}-${day}`).toBeNull();
    }
  });

  test('a minor is who the server takes for one', () => {
    const first = '2027-07-10';
    for (const birth of ['2009-07-09', '2009-07-10', '2009-07-11', '1980-01-01', '2020-12-31']) {
      expect(isUnderAge(birth, first), birth).toBe(isMinor(birth, first));
    }
    for (const day of ['2027-02-28', '2027-03-01']) {
      expect(isUnderAge('2009-02-28', day), day).toBe(isMinor('2009-02-28', day));
      expect(isUnderAge('2008-02-29', day), day).toBe(isMinor('2008-02-29', day));
    }
  });
});

describe('numbers, addresses and codes', () => {
  test('a number typed with its + names its country, and keeps the one chosen that shares the code', () => {
    expect(countryOfTyped('+40 700 000 001', '')).toBe('RO');
    expect(countryOfTyped('+34600000001', 'RO')).toBe('ES');
    expect(countryOfTyped('+1 202 555 0100', 'CA')).toBe('CA');
    expect(countryOfTyped('0700 000 001', 'RO')).toBeUndefined();
    expect(countryOfTyped('+40', 'ES')).toBeUndefined();
  });

  test('beside its code a number does not say it twice, and one whose rest begins with 0 stays', () => {
    expect(besideCode('+40 700 000 001', '+40')).toBe('700 000 001');
    expect(besideCode('+39 06 0000 0001', '+39')).toBe('+39 06 0000 0001');
    expect(besideCode('+34600000001', '+40')).toBe('+34600000001');
    expect(besideCode('0700 000 001', '+40')).toBe('0700 000 001');
  });

  test('the shape of a phone, an address, and either of the two', () => {
    expect(looksLikePhone('0700 000 001', 'RO')).toBe(true);
    expect(looksLikePhone('0700 CALL', 'RO')).toBe(false);
    expect(looksLikeEmail('ana@example.org')).toBe(true);
    expect(looksLikeEmail('ana@example')).toBe(false);
    expect(looksLikeReach('+40 700 000 001')).toBe(true);
    expect(looksLikeReach('pastor@example.org')).toBe(true);
    expect(looksLikeReach('pastor@')).toBe(false);
    expect(looksLikeReach('Pavel')).toBe(false);
  });

  test('a code pasted with its spaces is its six digits', () => {
    expect(digitsOf(' 123 456 ')).toBe('123456');
    expect(digitsOf('1234567')).toBe('123456');
    expect(digitsOf('abc')).toBe('');
  });
});
