/**
 * Which language a request is answered in (PUB-12): the `?lang=` parameter, then the language cookie, then
 * the browser's list, in which the first of Romanian or Spanish found anywhere wins; otherwise English.
 *
 * English standing first in a browser's list does not win over Romanian behind it: many of the people the
 * organisation serves keep a phone in English and read Romanian or Spanish at home.
 */
import { BASE_LOCALE, isLocale, type Locale } from './locales.ts';

export interface LocaleSources {
  /** The value of `?lang=`. */
  parameter?: string | null | undefined;
  /** The value of the language cookie. */
  cookie?: string | null | undefined;
  /** The `Accept-Language` header. */
  acceptLanguage?: string | null | undefined;
}

/** Languages of a browser's list that are answered in a locale other than the base one. */
const FROM_BROWSER: Readonly<Record<string, Locale>> = {
  ro: 'ro',
  // The former code for Romanian as written in Moldova.
  mo: 'ro',
  es: 'es',
};

/**
 * The languages of an `Accept-Language` header, most wanted first, without their regions and in lower
 * case. An entry with a quality of zero is a refusal and is left out; an entry whose quality cannot be read
 * is left out too.
 */
export function browserLanguages(header: string): string[] {
  const entries: { language: string; quality: number; position: number }[] = [];
  header.split(',').forEach((part, position) => {
    const [tag = '', ...parameters] = part.split(';').map((piece) => piece.trim());
    const language = tag.split('-')[0]?.toLowerCase() ?? '';
    if (!/^[a-z]{2,3}$/.test(language)) return;
    const stated = parameters.find((parameter) => /^q\s*=/i.test(parameter));
    const quality = stated === undefined ? 1 : Number(stated.replace(/^q\s*=\s*/i, ''));
    if (!(quality > 0 && quality <= 1)) return;
    entries.push({ language, quality, position });
  });
  return entries
    .sort((one, other) => other.quality - one.quality || one.position - other.position)
    .map(({ language }) => language);
}

export function resolveLocale(sources: LocaleSources): Locale {
  if (isLocale(sources.parameter)) return sources.parameter;
  if (isLocale(sources.cookie)) return sources.cookie;
  for (const language of browserLanguages(sources.acceptLanguage ?? '')) {
    const locale = FROM_BROWSER[language];
    if (locale !== undefined) return locale;
  }
  return BASE_LOCALE;
}
