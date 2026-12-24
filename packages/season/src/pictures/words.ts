/**
 * The words of a season's picture (docs/slices/P1-21.md, "What each says"): the one source of what the drawing
 * sets, of the alternative text wherever a picture is shown, and of the line of dates and place in a link's
 * description. A fact the season lacks leaves its line out; nothing stands in for it.
 */
import { daysText, dayText } from '@platform/content/dates';
import type { Translated } from '@platform/forms/definition';
import { type Locale, translate } from '@platform/i18n';

import type { PublicSeason } from '../public.ts';
import type { PictureFormat } from './formats.ts';

export type PictureSeason = Pick<
  PublicSeason,
  | 'name'
  | 'place'
  | 'state'
  | 'startsOn'
  | 'endsOn'
  | 'registrationOpensOn'
  | 'registrationClosesOn'
>;

export interface PictureOf {
  format: PictureFormat;
  language: Locale;
  /** `ORG_NAME`. */
  organisation: string;
  /** The host of `WEB_ORIGIN`. */
  host: string;
}

export type PictureLine = 'organisation' | 'name' | 'when' | 'place' | 'state' | 'address';

/** The order the lines are read in. */
const LINES: readonly PictureLine[] = ['organisation', 'name', 'when', 'place', 'state', 'address'];

/** A text in the language, else in English; null for none, or for one of spaces alone. */
function textOf(text: Translated | null | undefined, language: Locale): string | null {
  const words = (text?.[language] ?? text?.en ?? '').trim();
  return words === '' ? null : words;
}

/** What a visitor can do next: when registration opens, or until when it is open. Later states have no line. */
function stateLine(season: PictureSeason, language: Locale): string | null {
  if (season.state === 'announced') {
    const date = dayText(season.registrationOpensOn, language);
    return date === null ? null : translate(language, 'picture.opens', { date });
  }
  if (season.state === 'registration_open') {
    const date = dayText(season.registrationClosesOn, language);
    return date === null ? null : translate(language, 'picture.applyBy', { date });
  }
  return null;
}

/**
 * The lines a picture of this format has ("What each says"), each absent when the format has none or the season
 * nothing to say. Null is the organisation's card.
 */
export function pictureLines(
  season: PictureSeason | null,
  of: PictureOf,
): Partial<Record<PictureLine, string>> {
  const { format, language, organisation, host } = of;
  const lines: Partial<Record<PictureLine, string>> = { organisation };
  if (season === null) return lines;
  const add = (line: PictureLine, words: string | null) => {
    if (words !== null) lines[line] = words;
  };
  add('name', textOf(season.name, language));
  if (format === 'link') return lines;
  add('when', daysText(season.startsOn, season.endsOn, language));
  add('place', textOf(season.place, language));
  add('state', stateLine(season, language));
  add('address', host);
  return lines;
}

/** The same lines in the order of the type, joined by commas: the alternative text wherever a picture is shown. */
export function pictureAlt(season: PictureSeason | null, of: PictureOf): string {
  const lines = pictureLines(season, of);
  return LINES.flatMap((line) => lines[line] ?? []).join(', ');
}

/** "3–14 August 2031 · Example Valley", or null without both. An `ApplySeason` fits. */
export function seasonLine(
  season: Pick<PictureSeason, 'place' | 'startsOn' | 'endsOn'>,
  language: Locale,
): string | null {
  const parts = [
    daysText(season.startsOn, season.endsOn, language),
    textOf(season.place, language),
  ].filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join(' · ');
}
