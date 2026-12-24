/**
 * The address of a rule card on its page: the packing list of the Rules page is one that Get involved links to.
 */
import type { RuleCard } from '../blocks.ts';

/**
 * The id of `card`. A card has no key of its own; its first item's is unique in its block and drawn at random,
 * so the id is unique on the page.
 */
export function ruleCardId(card: RuleCard): string {
  return `rule-${card.items[0]?.key ?? 'card'}`;
}
