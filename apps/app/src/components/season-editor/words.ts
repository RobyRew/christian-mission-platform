/**
 * The words the season editor draws for what the engine names by code (docs/slices/P1-01.md, part 2): a
 * state, a column, a readiness item. Each comes from the messages of packages/i18n; a code the messages do
 * not name falls back to a line that quotes the code. The lines of `?done` and `?error` (ruling 26) are
 * drawn by ../staff/StatusLine.astro with the prefix `season` and the routes of `ERROR_SOURCES`.
 */
import { siteDateLocale } from '@platform/content/dates';
import type { SeasonState } from '@platform/core/season/states';
import type { ReadinessItem } from '@platform/season/readiness';
import type { Locale, Translate } from '@platform/i18n';

import { pagePath } from '../page-editor/paths.ts';
import { pageName } from '../page-editor/words.ts';
import { materialPath } from '../portal-resources/paths.ts';
import { resourcePath } from '../resource-editor/paths.ts';
import { isMessageKey, languageLabel } from '../staff/words.ts';

import { seasonPath } from './paths.ts';

/** The tone of a state's badge in the control panel (components/panel/Badge.astro): its word says it. */
export function stateTone(state: SeasonState): 'neutral' | 'ok' | 'warn' | 'info' {
  switch (state) {
    case 'draft':
    case 'archived':
      return 'neutral';
    case 'announced':
    case 'thanks':
      return 'info';
    case 'registration_open':
    case 'preparation':
    case 'in_mission':
      return 'ok';
  }
}

/** The name of a state, as the editor shows it. */
export function stateName(t: Translate, state: SeasonState): string {
  return t(`season.state.${state}`);
}

/**
 * The label of the button that moves a season into `target` (ruling 31: 18 characters at most), or the
 * state's name for a state no button leads into.
 */
export function moveLabel(t: Translate, target: SeasonState): string {
  const key = `season.button.${target}`;
  return isMessageKey(key) ? t(key) : stateName(t, target);
}

/** The name of a field the engine names by its column, or the column itself when no message names it. */
export function fieldName(t: Translate, column: string): string {
  const key = `season.field.${column}`;
  return isMessageKey(key) ? t(key) : column;
}

/** The sentence of a readiness item, by its code. */
export function itemText(t: Translate, item: Pick<ReadinessItem, 'code'>): string {
  const key = `season.item.${item.code}`;
  return isMessageKey(key) ? t(key) : t('season.item.other', { code: item.code });
}

/**
 * The names the editor gives what a readiness item names by key, in the page's language (part 2, ruling
 * 48): a region by its name, a block and a resource by the title the store gives them, a block without one
 * by its kind. A key without a name is shown as it is.
 */
export interface ItemNames {
  regions: ReadonlyMap<string, string>;
  /** A block's title by `blockId` of its page and key. */
  blocks: ReadonlyMap<string, string>;
  /** A resource's title by its id. */
  resources: ReadonlyMap<string, string>;
}

/** The key of a block among the titles of `ItemNames`: its page's key and its own, as one text. */
export function blockId(page: string, block: string): string {
  return `${page}/${block}`;
}

/** The names of the regions alone: blocks and resources are shown by their keys. */
export function regionsOnly(regions: ReadonlyMap<string, string>): ItemNames {
  return { regions, blocks: new Map(), resources: new Map() };
}

/** One line of a group of items: what the items are about, where it is mended, and what each says of it. */
export interface ItemRow {
  /** The page, region, resource, field or question, by its name; empty for an item that names none. */
  subject: string;
  /** Where a person mends it, for a reader who is on a season's own page. */
  href: string | undefined;
  /** What is missing there: "Romanian", "Spanish: The mission, Questions". */
  details: string[];
}

/** The part of a season's page that holds what an item is about (`?open=` of the page). */
const PART_OF_CODE: Readonly<Record<string, string>> = {
  date_missing: 'identity',
  name_untranslated: 'identity',
  training_missing: 'identity',
  evaluation_missing: 'identity',
  start_hour_default: 'identity',
  words_missing: 'words',
  words_untranslated: 'words',
  cost_missing: 'costs',
  contact_missing: 'contacts',
  hero_missing: 'hero',
  hero_not_ready: 'hero',
};

/** Whether the reader may open the page of a pattern: `sees` of ../../staff.ts, for one actor. */
export type Opens = (pattern: string, params: Readonly<Record<string, string>>) => boolean;

/**
 * Where what an item names is mended: the page's editor, the resource, the questions, a part of the season.
 * None where `opens` refuses the reader: a coordinator of one season edits no page of the organisation.
 */
function mendPath(
  item: ReadinessItem,
  season: string | undefined,
  opens: Opens,
): string | undefined {
  if (item.page !== undefined) {
    return opens('/admin/pages/[key]', { key: item.page }) ? pagePath(item.page) : undefined;
  }
  if (item.resource !== undefined) {
    if (!opens('/admin/resources/[resource]', { resource: item.resource })) return undefined;
    return opens('/materials/[resource]', { resource: item.resource })
      ? materialPath(item.resource)
      : resourcePath(item.resource);
  }
  if (season === undefined) return undefined;
  if (item.code.startsWith('form_')) {
    return opens('/admin/seasons/[season]/questions', { season })
      ? `${seasonPath(season)}/questions`
      : undefined;
  }
  const part = PART_OF_CODE[item.code];
  return part === undefined ? undefined : `${seasonPath(season)}?open=${part}`;
}

/** What an item names, by its name in the page's language. */
function subjectOf(t: Translate, item: ReadinessItem, names: ItemNames): string {
  if (item.page !== undefined) return pageName(t, item.page);
  if (item.region !== undefined) return names.regions.get(item.region) ?? item.region;
  if (item.resource !== undefined) return names.resources.get(item.resource) ?? item.resource;
  if (item.question !== undefined) return item.question;
  if (item.field !== undefined) return fieldName(t, item.field);
  return '';
}

/**
 * The items of one group, a line for each thing they are about: thirty blocks of eight pages were thirty
 * lines of labels, and none led to the page. The blocks a language is missing in follow the language, in the
 * order of the items.
 */
export function itemRows(
  t: Translate,
  items: readonly ReadinessItem[],
  names: ItemNames,
  season: string | undefined,
  opens: Opens,
): ItemRow[] {
  const rows = new Map<string, { row: ItemRow; blocks: Map<string, string[]> }>();
  for (const item of items) {
    const subject = subjectOf(t, item, names);
    const href = mendPath(item, season, opens);
    const key = `${href ?? ''} ${subject}`;
    const entry = rows.get(key) ?? {
      row: { subject, href, details: [] },
      blocks: new Map<string, string[]>(),
    };
    rows.set(key, entry);
    const block =
      item.block === undefined || item.page === undefined
        ? undefined
        : (names.blocks.get(blockId(item.page, item.block)) ?? item.block);
    const what = item.variable ?? block;
    const language = item.locale === undefined ? '' : languageName(t, item.locale);
    if (what === undefined && language === '') continue;
    const said = entry.blocks.get(language) ?? [];
    if (what !== undefined && !said.includes(what)) said.push(what);
    entry.blocks.set(language, said);
  }
  return [...rows.values()].map(({ row, blocks }) => ({
    ...row,
    details: [...blocks].map(([language, said]) =>
      [language, said.join(', ')].filter((part) => part !== '').join(': '),
    ),
  }));
}

/**
 * The items grouped by their code, each group in the place of its first item and its items in their order
 * (part 2, ruling 48): one heading per code, the items under it.
 */
export function groupsOf<T extends { code: string }>(
  items: readonly T[],
): { code: string; items: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(item.code);
    if (group === undefined) groups.set(item.code, [item]);
    else group.push(item);
  }
  return [...groups].map(([code, grouped]) => ({ code, items: grouped }));
}

/** The name of one of the three languages, in the page's language. */
export function languageName(t: Translate, locale: Locale): string {
  return languageLabel(t, 'season', locale);
}

/** A calendar day `YYYY-MM-DD` written in the page's language, as the day it names wherever one reads it. */
export function dayText(locale: Locale, day: string): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** An instant written in the page's language, in the season's time zone. */
export function instantText(locale: Locale, at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  }).format(at);
}

/** An amount in minor units written as the currency is written in the page's language, "€100" when it is whole. */
export function amountText(locale: Locale, amountMinor: number, currency: string): string {
  const format = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    trailingZeroDisplay: 'stripIfInteger',
  });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(amountMinor / 10 ** digits);
}

/** The routes whose refusals come back as `?error=<route>.<code>`: the hero upload and the feature. */
export const ERROR_SOURCES: ReadonlySet<string> = new Set(['hero', 'feature']);
