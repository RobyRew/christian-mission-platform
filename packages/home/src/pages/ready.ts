/**
 * The blocks of the page `rules` as Get ready sorts them into its parts (docs/slices/P1-22.md, 3.14): What to bring, The
 * rules and the texts under them. Pure: the page gives it what it read. The dates, the letter and the materials of that
 * page are the site's own (apps/web/src/ready.ts).
 */
import type {
  Block,
  RichTextBlock,
  RuleCard,
  RuleTone,
  StepsBlock,
} from '@platform/content/blocks';
import { ruleCardId } from '@platform/content/components/rule-card.ts';
import { fallbackLang, resolvedText, type Values } from '@platform/content/values';
import type { Locale } from '@platform/i18n';

/** A list of the page `rules` with something in it, in words. */
export interface ReadyList {
  /** The anchor its card always had, which a link of the site may name. */
  id: string;
  tone: RuleTone;
  title: string;
  titleLang: 'en' | undefined;
  items: { text: string; lang: 'en' | undefined }[];
}

/** The lists of one block that go to one part, under the block's own heading where it says more than the part. */
export interface ReadyLists {
  /** The block's key, where a link may lead; nothing where the block's other lists have it. */
  key: string | undefined;
  heading: string | null;
  headingLang: 'en' | undefined;
  lists: ReadyList[];
}

/** The blocks of the page `rules` by the part they are drawn in. */
export interface ReadyBlocks {
  /** A hero with a headline, first of the page: it carries the page's name. */
  hero: Block[];
  bring: ReadyLists[];
  rules: ReadyLists[];
  /** The texts, after the rules they speak about. */
  words: RichTextBlock[];
  /** Any other block an editor put there, after the parts. */
  others: Block[];
}

/** The part each card of a block belongs to: a note goes with the card before it, the first ones with the next. */
export function cardParts(cards: readonly Pick<RuleCard, 'tone'>[]): ('bring' | 'rules')[] {
  const own = (tone: RuleTone): 'bring' | 'rules' | null =>
    tone === 'bring' ? 'bring' : tone === 'note' ? null : 'rules';
  let last: 'bring' | 'rules' =
    cards.map((card) => own(card.tone)).find((part) => part !== null) ?? 'rules';
  return cards.map((card) => (last = own(card.tone) ?? last));
}

/** `block` with its headings one level lower: they stand inside a part that has a name of its own. */
export function lowered(block: RichTextBlock): RichTextBlock {
  const lower = (text: string): string => text.replace(/^## /gm, '### ');
  const { en, ro, es } = block.body;
  const body: RichTextBlock['body'] = {
    en: lower(en),
    ...(ro === undefined ? {} : { ro: lower(ro) }),
    ...(es === undefined ? {} : { es: lower(es) }),
  };
  return { ...block, body };
}

/** The blocks of the page `rules` sorted into the parts of Get ready, each text resolved with `values`. */
export function readyBlocks(
  blocks: readonly Block[],
  options: {
    locale: Locale;
    values: Values;
    /** The names of the two parts, as `sameWords` takes them: a block's own heading may repeat one. */
    names: { bring: readonly string[]; rules: readonly string[] };
    /** The block of steps the line has taken, which is not drawn again. */
    taken?: StepsBlock | null | undefined;
  },
): ReadyBlocks {
  const { locale, values, names, taken } = options;
  const sorted: ReadyBlocks = { hero: [], bring: [], rules: [], words: [], others: [] };
  const words = (text: RuleCard['title']): string => resolvedText(text, locale, values) ?? '';

  blocks.forEach((block, index) => {
    if (block.type === 'hero' && index === 0 && words(block.headline) !== '') {
      sorted.hero.push(block);
    } else if (block.type === 'rich_text') {
      sorted.words.push(lowered(block));
    } else if (block.type === 'rule_cards') {
      const parts = cardParts(block.cards);
      const lists = block.cards.flatMap((card, place) => {
        const title = words(card.title);
        const items = card.items
          .map((item) => ({ text: words(item.text), lang: fallbackLang(item.text, locale) }))
          .filter((item) => item.text !== '');
        // A card without a title or without an item was never drawn (docs/slices/P1-04.md, decision 19).
        if (title === '' || items.length === 0) return [];
        const list: ReadyList = {
          id: ruleCardId(card),
          tone: card.tone,
          title,
          titleLang: fallbackLang(card.title, locale),
          items,
        };
        return [{ part: parts[place] ?? 'rules', list }];
      });
      const heading = block.heading === undefined ? '' : words(block.heading);
      // The block's heading and its address go with its rules, or with its packing where it has no rules.
      const lead = lists.some((list) => list.part === 'rules') ? 'rules' : 'bring';
      for (const part of ['bring', 'rules'] as const) {
        const own = lists.filter((list) => list.part === part).map((entry) => entry.list);
        if (own.length === 0) continue;
        const named = part === lead && heading !== '' && !sameWords(heading, names[part]);
        sorted[part].push({
          key: part === lead ? block.key : undefined,
          heading: named ? heading : null,
          headingLang: named ? fallbackLang(block.heading, locale) : undefined,
          lists: own,
        });
      }
    } else if (block !== taken) {
      sorted.others.push(block);
    }
  });
  return sorted;
}

/**
 * Whether `title` is one of the names of its part, whatever the capitals: a list is not headed by its part's name
 * twice. The names are the one in the page's language and the English one, which a title without a translation has.
 */
export function sameWords(title: string, names: readonly string[]): boolean {
  const plain = (text: string): string => text.trim().toLowerCase();
  return names.some((name) => plain(name) === plain(title));
}
