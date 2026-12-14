/**
 * The texts of a block with a season's variables resolved (docs/slices/P1-01.md, decision 13, and
 * "packages/content"): the text in the page's language, or in English, then each variable replaced by its
 * value. A text with a variable that has no value resolves to `null`, which the components treat as a
 * missing field. Without values, no variable resolves, so a text holding one is missing and a text without
 * one is drawn as written.
 *
 * A text that has no words in the page's language is drawn in English (I18N-01). Its variables then take
 * the English values when the page's values carry them (`pageValues`), so one sentence holds one language
 * (docs/slices/P1-06.md, ruling 18), and its element takes `lang="en"` from `fallbackLang`, so a screen
 * reader reads it as English (WCAG 3.1.2).
 */
import { resolveText, type SeasonFacts, seasonValues } from '@platform/core/season/variables';
import { textIn, type Translated } from '@platform/forms/definition';
import type { Locale } from '@platform/i18n';

import { siteDateLocale } from './dates.ts';
import { parseRichText, type Inline, type RichBlock } from './rich-text.ts';

/**
 * The values of a page's variables by name, as `seasonValues` of `@platform/core/season/variables` gives
 * them, in the page's language. `english` holds the same values written in English, for a text that falls
 * back to English; without it such a text takes the page's values.
 */
export type Values = ReadonlyMap<string, string> & {
  readonly english?: ReadonlyMap<string, string> | undefined;
};

const NO_VALUES: Values = new Map();

/**
 * The values of `facts` for a page in `locale` (`seasonValues` with the same options, its days and hours
 * in `siteDateLocale`), with their English values beside them when `locale` is not English.
 */
export function pageValues(
  facts: SeasonFacts,
  locale: Locale,
  options: { region?: string } = {},
): Values {
  const values = seasonValues(facts, locale, { ...options, dateLocale: siteDateLocale(locale) });
  if (locale === 'en') return values;
  return Object.assign(new Map(values), {
    english: seasonValues(facts, 'en', { ...options, dateLocale: siteDateLocale('en') }),
  });
}

/**
 * `lang` for the element that draws `text` on a page in `locale`: `en` when the text has no words in
 * `locale` and its English words stand in; otherwise none, the page's language holding.
 */
export function fallbackLang(text: Translated | undefined, locale: Locale): 'en' | undefined {
  if (text === undefined || locale === 'en') return undefined;
  return text[locale] === undefined ? 'en' : undefined;
}

/** The values a text in `locale` resolves with: the English ones when the text falls back to English. */
function valuesFor(text: Translated, locale: Locale, values: Values | undefined): Values {
  const given = values ?? NO_VALUES;
  return fallbackLang(text, locale) === 'en' ? (given.english ?? given) : given;
}

/** `text` in `locale` with its variables resolved by `values`; `null` when one has no value. */
export function resolvedText(
  text: Translated,
  locale: Locale,
  values: Values | undefined,
): string | null {
  return resolveText(textIn(text, locale), valuesFor(text, locale, values));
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
  const given = valuesFor(source, locale, values);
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
