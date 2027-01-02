/**
 * What the settings of a season say in few words: the currencies a price may have, and on the closed row of the words of
 * its states how many are written and what is missing.
 */
import { PUBLIC_STATES } from '@platform/core/season/states';
import type { Translate } from '@platform/i18n';
import { CURRENCIES } from '@platform/season/finance/money';
import type { SeasonWords } from '@platform/season/store';

import { languageName } from './words.ts';

/** The currencies the menu offers: the ones the platform's money knows, and one stored that is not. */
export function currencyChoices(chosen: string): string[] {
  const known: string[] = [...CURRENCIES];
  return chosen === '' || known.includes(chosen) ? known : [...known, chosen];
}

const TRANSLATIONS = ['ro', 'es'] as const;

/** The languages in which the words of a state lack a text its English has. */
export function missingIn(words: SeasonWords | undefined): ('ro' | 'es')[] {
  if (words === undefined) return [];
  return TRANSLATIONS.filter(
    (language) =>
      (words.headline[language] ?? '') === '' ||
      (words.sentence !== null && (words.sentence[language] ?? '') === ''),
  );
}

/** How many states have words of their own, and in how many a language is missing. */
export function wordsText(t: Translate, words: readonly SeasonWords[]): string {
  const parts = [
    t('season.words.count', { count: String(words.length), total: String(PUBLIC_STATES.length) }),
  ];
  for (const language of TRANSLATIONS) {
    const count = words.filter((state) => missingIn(state).includes(language)).length;
    if (count > 0) {
      parts.push(
        t('season.words.missingIn', {
          language: languageName(t, language),
          count: String(count),
        }),
      );
    }
  }
  return parts.join(', ');
}
