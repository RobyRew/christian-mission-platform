/**
 * The addresses of the builder of a season's questions (docs/slices/P1-11.md, part 2, ruling 32). The pages
 * draw each through `withQuery` of ../staff/paths.ts, which keeps the page's `?lang=`. The preview names its
 * own language in `lang`, and the language of the page it was opened from in `editor`, so that its links
 * back return a person to the language they work in, as the page editor's preview does (P1-04 ruling 48).
 */
import type { Locale } from '@platform/i18n';

import { EDITOR_LANGUAGE_PARAMETER } from '../staff/paths.ts';
import { seasonPath } from '../season-editor/paths.ts';

/** The parameter of the first step of adding a question: the type chosen (ruling 34). */
export const ADD_PARAMETER = 'add';

/** The parameter that draws one question open, by its key: where a link to it leads. */
export const QUESTION_PARAMETER = 'question';

/** The fragment of the section that adds a question, and the start of the ids of its fields. */
export const ADD_ID = 'add';

/** The editor of a season's questions, and where each of its forms posts. */
export function questionsPath(season: string): string {
  return `${seasonPath(season)}/questions`;
}

/** A version of the questions, read only, by its number. */
export function versionPath(season: string, version: number): string {
  return versionPathIn(questionsPath(season), version);
}

/** A version of the questions edited at `base`, by its number. */
export function versionPathIn(base: string, version: number): string {
  return `${base}/${String(version)}`;
}

/** The preview of a version in one of the three languages, with the language to come back to. */
export function previewPath(
  season: string,
  version: number,
  locale: Locale,
  editor: Locale | undefined,
): string {
  return previewPathIn(questionsPath(season), version, locale, editor);
}

/** The preview of a version of the questions edited at `base`. */
export function previewPathIn(
  base: string,
  version: number,
  locale: Locale,
  editor: Locale | undefined,
): string {
  const query = new URLSearchParams({ lang: locale });
  if (editor !== undefined) query.set(EDITOR_LANGUAGE_PARAMETER, editor);
  return `${versionPathIn(base, version)}/preview?${query.toString()}`;
}

/** The number of a version in an address: 1 to 10 digits that the column holds, or `undefined`. */
export function versionNumberOf(value: string | undefined): number | undefined {
  if (value === undefined || !/^[0-9]{1,10}$/.test(value)) return undefined;
  const number = Number(value);
  return number >= 1 && number <= 2_147_483_647 ? number : undefined;
}
