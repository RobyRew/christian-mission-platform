/**
 * The parts of a page as the editor lays them out, each on a card (docs/slices/P1-23.md, section 4, Website): the page in
 * the frame and the list of its parts are both drawn from this. Pure: the pages give it what they read.
 *
 * On the home page the site has an order of its own and fills in some parts itself (`composeHome` of packages/home), so
 * the cards stand in that order, and a part the page has no place for now comes last and says so. Every other page is
 * drawn in the order its parts were written in.
 */
import type { Block, FedBlockType, HeroBlock, PageKey } from '@platform/content/blocks';
import { FED_BLOCK_TYPES } from '@platform/content/blocks';
import { composeHome, type HomeSection, type HomeState } from '@platform/home/compose';

/**
 * The part of the home page that opens it. It has one name whatever it is drawn from: the words and the picture of the
 * season in each of its states, and the page's own opening between two seasons.
 */
export const OPENING = 'opening';

/** The states of a season visitors meet on the first page, in the order of its year. */
export const OPENING_STATES = [
  'announced',
  'registration_open',
  'preparation',
  'in_mission',
  'thanks',
  'none',
] as const satisfies readonly HomeState[];

export const isOpeningState = (value: unknown): value is HomeState =>
  (OPENING_STATES as readonly unknown[]).includes(value);

/** What a card shows. */
export type CardShows =
  /** The part as visitors see it; nothing of it drawn, and it is not written yet. */
  | 'page'
  /** What the site fills in from the dates of the season. */
  | 'season'
  /** What the site fills in from what is published: voices, pictures, materials, dates. */
  | 'published'
  /** Written, and not on the page now. */
  | 'aside';

export interface Card {
  /** The address of the card in the frame. */
  id: string;
  /** What the editor opens, `?part=`; nothing for what nobody writes. */
  part: string | undefined;
  block: Block | null;
  shows: CardShows;
  /** The part changes its place on the page when it is moved. */
  moves: boolean;
  /** On the home page: the blocks it is drawn from, and which of its parts is this one. */
  home?: { blocks: readonly Block[]; only: (section: HomeSection) => boolean } | undefined;
}

const isFed = (block: Block): boolean =>
  (FED_BLOCK_TYPES as readonly FedBlockType[]).some((type) => type === block.type);

/** The cards of the home page in the state `state` of its season. */
function homeCards(blocks: readonly Block[], state: HomeState): Card[] {
  const opening = blocks.find((block): block is HeroBlock => block.type === 'hero') ?? null;
  const cards: Card[] = [];
  const sections = composeHome({
    blocks,
    state,
    hasApply: state === 'registration_open',
    hasDonate: true,
    hasDates: state !== 'none',
  });
  const seen = new Set<Block>();
  const add = (
    block: Block,
    options: Partial<Omit<Card, 'block'>> & { home?: Card['home'] } = {},
  ): void => {
    seen.add(block);
    cards.push({ id: block.key, part: block.key, block, shows: 'page', moves: false, ...options });
  };
  for (const section of sections) {
    const only = (drawn: HomeSection): boolean =>
      drawn.kind === section.kind &&
      ('block' in drawn ? drawn.block : null) === ('block' in section ? section.block : null);
    switch (section.kind) {
      case 'hero':
        if (opening !== null) seen.add(opening);
        cards.push({
          id: OPENING,
          part: OPENING,
          block: opening,
          shows: 'page',
          moves: false,
          home: { blocks, only },
        });
        break;
      case 'facts':
        if (section.block === null) {
          cards.push({
            id: 'season',
            part: undefined,
            block: null,
            shows: 'page',
            moves: false,
            home: { blocks, only },
          });
        } else add(section.block, { home: { blocks, only } });
        break;
      case 'care': {
        // The site draws the people beside the promises. They are two parts here, each pressed by itself.
        const { people } = section;
        add(section.block, {
          home: { blocks: blocks.filter((block) => block !== people), only },
        });
        if (people !== null) {
          add(people, { home: { blocks: [people], only: (drawn) => drawn.kind === 'block' } });
        }
        break;
      }
      case 'dates':
        cards.push({ id: 'dates', part: undefined, block: null, shows: 'season', moves: false });
        break;
      case 'voices':
      case 'pictures':
        add(section.block, { shows: 'published' });
        break;
      case 'numbers':
        add(section.block, { moves: true, home: { blocks, only } });
        break;
      case 'block':
        add(section.block, {
          moves: section.block.type !== 'questions',
          home: { blocks, only },
        });
        break;
      case 'day':
      case 'final':
        add(section.block, { home: { blocks, only } });
        break;
    }
  }
  for (const block of blocks) if (!seen.has(block)) add(block, { shows: 'aside' });
  return cards;
}

/**
 * The cards of the page `key`, in the order visitors meet its parts. A part that could be moved and has no other to
 * change places with has no handle.
 */
export function cardsOf(key: PageKey, blocks: readonly Block[], state: HomeState = 'none'): Card[] {
  const cards =
    key === 'home'
      ? homeCards(blocks, state)
      : blocks.map((block): Card => ({
          id: block.key,
          part: block.key,
          block,
          shows: isFed(block) ? 'published' : 'page',
          moves: block.type !== 'hero',
        }));
  const alone = cards.filter((card) => card.moves).length === 1;
  return alone ? cards.map((card) => ({ ...card, moves: false })) : cards;
}

/** Whether what a part drew says or shows anything: a part with neither is not written yet. */
export function drawsNothing(markup: string): boolean {
  if (/<(?:img|picture|svg|input|button|form|video)\b/i.test(markup)) return false;
  return (
    markup
      .replace(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<[^>]*>/g, '')
      .trim() === ''
  );
}

/** What tells a part or a line from the next one and is not written by anybody. */
const NAMES: ReadonlySet<string> = new Set(['key', 'type', 'tone', 'kind', 'asset', 'decorative']);

/** Whether something of a part is written besides its heading: a part that is short of a text says so, and is not empty. */
export function isBegun(block: Block | null): boolean {
  const says = (value: unknown): boolean => {
    if (typeof value === 'string') return value.trim() !== '';
    if (typeof value === 'number') return value !== 0;
    if (Array.isArray(value)) return value.some(says);
    if (typeof value !== 'object' || value === null) return false;
    return Object.entries(value).some(([name, each]) => !NAMES.has(name) && says(each));
  };
  return says(block === null ? null : { ...block, heading: undefined });
}
