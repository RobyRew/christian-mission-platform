/**
 * Acceptance test 6 of docs/slices/P1-12.md (decision 18): a text of the message files is named
 * `text:<message key>@<the first 16 hex digits of the SHA-256 of the words shown>`, a published page
 * `page:<key>@<revision id>`; `TEXT_REF` takes both, as the column check of `consent.text_ref` in
 * `0021_application.sql` does.
 *
 * The words are invented consent texts in the three languages.
 */
import { createHash } from 'node:crypto';

import { describe, expect, test } from 'vitest';

import { pageRef, TEXT_REF, textRef } from '../src/consents.ts';

/** The column check of `consent.text_ref` in `0021_application.sql`, written as a JavaScript pattern. */
const COLUMN_CHECK =
  /^(page:[a-z0-9-]{1,60}@[0-9a-f-]{36}|text:[A-Za-z0-9_.]{1,120}@[0-9a-f]{16})$/;

const REVISION = '5d0c8a52-3f4e-4b7a-9c1d-2e6f8a9b0c1d';

const PHOTO = {
  en: 'I agree that photographs in which I appear may be used in the reports of the season.',
  ro: 'Sunt de acord ca fotografiile în care apar să fie folosite în rapoartele sezonului.',
  es: 'Acepto que las fotografías en las que aparezco se usen en los informes de la temporada.',
};

function digest(words: string): string {
  return createHash('sha256').update(words, 'utf8').digest('hex').slice(0, 16);
}

describe('test 6: textRef', () => {
  test('names the key and the first 16 hex digits of the SHA-256 of the words', () => {
    expect(textRef('consent.photo', PHOTO.en)).toBe(`text:consent.photo@${digest(PHOTO.en)}`);
    expect(textRef('consent.photo', PHOTO.ro)).toBe(`text:consent.photo@${digest(PHOTO.ro)}`);
    expect(textRef('consent.photo', PHOTO.en)).toMatch(/^text:consent\.photo@[0-9a-f]{16}$/);
  });

  test('is stable for the same words', () => {
    expect(textRef('consent.photo', PHOTO.es)).toBe(textRef('consent.photo', PHOTO.es));
    // The same words built anew, not the same string object.
    expect(textRef('consent.photo', `${PHOTO.ro.slice(0, 10)}${PHOTO.ro.slice(10)}`)).toBe(
      textRef('consent.photo', PHOTO.ro),
    );
  });

  test('changes with one letter of the words', () => {
    const changed = PHOTO.en.replace('photographs', 'photographz');
    expect(changed).not.toBe(PHOTO.en);
    expect(textRef('consent.photo', changed)).not.toBe(textRef('consent.photo', PHOTO.en));
    // One diacritic is one letter too: "în" against "in".
    const plain = PHOTO.ro.replace('în care', 'in care');
    expect(plain).not.toBe(PHOTO.ro);
    expect(textRef('consent.photo', plain)).not.toBe(textRef('consent.photo', PHOTO.ro));
  });

  test('differs between the languages shown and between keys', () => {
    const refs = new Set([
      textRef('consent.photo', PHOTO.en),
      textRef('consent.photo', PHOTO.ro),
      textRef('consent.photo', PHOTO.es),
    ]);
    expect(refs.size).toBe(3);
    expect(textRef('consent.newsletter', PHOTO.en)).not.toBe(textRef('consent.photo', PHOTO.en));
    expect(textRef('consent.newsletter', PHOTO.en).endsWith(digest(PHOTO.en))).toBe(true);
  });
});

describe('test 6: textRef refuses a message key the column check would refuse', () => {
  test.each([
    ['the empty key', ''],
    ['a space', 'consent photo'],
    ['a colon', 'consent:photo'],
    ['an at sign', 'consent@photo'],
    ['a letter with a diacritic', 'consent.fotografíe'],
    ['121 characters', `consent.${'a'.repeat(113)}`],
  ])('%s throws a RangeError naming no value', (_, key) => {
    let thrown: unknown;
    try {
      textRef(key, PHOTO.en);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(RangeError);
    const message = thrown instanceof Error ? thrown.message : '';
    if (key !== '') expect(message).not.toContain(key);
    expect(message).not.toContain(PHOTO.en);
  });
});

describe('test 6: pageRef', () => {
  test('names the page and its revision', () => {
    expect(pageRef('privacy', REVISION)).toBe(`page:privacy@${REVISION}`);
    expect(pageRef('rules', REVISION)).toBe(`page:rules@${REVISION}`);
  });
});

describe('test 6: TEXT_REF agrees with pageRef, textRef and the column check', () => {
  test('takes what pageRef and textRef make', () => {
    const made = [
      pageRef('privacy', REVISION),
      pageRef('rules', REVISION),
      textRef('consent.photo', PHOTO.en),
      textRef('consent.newsletter', PHOTO.ro),
      textRef('consent.guardian_processing', PHOTO.es),
    ];
    for (const ref of made) {
      expect(TEXT_REF.test(ref), ref).toBe(true);
      expect(COLUMN_CHECK.test(ref), ref).toBe(true);
    }
  });

  test('refuses what the column check refuses', () => {
    const refused = [
      '',
      'privacy',
      `page:privacy@${REVISION.slice(1)}`,
      `page:Privacy@${REVISION}`,
      `page:@${REVISION}`,
      `page:${'a'.repeat(61)}@${REVISION}`,
      'page:privacy@not-a-revision',
      `text:consent.photo@${digest(PHOTO.en).slice(1)}`,
      `text:consent.photo@${digest(PHOTO.en)}0`,
      `text:consent.photo@${digest(PHOTO.en).slice(0, 15)}A`,
      `text:consent photo@${digest(PHOTO.en)}`,
      `text:@${digest(PHOTO.en)}`,
      `text:${'a'.repeat(121)}@${digest(PHOTO.en)}`,
      `note:consent.photo@${digest(PHOTO.en)}`,
      `${pageRef('privacy', REVISION)}\n`,
      ` ${textRef('consent.photo', PHOTO.en)}`,
    ];
    for (const ref of refused) {
      expect(COLUMN_CHECK.test(ref), JSON.stringify(ref)).toBe(false);
      expect(TEXT_REF.test(ref), JSON.stringify(ref)).toBe(false);
    }
  });

  test('takes a key and a page name at their longest', () => {
    const longKey = `consent.${'a'.repeat(112)}`;
    expect(longKey).toHaveLength(120);
    expect(TEXT_REF.test(textRef(longKey, PHOTO.en))).toBe(true);
    expect(TEXT_REF.test(pageRef('a'.repeat(60), REVISION))).toBe(true);
  });

  test('keeps no state between calls (no global flag)', () => {
    const ref = textRef('consent.photo', PHOTO.en);
    expect(TEXT_REF.test(ref)).toBe(true);
    expect(TEXT_REF.test(ref)).toBe(true);
    expect(TEXT_REF.flags).not.toContain('g');
    expect(TEXT_REF.flags).not.toContain('y');
  });
});
