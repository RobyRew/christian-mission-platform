/**
 * The language a component of the kit writes its own few words in ("Help", "Season"), so that a page does not
 * hand it to every row it draws: the one the layout around it was given, which each layout leaves in
 * `locals.locale`, or, drawn without a layout, the one the request asks for.
 */
import { LANGUAGE_COOKIE, type Locale, resolveLocale } from '@platform/i18n';
import type { AstroGlobal } from 'astro';

export function drawnLocale(
  astro: Pick<AstroGlobal, 'locals' | 'url' | 'cookies' | 'request'>,
): Locale {
  return (
    astro.locals.locale ??
    resolveLocale({
      parameter: astro.url.searchParams.get('lang'),
      cookie: astro.cookies.get(LANGUAGE_COOKIE)?.value,
      acceptLanguage: astro.request.headers.get('accept-language'),
    })
  );
}
