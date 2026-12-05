// Acceptance test 9 of docs/slices/P1-06.md, its second part: the `home.*` words of the three message modules
// (decision 25): the same keys with the same holes, the lengths of 05 §5, and no year, date or price.
import { describe, expect, test } from 'vitest';

import { holesOf, LOCALES, MESSAGES, type MessageKey } from '../src/index.ts';

const HOME_KEYS = (Object.keys(MESSAGES.en) as MessageKey[]).filter((key) =>
  key.startsWith('home.'),
);

const PUBLIC_STATES = ['announced', 'registration_open', 'preparation', 'in_mission', 'thanks'];

function homeKeysOf(locale: (typeof LOCALES)[number]): string[] {
  return Object.keys(MESSAGES[locale])
    .filter((key) => key.startsWith('home.'))
    .sort();
}

function codePoints(text: string): number {
  return Array.from(text).length;
}

describe('acceptance 9: the home words', () => {
  test('exist, with the keys decision 25 names', () => {
    expect(HOME_KEYS.length).toBeGreaterThan(0);
    for (const key of [
      'home.evergreen.headline',
      'home.action.notify',
      'home.action.signIn',
      'home.countdown.startsZone',
      'home.countdown.startsLocal',
      'home.countdown.now',
      'home.countdown.pause',
      'home.countdown.play',
      'home.facts.otherRegions',
      'home.story.label',
      'home.finalCall.line',
    ]) {
      expect(HOME_KEYS, key).toContain(key);
    }
    expect(Object.keys(MESSAGES.en)).toContain('nav.calendar');
  });

  test('hold a default headline and sentence for each public state', () => {
    for (const state of PUBLIC_STATES) {
      expect(HOME_KEYS, state).toContain(`home.state.${state}.headline`);
      expect(HOME_KEYS, state).toContain(`home.state.${state}.sentence`);
    }
  });

  test('are the same keys in the three languages, nav.calendar included', () => {
    for (const locale of LOCALES) {
      expect(homeKeysOf(locale), locale).toEqual([...HOME_KEYS].sort());
      expect(MESSAGES[locale]['nav.calendar' as MessageKey], locale).toBeTypeOf('string');
    }
  });

  test('have the same holes in the three languages', () => {
    for (const key of HOME_KEYS) {
      const holes = holesOf(MESSAGES.en[key] ?? '');
      for (const locale of LOCALES) {
        expect(holesOf(MESSAGES[locale][key] ?? ''), `${locale} ${key}`).toEqual(holes);
      }
    }
  });

  test("give the evergreen headline the organisation's name", () => {
    expect(holesOf(MESSAGES.en['home.evergreen.headline' as MessageKey] ?? '')).toContain(
      'organisation',
    );
  });

  test('hold every plural form, .one, .few and .other, of each plural key', () => {
    const bases = new Set(
      HOME_KEYS.filter((key) => /\.(one|few|other)$/.test(key)).map((key) =>
        key.replace(/\.(one|few|other)$/, ''),
      ),
    );
    expect(bases).toContain('home.countdown.sentence');
    for (const base of bases) {
      for (const form of ['one', 'few', 'other']) {
        expect(HOME_KEYS, base).toContain(`${base}.${form}`);
      }
    }
  });

  test('keep every home.action label to 18 characters', () => {
    const actions = HOME_KEYS.filter((key) => key.startsWith('home.action.'));
    expect(actions.length).toBeGreaterThanOrEqual(2);
    for (const locale of LOCALES) {
      for (const key of actions) {
        expect(codePoints(MESSAGES[locale][key] ?? ''), `${locale} ${key}`).toBeLessThanOrEqual(18);
      }
    }
  });

  test('keep a default headline to 40 characters and a default sentence to 120', () => {
    const headlines = HOME_KEYS.filter((key) =>
      /^home\.(state\.\w+|evergreen)\.headline$/.test(key),
    );
    const sentences = HOME_KEYS.filter((key) =>
      /^home\.(state\.\w+|evergreen)\.sentence$/.test(key),
    );
    expect(headlines.length).toBeGreaterThanOrEqual(PUBLIC_STATES.length);
    expect(sentences.length).toBeGreaterThanOrEqual(PUBLIC_STATES.length);
    for (const locale of LOCALES) {
      for (const key of headlines) {
        expect(codePoints(MESSAGES[locale][key] ?? ''), `${locale} ${key}`).toBeLessThanOrEqual(40);
      }
      for (const key of sentences) {
        expect(codePoints(MESSAGES[locale][key] ?? ''), `${locale} ${key}`).toBeLessThanOrEqual(
          120,
        );
      }
    }
  });

  test('hold no digit of a year and no currency sign', () => {
    for (const locale of LOCALES) {
      for (const key of HOME_KEYS) {
        const text = MESSAGES[locale][key] ?? '';
        expect(text, `${locale} ${key}`).not.toMatch(/\d{4}/);
        expect(text, `${locale} ${key}`).not.toMatch(/\b(19|20)\d{2}\b/);
        expect(text, `${locale} ${key}`).not.toMatch(/\p{Sc}/u);
        expect(text, `${locale} ${key}`).not.toMatch(/\b(EUR|USD|RON|MDL|lei)\b/);
      }
    }
  });
});
