/**
 * The composition of the home page (docs/slices/P1-06.md, decisions 3, 4, 17, 18 and 23): the published
 * blocks of `home` in the editor's order, with what the featured season decides around them. Pure: the page
 * reads, this module orders, the components draw. It never changes a stored block; it adds the season's
 * parts (the hero, the season's facts, the default final call), inserts Prepare, and hides or moves what
 * the state says.
 */
import type {
  Block,
  CallToActionBlock,
  FactsBlock,
  HeroBlock,
  NumbersBlock,
  StoryBlock,
} from '@platform/content/blocks';
import type { PublicSeason } from '@platform/season/public';

/** The featured season's state, or `none` when no season is featured. */
export type HomeState =
  'announced' | 'registration_open' | 'preparation' | 'in_mission' | 'thanks' | 'none';

/** The hero's main action (decision 4); its address or form comes from the page (decision 6). */
export type MainAction =
  | { kind: 'apply'; href: string }
  | { kind: 'sign_in'; href: string }
  /** The page's give band or the giving section, never the payment provider: both say what a gift pays for. */
  | { kind: 'donate'; href: string }
  /** The newsletter box (P1-S3). */
  | { kind: 'notify'; href: string };

export type HomeSection =
  | { kind: 'hero'; block: HeroBlock | null }
  /** `season`: the season's facts come first in the list (decision 9). */
  | { kind: 'facts'; block: FactsBlock | null; season: boolean }
  | { kind: 'story'; block: StoryBlock }
  | { kind: 'numbers'; block: NumbersBlock }
  | { kind: 'prepare' }
  /** `null`: the default apply call (decision 18). */
  | { kind: 'final'; block: CallToActionBlock | null }
  /** Drawn by P1-04's component of its type. */
  | { kind: 'block'; block: Block };

export interface ComposeInput {
  blocks: readonly Block[];
  state: HomeState;
  /** Whether the page has an apply address (the featured season is in `registration_open`). */
  hasApply: boolean;
  /** Whether the site has a donate action (a hosted button id). */
  hasDonate: boolean;
  /** The Prepare cards whose pages exist. */
  prepareCards: number;
}

/** The states that draw the season's facts (decision 4, row "Season facts"). */
const SEASON_FACT_STATES: ReadonlySet<HomeState> = new Set([
  'announced',
  'registration_open',
  'preparation',
  'in_mission',
]);

/**
 * The states that draw the steps, here and on the Mission page: their first is to apply, which nobody can once
 * the team is chosen.
 */
export const STEPS_STATES: ReadonlySet<HomeState> = new Set([
  'announced',
  'registration_open',
  'none',
]);

/** The states that draw Prepare (decision 4, row "Prepare"). */
const PREPARE_STATES: ReadonlySet<HomeState> = new Set([
  'announced',
  'registration_open',
  'preparation',
  'none',
]);

/** The season's state as the home page reads it; a season outside the public states counts as none. */
export function homeState(season: PublicSeason | null): HomeState {
  if (season === null) return 'none';
  switch (season.state) {
    case 'announced':
    case 'registration_open':
    case 'preparation':
    case 'in_mission':
    case 'thanks':
      return season.state;
    default:
      return 'none';
  }
}

/** A given, non-blank value, or nothing. */
function given(value: string | undefined): string | undefined {
  return value === undefined || value === '' ? undefined : value;
}

/**
 * The hero's main action for `state` (decision 4), or null when that state has none or its address is
 * missing: apply only with an apply address, notify only with the box's address, donate only with the
 * address of the giving section or of a give band. Sign in always has its address.
 */
export function mainAction(
  state: HomeState,
  links: {
    apply?: string | undefined;
    signIn: string;
    notify?: string | undefined;
    give?: string | undefined;
  },
): MainAction | null {
  switch (state) {
    case 'registration_open': {
      const href = given(links.apply);
      return href === undefined ? null : { kind: 'apply', href };
    }
    case 'preparation':
      return { kind: 'sign_in', href: links.signIn };
    case 'in_mission': {
      const href = given(links.give);
      return href === undefined ? null : { kind: 'donate', href };
    }
    case 'announced':
    case 'thanks':
    case 'none': {
      const href = given(links.notify);
      return href === undefined ? null : { kind: 'notify', href };
    }
  }
}

/** Whether a call to action's action leads somewhere on this page (decision 18). */
function callLeads(block: CallToActionBlock, input: ComposeInput): boolean {
  switch (block.action.kind) {
    case 'apply':
      return input.hasApply;
    case 'donate':
      return input.hasDonate;
    case 'link':
      // The component checks the label and the address of a link, and leaves the block out without them.
      return true;
  }
}

function isApplyCall(section: HomeSection | undefined): boolean {
  return section?.kind === 'final' && section.block?.action.kind === 'apply';
}

/**
 * The ordered sections of the home page (decisions 3, 4, 17, 18, 23). The hero is first, with the page's
 * first `hero` block or none; then what the state moves after the hero (the numbers in `thanks`, the first
 * gallery in `in_mission`); then the season's facts as a section of their own when no
 * `facts` block carries them; then the blocks in the editor's order, less what the state hides. In
 * `registration_open` the default apply call ends the page when no apply call is last. Prepare goes after
 * the last questions, else before the first final call, else last: it serves people already accepted, not a
 * first visitor. The give band stays where the editor put it in every state that has it: moved under the hero
 * in `in_mission`, it had set two "Donate" beside each other that did different things. A block type without a
 * row is drawn in place.
 */
export function composeHome(input: ComposeInput): HomeSection[] {
  const { state } = input;
  const seasonFacts = SEASON_FACT_STATES.has(state);
  const hero = input.blocks.find((block): block is HeroBlock => block.type === 'hero') ?? null;

  const moved: HomeSection[] = [];
  const body: HomeSection[] = [];
  // docs/slices/P2-15.md, choice 9: in `in_mission` the first gallery comes first after the hero.
  let galleryMoved = false;
  let factsTaken = false;

  for (const block of input.blocks) {
    switch (block.type) {
      case 'hero':
        // The hero is the first section whatever its place; a second one would be a second `h1`.
        break;
      case 'facts':
        if (state === 'thanks') break;
        body.push({ kind: 'facts', block, season: seasonFacts && !factsTaken });
        factsTaken = true;
        break;
      case 'story':
        if (state !== 'thanks') body.push({ kind: 'story', block });
        break;
      case 'numbers':
        if (state === 'thanks') moved.push({ kind: 'numbers', block });
        else body.push({ kind: 'numbers', block });
        break;
      case 'steps':
        if (STEPS_STATES.has(state)) body.push({ kind: 'block', block });
        break;
      case 'questions':
      case 'people':
      case 'rich_text':
      case 'donate':
        if (state !== 'thanks') body.push({ kind: 'block', block });
        break;
      case 'call_to_action':
        if (callLeads(block, input)) body.push({ kind: 'final', block });
        break;
      case 'gallery':
        if (state === 'in_mission' && !galleryMoved) {
          moved.unshift({ kind: 'block', block });
          galleryMoved = true;
        } else {
          body.push({ kind: 'block', block });
        }
        break;
      case 'testimonials':
        // Kept in every state, `thanks` included (05 §5, "By season state").
        body.push({ kind: 'block', block });
        break;
      case 'resources_teaser':
      case 'events_teaser':
        if (state !== 'thanks') body.push({ kind: 'block', block });
        break;
      default:
        // A type this table has no row for (decision 23): drawn where the editor put it.
        body.push({ kind: 'block', block });
    }
  }

  const sections: HomeSection[] = [{ kind: 'hero', block: hero }, ...moved];
  if (seasonFacts && !factsTaken) sections.push({ kind: 'facts', block: null, season: true });
  sections.push(...body);

  if (state === 'registration_open' && input.hasApply && !isApplyCall(sections.at(-1))) {
    sections.push({ kind: 'final', block: null });
  }

  if (PREPARE_STATES.has(state) && input.prepareCards > 0) {
    insertPrepare(sections);
  }

  return sections;
}

/** Puts Prepare after the last questions, else before the first final call, else last. */
function insertPrepare(sections: HomeSection[]): void {
  const questions = sections.findLastIndex(
    (section) => section.kind === 'block' && section.block.type === 'questions',
  );
  const final = sections.findIndex((section) => section.kind === 'final');
  const at = questions > 0 ? questions + 1 : final > 0 ? final : sections.length;
  sections.splice(at, 0, { kind: 'prepare' });
}
