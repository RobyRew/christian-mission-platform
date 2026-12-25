/**
 * What the sheet says before a season is moved, shown on the website or taken off it (docs/slices/P1-22.md, 3.1;
 * docs/panel.md, "Asking before it is done"): what happens, how many people hear of it and what is missing. The state
 * page and the question of the website (WebsiteAsk.astro) draw them, what belongs together in one line.
 */
import type { Locale, Translate } from '@platform/i18n';
import type { SeasonState } from '@platform/core/season/states';
import type { ReadinessItem } from '@platform/season/readiness';
import type { Season } from '@platform/season/store';

import { whoText } from '../panel/question.ts';
import { languageInText, textIn } from '../staff/words.ts';

import { groupsOf, type ItemNames, itemRows, itemText } from './words.ts';

/** The most kinds of missing things a sheet names; the page under it lists them all. */
const MOST = 2;

/** The kinds whose sentence says by itself which field it is about: "No start hour: the mission starts at 10:00." */
const SAID: ReadonlySet<string> = new Set([
  'evaluation_missing',
  'hero_missing',
  'hero_not_ready',
  'start_hour_default',
  'words_missing',
]);

/** What the items of a kind are about: the languages of a missing translation, else what each names. */
function aboutOf(
  t: Translate,
  locale: Locale,
  code: string,
  items: readonly ReadinessItem[],
  names: ItemNames,
): string[] {
  if (SAID.has(code)) return [];
  const languages = items.flatMap((item) => (item.locale === undefined ? [] : [item.locale]));
  if (languages.length > 0) {
    return [...new Set(languages)].map((each) => languageInText(locale, each));
  }
  return itemRows(t, items, names, undefined, () => false)
    .map((row) => (row.subject === '' ? row.details.join(', ') : row.subject))
    .filter((each) => each !== '');
}

/**
 * What is missing, a sentence for each kind with what it is about: "A region has no contribution (Spain)." The
 * kinds after the first two are their number.
 */
export function missingLines(
  t: Translate,
  locale: Locale,
  items: readonly ReadinessItem[],
  names: ItemNames,
): string[] {
  const groups = groupsOf(items);
  const lines = groups.slice(0, MOST).map((group) => {
    const about = aboutOf(t, locale, group.code, group.items, names);
    const sentence = itemText(t, group);
    return about.length === 0
      ? sentence
      : `${sentence.replace(/\.$/, '')} (${whoText(locale, about)}).`;
  });
  const more = groups.length - MOST;
  return more > 0
    ? [...lines, t('season.ask.more', { count: new Intl.NumberFormat(locale).format(more) })]
    : lines;
}

/** What the home page would miss of a season: a day, the picture, a translation of the name. */
function missingOnSite(season: Season): ReadinessItem[] {
  return [
    ...(season.startsOn === null
      ? [{ code: 'date_missing', weight: 'warning', field: 'starts_on' } as const]
      : []),
    ...(season.hero === null ? [{ code: 'hero_missing', weight: 'warning' } as const] : []),
    ...(['ro', 'es'] as const)
      .filter((locale) => (season.name[locale] ?? '') === '')
      .map((locale) => ({ code: 'name_untranslated', weight: 'warning', locale }) as const),
  ];
}

/**
 * What a step of `season` changes on the home page, when it does (packages/db/migrations/0016_season.sql): announcing
 * shows the season there, unless the one it shows is still under way; archiving the one it shows leaves it without
 * any. `shown` is the season the website shows now, if any.
 */
export function homeLines(
  t: Translate,
  locale: Locale,
  season: Season,
  target: SeasonState,
  shown: Season | undefined,
): string[] {
  if (target === 'archived') return season.featured ? [t('season.ask.after.hide')] : [];
  if (target !== 'announced') return [];
  if (shown === undefined) return [t('season.ask.after.show')];
  return shown.state === 'thanks'
    ? [t('season.ask.after.instead', { other: textIn(shown.name, locale) })]
    : [];
}

/** Sentences as the lines of a sheet: each group is one line, and one without any is left out. */
export function linesFrom(...groups: readonly (readonly string[])[]): string[] {
  return groups.filter((group) => group.length > 0).map((group) => group.join(' '));
}

const NO_NAMES: ItemNames = { regions: new Map(), blocks: new Map(), resources: new Map() };

/** What the sheet of the website says of `season`; `shown` is the season the website shows now, if any. */
export function websiteLines(
  t: Translate,
  locale: Locale,
  season: Season,
  shown: Season | undefined,
): string[] {
  if (season.featured) {
    return linesFrom(
      [
        t('season.ask.after.hide'),
        ...(season.state === 'registration_open' ? [t('season.ask.after.hideOpen')] : []),
      ],
      [t('panel.question.nobody')],
    );
  }
  return linesFrom(
    [
      shown === undefined
        ? t('season.ask.after.show')
        : t('season.ask.after.instead', { other: textIn(shown.name, locale) }),
    ],
    missingLines(t, locale, missingOnSite(season), NO_NAMES),
    [t('panel.question.nobody')],
  );
}
