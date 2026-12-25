/**
 * The rules and the checklists as the Rules page holds them (docs/slices/P2-06.md, choices 1 and 2): the
 * current rules are the published revision of the page `rules` that `rules_revision()` of 0037_checklists.sql
 * names; its `rule_cards` cards of tone `do` and `dont` are the conduct a person acknowledges, and those of
 * tone `note` (preparation) and `bring` (packing) are the checklists a person ticks, item by item, by the
 * item's key.
 *
 * A text resolves the season's variables as the public page resolves the featured season's
 * (packages/content/src/values.ts). An item whose text does not resolve is left out, and so is a card whose
 * title does not resolve or that has no item left, as `RuleCard.astro` leaves them out: what is not drawn is
 * not counted.
 */
import {
  parseStoredBlock,
  type Block,
  type RichTextBlock,
  type RuleCard,
  type RuleTone,
} from '@platform/content/blocks';
import { fallbackLang, pageValues, resolvedText, type Values } from '@platform/content/values';
import type { SeasonFacts } from '@platform/core/season/variables';
import type { Queryable } from '@platform/db/context';
import type { Translated } from '@platform/forms/definition';
import type { Locale } from '@platform/i18n';

import { getSeason, listCosts } from '../store.ts';

/** The tones of the cards a person ticks: preparation and packing (POR-04). */
export const CHECKLIST_TONES = ['note', 'bring'] as const satisfies readonly RuleTone[];
/** The tones of the conduct a person acknowledges as a whole. */
export const CONDUCT_TONES = ['do', 'dont'] as const satisfies readonly RuleTone[];

/** The current rules: a published revision of the page `rules`. */
export interface Rules {
  id: string;
  number: number;
  publishedAt: Date;
  /** Its stored blocks that still pass the block library, in order. */
  blocks: Block[];
}

/** One item of a card, resolved. */
export interface CardItem {
  key: string;
  text: string;
  /** `en` when the text has no words in the page's language and its English stands in. */
  lang: 'en' | undefined;
}

/** One card of the rules, resolved. */
export interface Card {
  /** The block's key and the card's place in it: unique on the page, an anchor for it. */
  id: string;
  tone: RuleTone;
  title: string;
  titleLang: 'en' | undefined;
  items: CardItem[];
}

/** A part of the rules as the portal draws it, in the page's order. */
export type RulesPart = { type: 'text'; block: RichTextBlock } | { type: 'card'; card: Card };

function dateOf(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/** The current rules, or `null` while the Rules page has no published revision. */
export async function readRules(client: Queryable): Promise<Rules | null> {
  const result = await client.query(
    `select r.id::text as id, r.number, r.published_at, r.blocks
       from page_revision r
      where r.id = rules_revision()`,
  );
  const [row] = (
    result as {
      rows: {
        id: string;
        number: number;
        published_at: Date | string | null;
        blocks: unknown;
      }[];
    }
  ).rows;
  if (row === undefined) return null;
  const stored = Array.isArray(row.blocks) ? (row.blocks as unknown[]) : [];
  const blocks = stored
    .map((value) => parseStoredBlock(value))
    .filter((block): block is Block => block !== null);
  return {
    id: row.id,
    number: row.number,
    publishedAt: dateOf(row.published_at ?? new Date(0)),
    blocks,
  };
}

/** One card resolved in `locale` with `values`, or `null` when it would not be drawn. */
function cardOf(
  card: RuleCard,
  id: string,
  locale: Locale,
  values: Values | undefined,
): Card | null {
  const title = resolvedText(card.title, locale, values) ?? '';
  const items = card.items
    .map((item) => ({
      key: item.key,
      text: resolvedText(item.text, locale, values) ?? '',
      lang: fallbackLang(item.text, locale),
    }))
    .filter((item) => item.text !== '');
  if (title === '' || items.length === 0) return null;
  return { id, tone: card.tone, title, titleLang: fallbackLang(card.title, locale), items };
}

/** The cards of `tones` of every `rule_cards` block, in order, resolved in `locale`. */
export function cardsOf(
  blocks: readonly Block[],
  tones: readonly RuleTone[],
  locale: Locale,
  values: Values | undefined,
): Card[] {
  const cards: Card[] = [];
  for (const block of blocks) {
    if (block.type !== 'rule_cards') continue;
    block.cards.forEach((card, index) => {
      if (!tones.includes(card.tone)) return;
      const resolved = cardOf(card, `${block.key}-${String(index + 1)}`, locale, values);
      if (resolved !== null) cards.push(resolved);
    });
  }
  return cards;
}

/**
 * What the portal's page of the rules draws, in the page's order: its rich texts and its cards of every
 * tone. The other blocks of the page (a picture, a call to apply) are the public page's.
 */
export function rulesParts(
  blocks: readonly Block[],
  locale: Locale,
  values: Values | undefined,
): RulesPart[] {
  const parts: RulesPart[] = [];
  for (const block of blocks) {
    if (block.type === 'rich_text') parts.push({ type: 'text', block });
    if (block.type === 'rule_cards') {
      for (const card of cardsOf([block], ['do', 'dont', 'note', 'bring'], locale, values)) {
        parts.push({ type: 'card', card });
      }
    }
  }
  return parts;
}

/**
 * The keys of the items a person can tick in a season: the items of its checklists that are drawn, read in
 * English, which every text has. Counts and the check of a tick are made against these.
 */
export function checklistKeys(blocks: readonly Block[], values: Values | undefined): string[] {
  return cardsOf(blocks, CHECKLIST_TONES, 'en', values).flatMap((card) =>
    card.items.map((item) => item.key),
  );
}

/** A text of the languages, as the variables read it: the languages it is given in. */
function givenTexts(text: Translated): Record<string, string> {
  const given: Record<string, string> = {};
  for (const [locale, words] of Object.entries(text)) {
    if (typeof words === 'string') given[locale] = words;
  }
  return given;
}

/**
 * The values of a season's variables for a page in `locale`, or `null` for a season that is not there.
 * Contacts are left out: a checklist is read by every participant of the season.
 */
export async function seasonValuesOf(
  client: Queryable,
  season: string,
  locale: Locale,
): Promise<Values | null> {
  const found = await getSeason(client, season);
  if (found === null) return null;
  const costs = await listCosts(client, found.id);
  const facts: SeasonFacts = {
    name: givenTexts(found.name),
    registrationOpensOn: found.registrationOpensOn,
    registrationClosesOn: found.registrationClosesOn,
    trainingDay: found.trainingDay,
    startsOn: found.startsOn,
    endsOn: found.endsOn,
    evaluationDay: found.evaluationDay,
    answersOn: found.answersOn,
    contributionDueOn: found.contributionDueOn,
    travelDueOn: found.travelDueOn,
    statedAge: found.statedAge,
    startHour: found.startHour,
    trainingHour: found.trainingHour,
    trainingVenue: found.trainingVenue,
    trainingAddress: found.trainingAddress,
    costs: costs.map((cost) => ({
      region: cost.region,
      amountMinor: cost.amountMinor,
      currency: cost.currency,
      note: cost.note === null ? null : givenTexts(cost.note),
    })),
  };
  return pageValues(facts, locale);
}

/**
 * The values of the featured season's variables, which the rules page of the portal resolves as the public
 * Rules page does; `undefined` when no season is featured, and then no variable resolves.
 */
export async function featuredValuesOf(
  client: Queryable,
  locale: Locale,
): Promise<Values | undefined> {
  const result = await client.query(
    `select s.id::text as id from season s where s.featured order by s.id limit 1`,
  );
  const [row] = (result as { rows: { id: string }[] }).rows;
  if (row === undefined) return undefined;
  return (await seasonValuesOf(client, row.id, locale)) ?? undefined;
}
