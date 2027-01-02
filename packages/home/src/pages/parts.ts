/**
 * The parts of a page of text (docs/slices/P1-22.md, 3.14): each has its name at the left and its words at the
 * right, and the links at the top of the page lead to them.
 *
 * A part starts at a `## ` line of a `rich_text` block. The editor writes one block for each section of a legal
 * page (docs/slices/P1-07.md, decision 14); an owner who pastes a whole notice in one block gets the same parts.
 * The first part of a block answers at the block's key, as every block does, and the next ones at the key and
 * their number.
 *
 * A text with a variable that has no value is missing as a whole (docs/slices/P1-01.md, decision 13), so its
 * parts are too.
 */
import type { HeroBlock, RichTextBlock } from '@platform/content/blocks';
import type { RichBlock } from '@platform/content/rich-text';
import {
  fallbackLang,
  resolvedRichText,
  resolvedText,
  type Values,
} from '@platform/content/values';
import type { Locale } from '@platform/i18n';

export interface TextPart {
  id: string;
  /** The words of its heading, or null for words that stand before the first one of the block. */
  name: string | null;
  /** `en` where an English text stands in for the page's language (the element's `lang`). */
  lang: 'en' | undefined;
  /** The words under the name, for `RichText.astro`; null for a heading with nothing under it. */
  block: RichTextBlock | null;
}

/** A link at the top of a page to one of its parts. */
export interface PartLink {
  id: string;
  name: string;
  lang?: 'en' | undefined;
}

/** The most letters of a name that is set as large as "Donate". */
const NAME_MAX = 32;

/**
 * The size of a page's name that lets its longest word stay whole at every width and at twice the size of text, by the
 * count of its letters and as a share of the box around it (`@container`): "Confidențialitate" is wider than its
 * column at the size "Privacy" takes.
 *
 * A name longer than a few words is a sentence an editor wrote, and takes the size of a heading: at the size of a word
 * it had stood five and six lines high, with the button of Donate under the first screen in Spanish.
 */
export function titleSize(title: string): string {
  const letters = (word: string): number => Array.from(word).length;
  const longest = Math.max(...title.split(/[\s-]+/).map(letters));
  if (letters(title) > NAME_MAX) {
    if (longest <= 8) return 'text-[length:min(var(--mp-text-title),17cqi)]';
    if (longest <= 12) return 'text-[length:min(var(--mp-text-title),13cqi)]';
    return 'text-[length:min(var(--mp-text-title),10.5cqi)]';
  }
  if (longest <= 8) return 'text-[length:min(var(--mp-text-display),17cqi)]';
  if (longest <= 12) return 'text-[length:min(var(--mp-text-display),13cqi)]';
  return 'text-[length:min(var(--mp-text-display),10.5cqi)]';
}

/** The source `block` is drawn from in `locale`: its own, or the English one. */
function sourceIn(block: RichTextBlock, locale: Locale): string {
  return block.body[locale] ?? block.body.en;
}

/** Where a part starts: a heading of level two with words in it, at the start of a line. */
const PART_START = /^(?=## [^\n]*\S)/m;
const PART_NAME = /^## ([^\n]*)\n*/;

/** `source`, a text in the language `block` is drawn in, as a block of its own under the same key. */
function piece(block: RichTextBlock, source: string, locale: Locale): RichTextBlock {
  const body =
    locale === 'en' || fallbackLang(block.body, locale) === 'en'
      ? { en: source }
      : { en: source, [locale]: source };
  return { key: block.key, type: 'rich_text', body };
}

/** The words of a heading, without the marks inside it. */
function headingText(blocks: readonly RichBlock[] | null): string | null {
  const [first] = blocks ?? [];
  if (first?.type !== 'heading') return null;
  const text = first.content
    .map((item) => item.text)
    .join('')
    .trim();
  return text === '' ? null : text;
}

/** Whether `block` has words once its variables are resolved. */
export function hasWords(
  block: RichTextBlock,
  locale: Locale,
  values: Values | undefined,
): boolean {
  return (resolvedRichText(block.body, locale, values)?.length ?? 0) > 0;
}

/** The parts of `block` in the language of the page, in their order; none for a text that is missing. */
export function textParts(
  block: RichTextBlock,
  locale: Locale,
  values: Values | undefined,
): TextPart[] {
  if (!hasWords(block, locale, values)) return [];
  const lang = fallbackLang(block.body, locale);
  return sourceIn(block, locale)
    .split(PART_START)
    .filter((source) => source.trim() !== '')
    .map((source, index): TextPart => {
      const heading = PART_NAME.exec(source)?.[0] ?? '';
      const words = source.slice(heading.length).trim();
      return {
        id: index === 0 ? block.key : `${block.key}-${String(index + 1)}`,
        name: headingText(resolvedRichText(piece(block, heading, locale).body, locale, values)),
        lang,
        block: words === '' ? null : piece(block, words, locale),
      };
    });
}

/** `block` without the heading it opens with, for a part whose name the page writes. */
export function withoutHeading(block: RichTextBlock, locale: Locale): RichTextBlock {
  return piece(block, sourceIn(block, locale).replace(PART_NAME, ''), locale);
}

/**
 * `block` with its headings a level lower, for a part whose name stands above them: a reader who goes from heading to
 * heading had met "By bank transfer" as a part beside "Other ways to give", and not as one of them.
 */
export function headingsBelow(block: RichTextBlock, locale: Locale): RichTextBlock {
  return piece(block, sourceIn(block, locale).replace(/^## /gm, '### '), locale);
}

/** The links to the parts that have a name. */
export function partLinks(parts: readonly TextPart[]): PartLink[] {
  return parts.flatMap(({ id, name, lang }) => (name === null ? [] : [{ id, name, lang }]));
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
