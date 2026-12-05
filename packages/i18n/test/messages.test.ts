import { describe, expect, test } from 'vitest';

import {
  holesOf,
  isLocale,
  LOCALE_NAMES,
  LOCALES,
  MESSAGES,
  translate,
  translator,
  type MessageKey,
} from '../src/index.ts';

const KEYS = Object.keys(MESSAGES.en) as MessageKey[];

/** Labels of buttons: 18 characters at most in every language (docs/plan/05-design.md §5). */
const BUTTON_LABELS: MessageKey[] = [
  'shell.apply',
  'shell.donate',
  'shell.menu',
  'shell.close',
  'error.home',
];

/** Keys whose text is the same word in English and in another language. */
const SAME_AS_ENGLISH: Partial<Record<'ro' | 'es', MessageKey[]>> = {
  // The home page's evergreen headline is the organisation's name in every language (P1-06, decision 25).
  ro: ['nav.contact', 'home.evergreen.headline'],
  // "No" is the Spanish word too.
  es: ['home.evergreen.headline', 'forms.no'],
};

describe('the languages', () => {
  test('are English, Romanian and Spanish, each with the name it calls itself', () => {
    expect([...LOCALES]).toEqual(['en', 'ro', 'es']);
    expect(LOCALE_NAMES).toEqual({ en: 'English', ro: 'Română', es: 'Español' });
  });

  test('are told from other values', () => {
    expect(isLocale('ro')).toBe(true);
    expect(isLocale('RO')).toBe(false);
    expect(isLocale('fr')).toBe(false);
    expect(isLocale('')).toBe(false);
    expect(isLocale(null)).toBe(false);
    expect(isLocale(['ro'])).toBe(false);
  });
});

describe('the messages', () => {
  test('have the same keys in the three languages', () => {
    for (const locale of LOCALES) {
      expect(Object.keys(MESSAGES[locale]).sort(), locale).toEqual([...KEYS].sort());
    }
  });

  test('have a text for every key, without space at either end', () => {
    for (const locale of LOCALES) {
      for (const key of KEYS) {
        const text = MESSAGES[locale][key] ?? '';
        expect(text.length, `${locale} ${key}`).toBeGreaterThan(0);
        expect(text, `${locale} ${key}`).toBe(text.trim());
      }
    }
  });

  test('have the same holes in the three languages', () => {
    for (const key of KEYS) {
      for (const locale of LOCALES) {
        expect(holesOf(MESSAGES[locale][key] ?? ''), `${locale} ${key}`).toEqual(
          holesOf(MESSAGES.en[key] ?? ''),
        );
      }
    }
  });

  test('keep a button label to 18 characters in every language', () => {
    for (const locale of LOCALES) {
      for (const key of BUTTON_LABELS) {
        expect((MESSAGES[locale][key] ?? '').length, `${locale} ${key}`).toBeLessThanOrEqual(18);
      }
    }
  });

  test('are translated: a text equals the English one only where the word is the same', () => {
    for (const locale of ['ro', 'es'] as const) {
      const same = KEYS.filter((key) => MESSAGES[locale][key] === MESSAGES.en[key]);
      expect(same, locale).toEqual(SAME_AS_ENGLISH[locale] ?? []);
    }
  });
});

describe('translate', () => {
  test('gives the text of the language', () => {
    expect(translate('en', 'shell.menu')).toBe('Menu');
    expect(translate('ro', 'shell.menu')).toBe('Meniu');
    expect(translate('es', 'shell.menu')).toBe('Menú');
  });

  test('fills the holes of a text and leaves one without a value as written', () => {
    expect(translate('ro', 'shell.home', { organisation: 'Harvest Road' })).toBe(
      'Harvest Road, pagina principală',
    );
    expect(translate('en', 'shell.home')).toBe('{organisation}, home page');
  });

  test('does not read a value as a pattern', () => {
    expect(translate('en', 'shell.home', { organisation: '$& {x} $1' })).toBe(
      '$& {x} $1, home page',
    );
  });

  test('falls back to English for a key a language lacks', () => {
    const kept = MESSAGES.ro['shell.menu'];
    delete MESSAGES.ro['shell.menu'];
    try {
      expect(translate('ro', 'shell.menu')).toBe('Menu');
    } finally {
      if (kept !== undefined) MESSAGES.ro['shell.menu'] = kept;
    }
    expect(translate('ro', 'shell.menu')).toBe('Meniu');
  });

  test('is bound to one language by translator', () => {
    const t = translator('es');
    expect(t('shell.close')).toBe('Cerrar');
    expect(t('shell.home', { organisation: 'Harvest Road' })).toBe(
      'Harvest Road, página principal',
    );
  });
});

describe('holesOf', () => {
  test('names the holes of a text in order of name', () => {
    expect(holesOf('{b} and {a}, then {a}')).toEqual(['a', 'a', 'b']);
    expect(holesOf('no holes { here }')).toEqual([]);
  });
});
