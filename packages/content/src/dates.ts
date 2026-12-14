/**
 * How the public site writes a day and an hour. A module of its own, with no other import, so the browser
 * script of the home page's countdown takes it without the rest of the package.
 */
import type { Locale } from '@platform/i18n';

/**
 * The `Intl` locale the public site writes a day and an hour in, for a page in `locale`: English as British
 * English, so a day reads "15 July 2027" and an hour "10:00", as the design writes them (concept C, D-44);
 * Romanian and Spanish as they are, which already put the day first and use a 24-hour clock. The public
 * site's own: the other surfaces format with the language as it is, and no shared map of a language to its
 * `Intl` locale exists.
 */
export function siteDateLocale(locale: Locale): string {
  return locale === 'en' ? 'en-GB' : locale;
}
