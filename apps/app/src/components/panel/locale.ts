/**
 * The language a component of the kit writes its own few words in ("Help", "Season"), so that a page does not
 * hand it to every row it draws: the one the layout around it was given, which each layout leaves in
 * `locals.locale`, or, drawn without a layout, the one of the request (`staffLocale`).
 */
import type { Locale } from '@platform/i18n';
import type { AstroGlobal } from 'astro';

import { staffLocale } from '../../staff.ts';

export function drawnLocale(
  astro: Pick<AstroGlobal, 'locals' | 'url' | 'cookies' | 'request'>,
): Locale {
  return astro.locals.locale ?? staffLocale(astro);
}
