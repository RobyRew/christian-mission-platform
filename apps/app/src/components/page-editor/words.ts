/**
 * The words the page editor draws for what the content package names by code (docs/slices/P1-04.md,
 * rulings 30 to 32 and 38): a page by its key, a block by its type and place, a field at fault, a time, and
 * the blocks a draft did not carry (`?left=`). Each comes from the messages `content.*`.
 */
import {
  BLOCK_KEY,
  BLOCK_TYPES,
  type BlockType,
  type MissingTranslation,
  type PageKey,
  RETIRED_BLOCK_TYPES,
} from '@platform/content/blocks';
import type { LeftOut } from '@platform/content/store';
import type { Locale, Translate } from '@platform/i18n';

import { isMessageKey, languageLabel } from '../staff/words.ts';

import { type FieldLabel, locate } from './fields.ts';

/** The name of a page, by its key. */
export function pageName(t: Translate, key: PageKey): string {
  return t(`content.page.${key}`);
}

/** The name of a block type; a retired or unknown type is named by the messages' word for it. */
export function typeName(t: Translate, type: string): string {
  const key = `content.type.${type}`;
  return isMessageKey(key) ? t(key) : t('content.type.unknown');
}

/** The heading of a block's card: its type and its place on the page, counted from one. */
export function blockHeading(t: Translate, type: BlockType, place: number): string {
  return t('content.block.heading', { type: typeName(t, type), place: String(place) });
}

/** The label of a field, by its label in the description of the block's fields. */
export function fieldLabel(t: Translate, label: FieldLabel): string {
  return t(`content.field.${label}`);
}

/**
 * A field at fault in words: each step of its path, `Fact 2 · Label (Romanian)`, and the path of
 * the control a link to it leads to.
 */
export function faultField(
  t: Translate,
  type: BlockType,
  field: string,
): { words: string; control: string } {
  const { parts, control } = locate(type, field);
  const words: string[] = [];
  parts.forEach((part, index) => {
    // A list followed by one of its items is named by the item alone: `Fact 2`, not `Facts · Fact 2`.
    if (part.kind === 'field' && parts[index + 1]?.kind === 'item') return;
    if (part.kind === 'field') words.push(fieldLabel(t, part.label));
    else if (part.kind === 'item') {
      words.push(t(`content.item.${part.item}`, { number: String(part.number) }));
    } else {
      const last = words.pop() ?? '';
      words.push(`${last} (${languageLabel(t, 'content', part.locale)})`);
    }
  });
  return { words: words.join(' · '), control };
}

/**
 * An instant written in the page's language, in UTC with the zone named: the organisation has none. The
 * parts are named one by one, since `Intl` takes no `timeZoneName` beside `dateStyle` and `timeStyle`.
 */
export function utcText(locale: Locale, at: Date): string {
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short',
  }).format(at);
}

/** The Romanian and Spanish texts missing from a list of blocks, counted per language. */
export function missingCounts(missing: readonly MissingTranslation[]): { ro: number; es: number } {
  return {
    ro: missing.filter((text) => text.locale === 'ro').length,
    es: missing.filter((text) => text.locale === 'es').length,
  };
}

/** The most pairs `?left=` carries (ruling 31). */
export const LEFT_MAX = 30;

function isNamedType(type: string): boolean {
  return (BLOCK_TYPES as readonly string[]).includes(type) || RETIRED_BLOCK_TYPES.includes(type);
}

/**
 * `?left=` of the blocks a draft did not carry: `key:type` pairs separated by commas, of the pairs whose key
 * and type are both in form, at most `LEFT_MAX`. `undefined` when there is none.
 */
export function leftParameter(notCarried: readonly LeftOut[]): string | undefined {
  const pairs = notCarried
    .filter((block) => BLOCK_KEY.test(block.key) && isNamedType(block.type))
    .slice(0, LEFT_MAX)
    .map((block) => `${block.key}:${block.type}`);
  return pairs.length === 0 ? undefined : pairs.join(',');
}

/** The pairs of `?left=` that are in form, at most `LEFT_MAX`; anything else in it is ignored. */
export function leftOfParameter(value: string | null): LeftOut[] {
  if (value === null || value === '') return [];
  const left: LeftOut[] = [];
  for (const pair of value.split(',')) {
    if (left.length === LEFT_MAX) break;
    const [key = '', type = '', ...rest] = pair.split(':');
    if (rest.length === 0 && BLOCK_KEY.test(key) && isNamedType(type)) left.push({ key, type });
  }
  return left;
}

/** A block a reading left out, as the editor names it: its type and its key, either unknown in words. */
export function leftOutName(t: Translate, block: LeftOut): string {
  return t('content.left.block', {
    type: block.type === '' ? t('content.type.unknown') : typeName(t, block.type),
    key: block.key === '' ? t('content.left.noKey') : block.key,
  });
}
