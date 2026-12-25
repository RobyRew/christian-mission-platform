/**
 * What a chat or a network shows of an address of the site (docs/slices/P1-21.md, "Link previews"): one picture by
 * one rule for every page, and the words that name the season's dates and place.
 *
 * The picture is the featured season's link picture in the language of the answer; without a season, or before
 * it is drawn, the organisation's card; before that is drawn too, none. A page's own hero is not used, nor the
 * photograph a page is about: a preview that is the same everywhere is recognised, and each is a JPEG of the
 * shape the networks ask for.
 */
import type { HeroBlock } from '@platform/content/blocks';
import { fallbackLang, resolvedText, type Values } from '@platform/content/values';
import { resolveText, seasonValues } from '@platform/core/season/variables';
import { homeState } from '@platform/home/compose';
import { type Locale, translate } from '@platform/i18n';
import { linkPicture, type PublicPicture } from '@platform/season/pictures/public';
import { pictureAlt, seasonLine } from '@platform/season/pictures/words';
import { factsOf, type PublicSeason } from '@platform/season/public';

/** The picture of a link preview, as the head writes it. */
export interface PreviewPicture {
  /** The absolute address, on the site's public origin. */
  address: string;
  width: number;
  height: number;
  /** The words drawn in it (`pictureAlt`). */
  alt: string;
}

/** The host of an origin, as the pictures write it. */
export function hostOf(origin: string): string {
  return new URL(origin).host;
}

/** The picture of every page's link preview, or `undefined` before one is drawn. */
export function previewPicture(
  season: PublicSeason | null,
  pictures: readonly PublicPicture[],
  of: { locale: Locale; organisation: string; origin: string },
): PreviewPicture | undefined {
  const { locale, organisation, origin } = of;
  const picture = linkPicture(pictures, { season: season?.id ?? null, language: locale });
  if (picture === null) return undefined;
  return {
    address: `${origin}/files/${picture.name}`,
    width: picture.width,
    height: picture.height,
    alt: pictureAlt(picture.season === null ? null : season, {
      format: 'link',
      language: locale,
      organisation,
      host: hostOf(origin),
    }),
  };
}

/** The season's name in `locale`, else in English. */
export function seasonNameIn(season: Pick<PublicSeason, 'name'>, locale: Locale): string {
  const own = season.name[locale];
  return own === undefined || own === '' ? season.name.en : own;
}

/** `sentence` after the season's dates and place, "3–14 August 2031 · Example Valley. ", when it has any. */
export function withSeasonLine(
  season: PublicSeason | null,
  locale: Locale,
  sentence: string,
): string {
  const line = season === null ? null : seasonLine(season, locale);
  if (line === null) return sentence;
  return sentence === '' ? line : `${line}. ${sentence}`;
}

/**
 * `text` in `locale` with its variables resolved, or `null` when it has no words in that language. On a page the
 * English words stand in, in an element that names their language; a description is one text in one language,
 * often with the season's dates before it, so there they do not.
 */
export function ownText(
  text: HeroBlock['headline'],
  locale: Locale,
  values: Values | undefined,
): string | null {
  return fallbackLang(text, locale) === undefined ? resolvedText(text, locale, values) : null;
}

/**
 * The hero's sentence of the home page as `HomeHero` chooses it: the season's words for its state, else the
 * state's own; without a season the hero block's. None when it has none. A sentence that is not written in
 * `locale` gives way to the state's own, which is written in every language (`ownText`).
 */
export function homeSentence(
  season: PublicSeason | null,
  hero: HeroBlock | undefined,
  locale: Locale,
): string | undefined {
  if (season !== null) {
    const values: Values = seasonValues(factsOf(season), locale);
    const state = homeState(season);
    // The words of the state the season is in, as the page says them (packages/home, HomeHero.astro).
    const words = state === season.state ? season.words : null;
    if (words !== null && resolvedText(words.headline, locale, values) !== null) {
      if (words.sentence === null) return undefined;
      const own = ownText(words.sentence, locale, values);
      if (own !== null) return own;
    }
    return state === 'none'
      ? undefined
      : (resolveText(translate(locale, `home.state.${state}.sentence`), values) ?? undefined);
  }
  if (hero?.sentence === undefined) return undefined;
  if (resolvedText(hero.headline, locale, undefined) === null) return undefined;
  return ownText(hero.sentence, locale, undefined) ?? undefined;
}

/** The home page's description: the dates and place of its season, then its hero's sentence. */
export function homeDescription(
  season: PublicSeason | null,
  hero: HeroBlock | undefined,
  locale: Locale,
): string {
  const sentence = homeSentence(season, hero, locale);
  return withSeasonLine(
    season,
    locale,
    sentence === undefined || sentence === '' ? translate(locale, 'preview.home') : sentence,
  );
}
