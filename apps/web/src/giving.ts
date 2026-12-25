/**
 * What the page Donate draws of the blocks an editor wrote for it (docs/slices/P1-22.md, 3.14): the address
 * `/get-involved`, whose blocks came from docs/slices/P1-07.md, decision 11.
 *
 * - The first `donate` block gives the sentence under the title and the picture. A page that opens with a `hero`
 *   gives the title and its quiet link, and the sentence and the picture the donate block has none of.
 * - A `rich_text` block is a part, or a part for each of its `## ` headings: its name left, its words right. The
 *   first one answers at `#does` too, and takes the name "What a gift does" when it has none of its own. Until the
 *   owner has written what the money covers there is no such block, and nothing stands in its place.
 * - The text the donate block's link points at on this page is "Other ways to give", at `#other`: where the site
 *   has no donate button it stands first. The heading that names the whole of it names the part.
 * - A call to apply is not drawn: "Come with us" is a line of the page's own, and the call gives it its words.
 *   A call to donate is not either, as the page is that call.
 * - Every other block is drawn as on any page, in the editor's order.
 */
import type { Block, DonateBlock, HeroBlock, Link, RichTextBlock } from '@platform/content/blocks';
import { safeHref } from '@platform/content/links';
import {
  fallbackLang,
  resolvedRichText,
  resolvedText,
  type Values,
} from '@platform/content/values';
import type { Inline, RichBlock } from '@platform/content/rich-text';
import { dayOf } from '@platform/content/dates';
import { type Locale, translate, translator } from '@platform/i18n';
import { siteDateLocale, yearsText } from '@platform/i18n/dates';
import type { PublicSeason } from '@platform/season/public';

import { ownText } from './link-preview.ts';
import { hasWords, headingsBelow, textParts, type TextPart, withoutHeading } from './page-parts.ts';

/** The first text's address, whatever its block's key is. */
export const DOES_ID = 'does';
export const OTHER_ID = 'other';
export const HELP_ID = 'help';

/** "Other ways to give": the owner's words, with a name when they bring one, or the address that holds them. */
export type OtherWays =
  | {
      kind: 'text';
      name: string | null;
      lang: 'en' | undefined;
      block: RichTextBlock;
      asks: boolean;
    }
  | ({ kind: 'link' } & ShownLink);

/** A link an editor wrote, with its label in the page's language, or in English where it has none in that one. */
export interface ShownLink {
  href: string;
  label: string;
  lang: 'en' | undefined;
}

export type GivingSection =
  | { kind: 'text'; id: string; part: TextPart & { block: RichTextBlock } }
  | { kind: 'other'; ways: OtherWays }
  /** Blocks drawn by the components of their types, one after another. */
  | { kind: 'blocks'; blocks: Block[] };

export interface GivingPage {
  hero: HeroBlock | undefined;
  donate: DonateBlock | undefined;
  /** The quiet link of the hero, under the button. */
  link: ShownLink | undefined;
  sections: GivingSection[];
  /** The words of the page's call to apply, when it has some in the page's language. */
  call: string | null;
}

/** The inlines of a parsed text. */
function inlinesOf(blocks: readonly RichBlock[]): Inline[] {
  return blocks.flatMap((block) =>
    block.type === 'heading'
      ? block.content
      : block.type === 'list'
        ? block.items.flat()
        : block.lines.flat(),
  );
}

/** Whether a text already leads to the form that writes to the organisation, at its old address or its new one. */
function leadsToForm(block: RichTextBlock, locale: Locale, values: Values | undefined): boolean {
  return inlinesOf(resolvedRichText(block.body, locale, values) ?? []).some(
    (item) => item.type === 'link' && /^\/(?:contact|about)(?:[/?#]|$)/.test(item.href),
  );
}

/** `link` as it is drawn; `undefined` without a label or with an address the site refuses. */
function shownLink(
  link: Link | undefined,
  locale: Locale,
  values: Values | undefined,
): ShownLink | undefined {
  if (link === undefined) return undefined;
  const label = resolvedText(link.label, locale, values) ?? '';
  const target = safeHref(link.href);
  if (!('href' in target) || label === '') return undefined;
  return { href: target.href, label, lang: fallbackLang(link.label, locale) };
}

const plain = (text: string): string => text.trim().toLowerCase();

/**
 * The owner's words under "Other ways to give", or `undefined` without any.
 *
 * - A heading that says that name again, or the label of the donate block's link, is left out: the page writes it.
 * - One that stands over the whole text names the part in its place, as on every other text of the page.
 * - Where the text opens with one of several ways, "By bank transfer" before "With things", each keeps its heading,
 *   a level below the name of the part, which the page writes.
 */
function ownWays(
  block: RichTextBlock,
  label: Link['label'] | undefined,
  locale: Locale,
  values: Values | undefined,
): OtherWays | undefined {
  const parts = textParts(block, locale, values);
  const [first] = parts;
  if (first === undefined) return undefined;
  const { name, lang } = first;
  const written = lang ?? locale;
  const repeats =
    name !== null &&
    [translate(written, 'getInvolved.other'), label?.[written] ?? ''].some(
      (other) => plain(other) === plain(name),
    );
  const heads = name !== null && (parts.length === 1 || first.block === null);
  const words = repeats || heads ? withoutHeading(block, locale) : block;
  if (!hasWords(words, locale, values)) return undefined;
  return {
    kind: 'text',
    name: heads && !repeats ? name : null,
    lang,
    block: headingsBelow(words, locale),
    asks: !leadsToForm(words, locale, values),
  };
}

/** The blocks of the page, in the order they are drawn. */
export function givingPage(
  blocks: readonly Block[],
  options: { locale: Locale; values: Values | undefined; donates: boolean },
): GivingPage {
  const { locale, values, donates } = options;
  const [first] = blocks;
  const headline = first?.type === 'hero' ? resolvedText(first.headline, locale, values) : null;
  const hero = first?.type === 'hero' && headline !== null && headline !== '' ? first : undefined;
  const donate = blocks.find((block): block is DonateBlock => block.type === 'donate');

  const link = donate?.link;
  const target = blocks.find(
    (block): block is RichTextBlock =>
      block.type === 'rich_text' && link?.href.endsWith(`#${block.key}`) === true,
  );
  /** The link of the donate block when it leads to another page. One to a text this page has not leads nowhere. */
  function elsewhere(): OtherWays | undefined {
    if (link === undefined || target !== undefined) return undefined;
    if (/^(?:#|\/get-involved(?:[?#]|$))/.test(link.href)) return undefined;
    const shown = shownLink(link, locale, values);
    return shown === undefined ? undefined : { kind: 'link', ...shown };
  }
  const away = elsewhere();

  const sections: GivingSection[] = [];
  let named = false;
  for (const block of blocks) {
    if (block === hero || block === donate) {
      if (block === donate && away !== undefined) sections.push({ kind: 'other', ways: away });
      continue;
    }
    if (block.type === 'call_to_action' && block.action.kind !== 'link') continue;
    if (block === target) {
      const ways = ownWays(target, link?.label, locale, values);
      if (ways !== undefined) sections.push({ kind: 'other', ways });
      continue;
    }
    if (block.type === 'rich_text') {
      for (const part of textParts(block, locale, values)) {
        // A heading with nothing under it is a part still to be written.
        if (part.block === null) continue;
        sections.push({
          kind: 'text',
          id: named ? part.id : DOES_ID,
          part: { ...part, block: part.block },
        });
        named = true;
      }
      continue;
    }
    const last = sections.at(-1);
    if (last?.kind === 'blocks') last.blocks.push(block);
    else sections.push({ kind: 'blocks', blocks: [block] });
  }
  // Without the button the other ways are the only ones.
  if (!donates) sections.sort((a, b) => Number(b.kind === 'other') - Number(a.kind === 'other'));

  const call = blocks.find(
    (block) => block.type === 'call_to_action' && block.action.kind === 'apply',
  );
  return {
    hero,
    donate,
    link: shownLink(hero?.link, locale, values),
    sections,
    call: call?.type === 'call_to_action' ? ownText(call.line, locale, values) : null,
  };
}

/** A calendar day as "31 May", without its year: the season's own, which nobody asks for a few months ahead. */
function dayAndMonth(day: string, locale: Locale): string | null {
  const at = dayOf(day);
  if (at === null) return null;
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(at);
}

/**
 * The line under "Come with us" while applications are open: from what age, as the season says it, and until when.
 * What the season does not say is left out (docs/slices/P1-22.md, P-297); null when it says neither.
 */
export function joinLine(
  season: Pick<PublicSeason, 'statedAge' | 'registrationClosesOn'>,
  locale: Locale,
): string | null {
  const t = translator(locale);
  const closes = season.registrationClosesOn;
  const day = closes === null ? null : dayAndMonth(closes, locale);
  const said = [
    ...(season.statedAge === null
      ? []
      : [`${t('season.fromAge', { age: yearsText(season.statedAge, locale) })}.`]),
    ...(day === null ? [] : [t('getInvolved.join.until', { day })]),
  ];
  return said.length === 0 ? null : said.join(' ');
}
