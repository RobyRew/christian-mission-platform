/**
 * The words the season editor draws for what the engine names by code (docs/slices/P1-01.md, part 2): a
 * state, a column, a readiness item. Each comes from the messages of packages/i18n; a code the messages do
 * not name falls back to a line that quotes the code. The lines of `?done` and `?error` (ruling 26) are
 * drawn by ../staff/StatusLine.astro with the prefix `season` and the routes of `ERROR_SOURCES`.
 */
import type { SeasonState } from '@platform/core/season/states';
import type { ReadinessItem } from '@platform/season/readiness';
import type { Locale, Translate } from '@platform/i18n';

import { isMessageKey, languageLabel } from '../staff/words.ts';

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
 * 48): a region by its name, a block and a resource by the title the store gives them. A key without one
 * is shown as it is.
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

/** The parts of an item that name what it is about, each with its label, in a fixed order. */
export function itemParts(
  t: Translate,
  item: ReadinessItem,
  names: ItemNames,
): { label: string; value: string }[] {
  const parts: { label: string; value: string }[] = [];
  if (item.field !== undefined) {
    parts.push({ label: t('season.itemPart.field'), value: fieldName(t, item.field) });
  }
  if (item.region !== undefined) {
    parts.push({
      label: t('season.itemPart.region'),
      value: names.regions.get(item.region) ?? item.region,
    });
  }
  if (item.locale !== undefined) {
    parts.push({ label: t('season.itemPart.locale'), value: languageName(t, item.locale) });
  }
  if (item.page !== undefined) parts.push({ label: t('season.itemPart.page'), value: item.page });
  if (item.block !== undefined) {
    const title =
      item.page === undefined ? undefined : names.blocks.get(blockId(item.page, item.block));
    parts.push({ label: t('season.itemPart.block'), value: title ?? item.block });
  }
  if (item.variable !== undefined) {
    parts.push({ label: t('season.itemPart.variable'), value: item.variable });
  }
  if (item.resource !== undefined) {
    parts.push({
      label: t('season.itemPart.resource'),
      value: names.resources.get(item.resource) ?? item.resource,
    });
  }
  if (item.question !== undefined) {
    parts.push({ label: t('season.itemPart.question'), value: item.question });
  }
  return parts;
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
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );
}

/** An instant written in the page's language, in the season's time zone. */
export function instantText(locale: Locale, at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  }).format(at);
}

/** An amount in minor units written as the currency is written in the page's language. */
export function amountText(locale: Locale, amountMinor: number, currency: string): string {
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(amountMinor / 10 ** digits);
}

/** The routes whose refusals come back as `?error=<route>.<code>`: the hero upload and the feature. */
export const ERROR_SOURCES: ReadonlySet<string> = new Set(['hero', 'feature']);
