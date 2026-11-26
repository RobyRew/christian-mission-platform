export { alternates, inLanguage, pageAddress, type Alternate } from './alternates.ts';
export {
  LANGUAGE_COOKIE,
  LANGUAGE_PARAMETER,
  languageCookieOptions,
  type LanguageCookieOptions,
} from './cookie.ts';
export { BASE_LOCALE, isLocale, LOCALE_NAMES, LOCALES, type Locale } from './locales.ts';
export { browserLanguages, resolveLocale, type LocaleSources } from './resolve.ts';
export {
  holesOf,
  MESSAGES,
  translate,
  translator,
  type MessageKey,
  type Translate,
} from './translate.ts';
