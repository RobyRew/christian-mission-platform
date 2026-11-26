/**
 * The languages of the interfaces (docs/plan/01-product.md PUB-12, I18N-01). English is the base: keys and
 * fallbacks are English.
 */
export const LOCALES = ['en', 'ro', 'es'] as const;

export type Locale = (typeof LOCALES)[number];

export const BASE_LOCALE: Locale = 'en';

/** The name each language calls itself, for a language switch. */
export const LOCALE_NAMES: Record<Locale, string> = {
  en: 'English',
  ro: 'Română',
  es: 'Español',
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}
