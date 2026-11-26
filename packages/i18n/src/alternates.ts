/**
 * The addresses of one page in each language (PUB-12): no locale stands in a path, so an alternate is the
 * page's own address with `?lang=`.
 */
import { LANGUAGE_PARAMETER } from './cookie.ts';
import { LOCALES, type Locale } from './locales.ts';

export interface Alternate {
  hreflang: Locale | 'x-default';
  href: string;
}

/** The address of a page without its parameters and its fragment: a public page takes none of its own. */
export function pageAddress(address: URL): string {
  return `${address.origin}${address.pathname}`;
}

/** The address of the same page in a language. */
export function inLanguage(address: URL, locale: Locale): string {
  return `${pageAddress(address)}?${LANGUAGE_PARAMETER}=${locale}`;
}

/** One alternate per language, then the address without a language for a visitor whose language is not known. */
export function alternates(address: URL): Alternate[] {
  return [
    ...LOCALES.map((locale) => ({ hreflang: locale, href: inLanguage(address, locale) })),
    { hreflang: 'x-default' as const, href: pageAddress(address) },
  ];
}
