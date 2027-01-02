/**
 * The words the page editor draws for what the content package names by code (docs/slices/P1-04.md,
 * rulings 30 to 32 and 38): a page by its key, a block by its type and place, a field at fault, a time, and
 * the blocks a draft did not carry (`?left=`). Each comes from the messages `content.*`.
 */
import {
  type Block,
  BLOCK_KEY,
  BLOCK_TYPES,
  type BlockType,
  type MissingTranslation,
  type PageKey,
  RETIRED_BLOCK_TYPES,
} from '@platform/content/blocks';
import type { LeftOut } from '@platform/content/store';
import type { Locale, Translate } from '@platform/i18n';

import { isMessageKey, languageLabel, textIn } from '../staff/words.ts';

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

/** The first words of a text's source without the marks of its syntax, on one line. */
function plainStart(source: string): string {
  return source
    .replace(/\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/^\s*(?:#{2,3}|-|\d+\.)\s+/gmu, '')
    .replace(/[*_]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** The longest line a closed row shows of a text. */
const WORDS_MAX = 90;

/** `text` as a closed row shows it: its beginning, cut between two words. */
export function firstWords(text: string): string {
  const plain = plainStart(text);
  if (plain.length <= WORDS_MAX) return plain;
  const cut = plain.slice(0, WORDS_MAX);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 40))}…`;
}

type Written = Readonly<{ en: string; ro?: string; es?: string }>;

/** The value as a text in the three languages, when it is one. */
export function writtenOf(value: unknown): Written | undefined {
  return typeof value === 'object' &&
    value !== null &&
    'en' in value &&
    typeof value.en === 'string'
    ? (value as Written)
    : undefined;
}

/** The heading a rich text begins with, and the text after it. */
function headed(source: string): { heading: string; rest: string } {
  const match = /^\s*(#{2,3}\s+[^\n]+)(?:\n|$)/u.exec(source);
  return match === null
    ? { heading: '', rest: source }
    : { heading: firstWords(match[1] ?? ''), rest: source.slice(match[0].length) };
}

/**
 * The name of a part of a page: the heading an editor gave it, in the reader's language, or the one its text begins
 * with, else the name of its kind.
 */
export function partName(t: Translate, block: Block, locale: Locale): string {
  const text = 'heading' in block ? writtenOf(block.heading) : undefined;
  const words =
    block.type === 'rich_text'
      ? headed(textIn(block.body, locale)).heading
      : text === undefined
        ? ''
        : firstWords(textIn(text, locale));
  return words === '' ? typeName(t, block.type) : words;
}

/** The fields whose words tell one block from the next, the first one written taken. */
const TELLING = ['headline', 'heading', 'title', 'body', 'text', 'sentence'] as const;

/** What a block says first, in the reader's language: what its closed row shows. */
export function blockWords(block: Block, locale: Locale): string {
  const fields = block as unknown as Readonly<Record<string, unknown>>;
  for (const field of TELLING) {
    const text = writtenOf(fields[field]);
    if (text === undefined) continue;
    const words = textIn(text, locale);
    const first = firstWords(field === 'body' ? headed(words).rest : words);
    if (first !== '') return first;
  }
  // A block without a heading of its own, such as a story, is told by the first words of its first scene.
  const list: readonly unknown[] =
    Object.values(fields).find((value) => Array.isArray(value)) ?? [];
  const first = list[0];
  const inside: unknown[] = typeof first === 'object' && first !== null ? Object.values(first) : [];
  const text = inside.map((value) => writtenOf(value)).find((value) => value !== undefined);
  return text === undefined ? '' : firstWords(textIn(text, locale));
}

/** The label of a field, by its label in the description of the block's fields. */
export function fieldLabel(t: Translate, label: FieldLabel): string {
  return t(`content.field.${label}`);
}

/**
 * A field at fault in words: each step of its path, `Fact 2, Label (Romanian)`, and the path of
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
    // A list followed by one of its items is named by the item alone: `Fact 2`, not `Facts, Fact 2`.
    if (part.kind === 'field' && parts[index + 1]?.kind === 'item') return;
    if (part.kind === 'field') words.push(fieldLabel(t, part.label));
    else if (part.kind === 'item') {
      words.push(t(`content.item.${part.item}`, { number: String(part.number) }));
    } else {
      const last = words.pop() ?? '';
      words.push(`${last} (${languageLabel(t, 'content', part.locale)})`);
    }
  });
  return { words: words.join(', '), control };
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
