/**
 * The texts of a block with a season's variables resolved (docs/slices/P1-01.md, decision 13, and
 * "packages/content"): the text in the page's language, or in English, then each variable replaced by its
 * value. A text with a variable that has no value resolves to `null`, which the components treat as a
 * missing field. Without values, no variable resolves, so a text holding one is missing and a text without
 * one is drawn as written.
 */
import { resolveText } from '@platform/core/season/variables';
import { textIn, type Translated } from '@platform/forms/definition';
import type { Locale } from '@platform/i18n';

import { parseRichText, type Inline, type RichBlock } from './rich-text.ts';

/** The values of a page's variables by name, as `seasonValues` of `@platform/core/season/variables` gives them. */
export type Values = ReadonlyMap<string, string>;

const NO_VALUES: Values = new Map();

/** `text` in `locale` with its variables resolved by `values`; `null` when one has no value. */
export function resolvedText(
  text: Translated,
  locale: Locale,
  values: Values | undefined,
): string | null {
  return resolveText(textIn(text, locale), values ?? NO_VALUES);
}

/**
 * The rich text `source` in `locale`, parsed, then resolved in the text of each inline (plain, strong,
 * emphasis and the text of a link), never in a link's address: the parse runs on the source as written, so
 * a value never becomes syntax. `null` when the parser refuses the source or a variable in it has no value,
 * since the text as a whole resolves or not (decision 13).
 */
export function resolvedRichText(
  source: Translated,
  locale: Locale,
  values: Values | undefined,
): RichBlock[] | null {
  const parsed = parseRichText(textIn(source, locale));
  if (!('blocks' in parsed)) return null;
  const given = values ?? NO_VALUES;
  // The inlines with a variable that has no value: the whole text resolves or not as one.
  const unresolved: string[] = [];

  const inline = (content: readonly Inline[]): Inline[] =>
    content.map((item) => {
      const text = resolveText(item.text, given);
      if (text === null) {
        unresolved.push(item.type);
        return item;
      }
      return { ...item, text };
    });

  const blocks = parsed.blocks.map((block): RichBlock => {
    switch (block.type) {
      case 'paragraph':
        return { ...block, lines: block.lines.map(inline) };
      case 'heading':
        return { ...block, content: inline(block.content) };
      case 'list':
        return { ...block, items: block.items.map(inline) };
    }
  });
  return unresolved.length > 0 ? null : blocks;
}
