/**
 * Where a picture is used, in words (docs/slices/P1-22.md, repair 32), and what becomes of each place when the picture
 * is taken off the site: a page and the opening of a season keep their own copy of it, while the pictures a season gives
 * people to share are chosen among the published ones and lose it.
 */
import { isPageKey } from '@platform/content/store';
import type { Locale, Translate } from '@platform/i18n';
import type { PictureUse } from '@platform/showcase/gallery';
import { wordsIn } from '@platform/showcase/input';

import { pageName } from '../page-editor/words.ts';

/** One line for each place. */
export function usesText(t: Translate, locale: Locale, uses: readonly PictureUse[]): string[] {
  return uses.flatMap((use) => {
    if (use.kind === 'page') {
      return isPageKey(use.page) ? [t('showcase.used.page', { page: pageName(t, use.page) })] : [];
    }
    const season = wordsIn(use.name, locale).text;
    return [t(use.kind === 'hero' ? 'showcase.used.opening' : 'showcase.used.share', { season })];
  });
}

/** What the question before taking it away says of these places. */
export function lostText(t: Translate, locale: Locale, uses: readonly PictureUse[]): string[] {
  const list = (some: readonly PictureUse[]): string =>
    new Intl.ListFormat(locale, { type: 'conjunction' }).format(usesText(t, locale, some));
  const keep = uses.filter((use) => use.kind !== 'season');
  const lose = uses.filter((use) => use.kind === 'season');
  return [
    ...(lose.length === 0 ? [] : [t('showcase.ask.loses', { places: list(lose) })]),
    ...(keep.length === 0 ? [] : [t('showcase.ask.keeps', { places: list(keep) })]),
  ];
}
