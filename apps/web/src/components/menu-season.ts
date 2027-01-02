/**
 * The featured season as the menu of a phone names it (MenuSeason.astro; docs/slices/P1-23.md, the picture of the door on
 * a phone): its name, and one line with its days and its place, whichever of the two it has.
 */
import { fallbackLang, resolvedText } from '@platform/content/values';
import { organisationDay } from '@platform/core/season/time';
import type { Locale } from '@platform/i18n';
import type { PublicSeason } from '@platform/season/public';

import { daysInWords } from '../calendar.ts';

export type MenuSeason = Pick<PublicSeason, 'name' | 'place' | 'startsOn' | 'endsOn'>;

/** A text of the season's card, with its language when it is not the page's. */
export interface MenuWords {
  text: string;
  lang: 'en' | undefined;
}

export function menuSeasonWords(
  season: MenuSeason,
  locale: Locale,
  now: Date = new Date(),
): { name: MenuWords; facts: MenuWords[] } {
  const words = (of: MenuSeason['name'] | null): MenuWords => ({
    text: of === null ? '' : (resolvedText(of, locale, undefined) ?? ''),
    lang: of === null ? undefined : fallbackLang(of, locale),
  });
  const days: MenuWords = {
    text:
      season.startsOn === null
        ? ''
        : daysInWords(season.startsOn, season.endsOn, locale, {
            today: organisationDay(now),
          }),
    lang: undefined,
  };
  return {
    name: words(season.name),
    facts: [days, words(season.place)].filter(({ text }) => text !== ''),
  };
}
